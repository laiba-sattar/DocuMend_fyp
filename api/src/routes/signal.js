/**
 * signal.js — the P2P sync bridge's signaling relay.
 *
 *   WS /signal/:room
 *
 * Two browsers can't find each other directly, so before a real WebRTC
 * connection exists they need to trade a handful of connection-setup
 * messages (an SDP offer, an SDP answer, ICE candidates). This route does
 * exactly that and nothing else: whichever two sockets connect to the same
 * room id get every message the other one sends, verbatim, and the server
 * never reads what's inside a message.
 *
 * No account, no database, no document ever touches this route — rooms
 * live only in memory, for as long as it takes two people to connect, and
 * are gone the moment both leave (or a few minutes after only one ever
 * showed up).
 */
import { addressOf, limit } from '../lib/limits.js';

const ROOM_TIMEOUT_MS = 5 * 60 * 1000;

// Anyone may use this route, so nobody may fill the server's memory through it.
// The messages of two browsers that look for each other are a few kB each.
export const SIGNAL_LIMITS = { maxPayload: 64 * 1024 };
const MAX_WAITING_BYTES = 1024 * 1024; // sent to one browser, and not read by it yet
const ROOMS_EACH = 20; // open at once, made from one address (a whole class can share one)
const wrongCodes = limit(30, 10); // or somebody could try codes until one opens
const ROOM_ID = /^[A-Za-z0-9-]{1,40}$/;

// SIGNAL_ROOM_TIMEOUT_MS is for the tests only, so they need not wait five minutes.
const roomTimeout = () => Number(process.env.SIGNAL_ROOM_TIMEOUT_MS) || ROOM_TIMEOUT_MS;

// Close codes, read by src/share/p2p.js:
// 4000 room_full, 4001 peer_left, 4002 no_room, 4003 room_expired, 4004 slow_down.

/** roomId -> { host, guest, timer, madeBy } */
const rooms = new Map();

function closeRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  clearTimeout(room.timer);
  rooms.delete(roomId);
}

export default async function signalRoutes(app) {
  app.get('/signal/:room', { websocket: true }, (socket, request) => {
    const { room: roomId } = request.params;
    // A browser joining someone's code says so (?join=1); one making a code does not.
    const joining = request.query?.join === '1';
    const visitor = addressOf(request);
    let room = rooms.get(roomId);

    if (joining && wrongCodes.reached(visitor)) {
      socket.close(4004, 'slow_down');
      return;
    }

    if (!ROOM_ID.test(roomId) || (!room && joining)) {
      // Nobody made this code, or they have left. Say so, instead of making
      // this browser the host of an empty room that nobody will ever join.
      wrongCodes.take(visitor);
      socket.close(4002, 'no_room');
      return;
    }

    if (!room && [...rooms.values()].filter(({ madeBy }) => madeBy === visitor).length >= ROOMS_EACH) {
      socket.close(4004, 'slow_down');
      return;
    }

    if (!room) {
      room = {
        host: socket,
        guest: null,
        madeBy: visitor,
        // An abandoned room (nobody ever joined) shouldn't sit in memory
        // forever, and its host is told, rather than left waiting on a code
        // that no longer works.
        timer: setTimeout(() => {
          closeRoom(roomId);
          if (socket.readyState === socket.OPEN) socket.close(4003, 'room_expired');
        }, roomTimeout()),
      };
      rooms.set(roomId, room);
    } else if (!room.guest) {
      room.guest = socket;
      clearTimeout(room.timer);
      // The host may have been sitting here for a while before anyone joined;
      // telling it now (rather than the host guessing when to send its offer)
      // is what stops that offer from being sent — and silently dropped,
      // since nobody was here yet to relay it to — before this moment.
      if (room.host.readyState === room.host.OPEN) room.host.send(JSON.stringify({ type: 'peer-joined' }));
    } else {
      // Someone else is already using this room.
      socket.close(4000, 'room_full');
      return;
    }

    /** This socket's room, while it still has one: an expired room may since have been made again on the same code. */
    const mine = () => {
      const current = rooms.get(roomId);
      return current && (current.host === socket || current.guest === socket) ? current : null;
    };
    const other = () => {
      const current = mine();
      if (!current) return null;
      return current.host === socket ? current.guest : current.host;
    };

    socket.on('message', (raw) => {
      const peer = other();
      if (!peer || peer.readyState !== peer.OPEN) return;
      if (peer.bufferedAmount > MAX_WAITING_BYTES) peer.terminate(); // its room ends with it, below
      else peer.send(raw.toString());
    });

    socket.on('close', () => {
      if (!mine()) return; // its room has already ended
      const peer = other();
      if (peer && peer.readyState === peer.OPEN) peer.close(4001, 'peer_left');
      closeRoom(roomId);
    });
  });
}
