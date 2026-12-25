/**
 * PrivacyPanel — the review panel's Privacy tab: where this document's text is,
 * and which personal details are written in it.
 *
 * Both are read from what is really there. The scan runs here, on this device,
 * when the tab opens and after each pause in typing (privacyScan.js).
 */
import { useEffect, useState } from 'react';
import { Check, CheckCircle2, LockKeyhole, Minus } from 'lucide-react';
import { buildTextMap, toRange } from '../engine/textmap';
import { vaultStatus } from '../sync/vaultSetup';
import { findPersonalDetails } from './privacyScan';

const PAUSE_MS = 700;
const MOST_SHOWN = 50;
const SYNC = { unlocked: 'On', locked: 'Locked', none: 'Off' };

const Row = ({ on, label, value }) => (
  <div className={`editor-security-row ${on ? '' : 'is-off'}`}>
    <span>{on ? <Check size={13} /> : <Minus size={13} />} {label}</span>
    <strong>{value}</strong>
  </div>
);

const counted = (count, one, many) => (count ? [`${count} ${count === 1 ? one : many}`] : []);

/** `sharedBy` is set for a document of another account, which is on this screen only. */
function PrivacyPanel({ editor, docId, encrypted, vaultOpen, sharedWith, links, referenceLookup, sharedBy }) {
  const [sync, setSync] = useState(null);
  const [scan, setScan] = useState(null); // { map, found }

  useEffect(() => {
    let alive = true;
    vaultStatus().then((status) => { if (alive) setSync(status); }, () => { if (alive) setSync(null); });
    return () => { alive = false; };
  }, [vaultOpen]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return undefined;
    let timer = null;
    const run = () => {
      const map = buildTextMap(editor.state.doc);
      setScan({ map, found: findPersonalDetails(map.text) });
    };
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(run, PAUSE_MS); };
    timer = window.setTimeout(run, 0);
    editor.on('update', later);
    return () => { window.clearTimeout(timer); editor.off('update', later); };
  }, [editor, docId]);

  const show = ({ start, end }) => {
    const range = toRange(scan.map, start, end);
    if (range && range.to <= editor.state.doc.content.size) editor.chain().focus().setTextSelection(range).scrollIntoView().run();
  };

  const found = scan?.found ?? [];
  return (
    <div className="editor-insight-panel privacy-insight">
      <div className="editor-privacy-icon"><LockKeyhole size={22} /></div>
      <p className="editor-insight-kicker">This document</p>
      {sharedBy ? <h3>Shared by {sharedBy}</h3>
        : <h3>{sharedWith || links ? `Shared with ${[...counted(sharedWith, 'person', 'people'), ...counted(links, 'link', 'links')].join(' and ')}` : 'Only you can read it'}</h3>}
      <p>The writing checks run on this device. The text leaves it only encrypted{sharedBy ? '.' : ', when you turn on sync or share it.'}</p>
      {sharedBy ? (
        <>
          <Row on label="Encrypted on the server" value="On" />
          <Row on={false} label="Stored in this browser" value="No" />
        </>
      ) : (
        <>
          <Row on={encrypted} label="Encrypted in this browser" value={encrypted ? 'On' : 'Off'} />
          <Row on={sync === 'unlocked'} label="Encrypted sync" value={SYNC[sync] ?? 'Not known'} />
          <Row on={sharedWith > 0} label="Shared with accounts" value={sharedWith || 'No one'} />
          <Row on={links > 0} label="Links that open it" value={links || 'None'} />
        </>
      )}
      <Row on={referenceLookup} label="Online reference check" value={referenceLookup ? 'On' : 'Off'} />

      <p className="editor-insight-kicker editor-privacy-found">Personal details in the text</p>
      {scan && !found.length && <p><CheckCircle2 size={13} /> None found.</p>}
      {found.slice(0, MOST_SHOWN).map((detail) => (
        <button type="button" key={detail.start} className="editor-outline-item editor-detail-item" onClick={() => show(detail)} title="Show this in the document">
          <strong>{detail.text}</strong>
          <em>{detail.label}</em>
        </button>
      ))}
      {found.length > MOST_SHOWN && <p>And {found.length - MOST_SHOWN} more.</p>}
      <p className="editor-outline-empty">
        Looks for email addresses, phone numbers, ID card, payment card and bank account numbers. It cannot tell that a
        name or a street address is private, so read those yourself before you share.
      </p>
    </div>
  );
}

export default PrivacyPanel;
