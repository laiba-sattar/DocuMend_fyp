/**
 * useComments.js — the comments on the shared document that is on screen (S9).
 *
 * Used by both pages that can show one: the owner's editor and the reader's
 * page. Each of them already asks the server regularly whether anything changed
 * and hands over the number that goes up with every change to the comments.
 * This hook fetches them when that number moves, opens them, finds their places
 * in the text and draws them there.
 *
 *   source   { id, revision, keyVersion, keyFor(version) } or null while there
 *            is no shared document on screen. `keyFor` gives the document's key
 *            of that version, and must stay the same function. Someone reading
 *            through a link also has `server`, the calls that go with the link,
 *            and `by`, their name.
 *   onPick   called after a click on commented words, to bring the list on screen.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { openThreads, sealComment } from './comments.js';
import { placeAt, placesIn } from './commentPlaces.js';
import { shareMessage } from './sharedDocs';

const FIND_AGAIN_AFTER_MS = 600; // once the typing pauses

const NONE = { id: null, revision: -1, keyVersion: 0, documentKey: null };

export function useComments(editor, source, onPick) {
  const { id = null, revision = 0, keyVersion = 0, keyFor, server: linked, by } = source ?? {};
  const server = useMemo(() => linked ?? api.commentsOn(id), [linked, id]);
  const [threads, setThreads] = useState(null); // null: not fetched yet
  const [places, setPlaces] = useState(() => new Map());
  const [problem, setProblem] = useState('');
  const [selected, setSelected] = useState(null); // the thread that was clicked
  const [draft, setDraft] = useState(null); // the comment being written: { id, quote, before, after }
  const latest = useRef(NONE); // what was fetched last, with the key that opens it

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const list = await server.list();
      const { documentKey: known, keyVersion: version } = latest.current;
      const documentKey = known && version === list.keyVersion ? known : await keyFor(list.keyVersion);
      const next = await openThreads(documentKey, list.comments);
      if (latest.current.id !== id || latest.current.revision > list.commentRevision) return; // a newer answer was faster
      latest.current = { id, revision: list.commentRevision, keyVersion: list.keyVersion, documentKey };
      setThreads(next);
      setProblem('');
    } catch (error) {
      if (latest.current.id === id) setProblem(shareMessage(error, 'Comments could not be loaded.'));
    }
  }, [id, keyFor, server]);

  // Another document, or the vault was locked: nothing of the last one stays.
  useEffect(() => {
    latest.current = { ...NONE, id };
    return () => {
      latest.current = NONE;
      setThreads(null);
      setProblem('');
      setSelected(null);
      setDraft(null);
    };
  }, [id]);

  useEffect(() => {
    const known = latest.current;
    if (id && (revision > known.revision || keyVersion > known.keyVersion)) load();
  }, [id, revision, keyVersion, load]);

  /* ---- In the text ---- */

  const open = useMemo(() => (threads ?? []).filter((thread) => !thread.resolvedAt), [threads]);

  useEffect(() => {
    if (!editor) return undefined;
    let timer;
    const find = () => {
      if (editor.isDestroyed) return;
      setPlaces(open.length ? placesIn(editor.state.doc, open) : new Map());
    };
    // Also when a page puts a newer text in place, which is not an "update".
    const later = ({ transaction }) => {
      if (!transaction.docChanged) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(find, FIND_AGAIN_AFTER_MS);
    };
    timer = window.setTimeout(find, 0);
    if (open.length) editor.on('transaction', later);
    return () => { window.clearTimeout(timer); editor.off('transaction', later); };
  }, [editor, open]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const marks = [...places].map(([thread, range]) => ({
      ...range, id: thread, className: `comment-mark ${thread === selected ? 'is-current' : ''}`,
    }));
    const [writing] = draft?.quote ? placesIn(editor.state.doc, [{ ...draft, id: 'draft' }]).values() : [];
    editor.commands.setHighlights('comments', writing ? [...marks, { ...writing, className: 'comment-mark is-current' }] : marks);
  }, [editor, places, selected, draft]);

  // A click on commented words chooses their thread.
  useEffect(() => {
    if (!editor || !places.size) return undefined;
    const { view } = editor;
    const pick = (event) => {
      if (!event.target.closest('.comment-mark')) return;
      const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
      const [thread] = [...places].find(([, { from, to }]) => at >= from && at <= to) ?? [];
      if (!thread) return;
      setSelected(thread);
      onPick();
    };
    view.dom.addEventListener('click', pick);
    return () => view.dom.removeEventListener('click', pick);
  }, [editor, places, onPick]);

  /** Scrolls to the words a thread is about. */
  const show = useCallback((thread) => {
    setSelected(thread);
    const range = places.get(thread);
    if (!range || editor.isDestroyed) return;
    const { node } = editor.view.domAtPos(range.from);
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    (node.nodeType === 1 ? node : node.parentElement)?.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
  }, [editor, places]);

  /* ---- Changing them ---- */

  /** Starts a comment on the selected words, or on the whole document when none are. */
  const startDraft = useCallback(() => {
    const { from, to } = editor.state.selection;
    setSelected(null);
    setDraft({ id: crypto.randomUUID(), ...placeAt(editor.state.doc, from, to) });
  }, [editor]);

  /** Sends a comment, or a reply with `parentId`. The same `commentId` sent twice is kept once. */
  const add = useCallback(async ({ commentId, parentId, text, place }) => {
    const attempt = async () => {
      const { documentKey, keyVersion: version } = latest.current;
      return server.add({ keyVersion: version, ...await sealComment(documentKey, { id: commentId, parentId, text, place, by }) });
    };
    try {
      if (!latest.current.documentKey) await load();
      await attempt();
    } catch (error) {
      if (error?.code === 'key_changed') { await load(); await attempt(); } // somebody was removed a moment ago
      else if (error?.code !== 'comment_exists') throw error;
    }
    await load();
  }, [server, by, load]);

  /** Deleted or resolved by someone else in the meantime counts as done: the new list shows it. */
  const change = useCallback(async (request) => {
    try {
      await request();
    } catch (error) {
      if (error?.code !== 'no_comment') throw error;
    }
    await load();
  }, [load]);
  const resolve = useCallback((thread, resolved) => change(() => server.resolve(thread, resolved)), [server, change]);
  const remove = useCallback((comment) => change(() => server.remove(comment)), [server, change]);

  return {
    ready: Boolean(id), threads, openCount: open.length, places, problem, selected, draft,
    show, startDraft, cancelDraft: useCallback(() => setDraft(null), []), add, resolve, remove, reload: load,
  };
}
