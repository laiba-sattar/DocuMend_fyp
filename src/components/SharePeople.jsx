import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Lock, MessageSquareText, ShieldAlert, Trash2, UserPlus, Users } from 'lucide-react';
import { peekVaultKey, subscribeVaultKey } from '../storage/vaultSession';
import { vaultStatus } from '../sync/vaultSetup';
import {
  checkShare, deleteComments, findPerson, getShare, isBehind, removePerson, setPermission, shareWith,
} from '../share/sharedDocs';
import ShareLinks from './ShareLinks';
import { SharingNeeds, ShareState } from './ShareState';
import { useAction } from './useAction';
import { ask } from './ask';
import './share-people.css';

/**
 * Share page: gives other DocuMend accounts access to one document, and takes
 * it away again (S9). Two steps on purpose: the safety code is shown before
 * anything is shared, not after. Below it is the card for people without an
 * account (ShareLinks).
 */
export default function SharePeople({ docId, title, onNotify }) {
  const vaultKey = useSyncExternalStore(subscribeVaultKey, peekVaultKey);
  const [status, setStatus] = useState('checking'); // what vaultStatus() says
  const row = useLiveQuery(() => getShare(docId), [docId]);
  const [email, setEmail] = useState('');
  const [permission, setNewPermission] = useState('VIEW');
  const [person, setPerson] = useState(null); // found, and waiting for "Share"
  const { busy, message, setMessage, run } = useAction();

  useEffect(() => {
    let alive = true;
    vaultStatus()
      .then((value) => { if (alive) setStatus(value); })
      .catch(() => { if (alive) setStatus('unavailable'); });
    if (vaultKey) checkShare(docId);
    return () => { alive = false; };
  }, [vaultKey, docId]);

  const find = (event) => {
    event.preventDefault();
    run(async () => setPerson(await findPerson(email)), 'That address could not be checked. Try again.');
  };

  const share = () => run(async () => {
    await shareWith(docId, person, permission);
    onNotify(`“${title}” is shared with ${person.email}.`);
    setPerson(null);
    setEmail('');
  }, 'The document could not be shared. Try again.');

  const change = (entry, value) => run(async () => {
    await setPermission(docId, entry.id, value);
    onNotify(`${entry.email} can now ${value === 'EDIT' ? 'edit it' : 'only read it and comment'}.`);
  }, 'That could not be changed. Try again.');

  const remove = async (entry) => {
    const sure = await ask({
      title: 'Stop sharing?',
      text: [
        `${entry.email} will no longer be able to open “${title}”.`,
        'This cannot take back what they already read or copied.',
        ...(isBehind(row) ? ['There is a change you have not loaded yet. Open the document and load it first if you want to keep it.'] : []),
      ],
      action: 'Stop sharing',
    });
    if (!sure) return;
    run(async () => {
      await removePerson(docId, entry.id);
      onNotify(`${entry.email} can no longer open it.`);
    }, 'They could not be removed, so they still have access. Try again.');
  };

  const forget = async () => {
    const text = [`All comments on “${title}” will be deleted.`, 'This cannot be undone.'];
    if (!await ask({ title: 'Delete comments?', text, action: 'Delete' })) return;
    run(async () => {
      await deleteComments(docId);
      onNotify('The comments were deleted.');
    }, 'The comments could not be deleted. Try again.');
  };

  return (
    <>
    <section className="share-glass-card share-card-section" aria-label="Share with a DocuMend account">
      <div className="share-section-head">
        <div className="share-icon-bubble share-bubble-gold">
          <Users size={20} strokeWidth={2.4} />
        </div>
        <div className="share-section-title-wrap">
          <div className="share-title-flex">
            <h2>Share with a DocuMend account</h2>
            <span className="share-rsa-tag"><Lock size={12} /> End-to-end encrypted</span>
          </div>
          <p>They find it under My documents → Shared with me. It follows your changes until you stop sharing.</p>
        </div>
      </div>

      <div className="share-card-body-panel">
        <SharingNeeds status={status} />
        {status === 'unlocked' && !person && (
          <form className="people-form" onSubmit={find} noValidate>
            <div className="people-field people-field-wide">
              <label htmlFor="people-email">Their email address</label>
              <input id="people-email" type="email" required autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" />
            </div>
            <div className="people-field">
              <label htmlFor="people-permission">They can</label>
              <select id="people-permission" value={permission} onChange={(event) => setNewPermission(event.target.value)}>
                <option value="VIEW">View</option>
                <option value="EDIT">Edit</option>
              </select>
            </div>
            <button type="submit" className="share-action-primary-btn people-go" disabled={busy || !email.trim()}>
              <UserPlus size={16} /> <span>{busy ? 'Checking…' : 'Continue'}</span>
            </button>
          </form>
        )}

        {status === 'unlocked' && person && (
          <div className="people-confirm">
            <p>
              <strong>{person.email}</strong> will be able to {permission === 'EDIT' ? 'read, change and comment on' : 'read and comment on'} “{title}”.
            </p>
            <p>
              Their safety code is <code className="people-code">{person.code}</code>. They see theirs
              in Settings → Account. For something sensitive, call them and compare: if the two codes
              differ, do not share.
            </p>
            <div className="people-actions">
              <button type="button" className="share-action-primary-btn people-go" onClick={share} disabled={busy}>
                <Lock size={15} /> <span>{busy ? 'Encrypting…' : 'Share'}</span>
              </button>
              <button type="button" className="share-copy-key-btn" onClick={() => { setPerson(null); setMessage(''); }} disabled={busy}>Cancel</button>
            </div>
          </div>
        )}

        {message && <p className="people-message" role="alert">{message}</p>}

        {row?.people.length === 0 && !row.links.length && row.comments > 0 && (
          <div className="people-kept">
            <p className="people-note">
              <MessageSquareText size={14} /> No one has access now. {row.comments === 1 ? '1 comment is' : `${row.comments} comments are`} kept,
              and the next person you share this with can read {row.comments === 1 ? 'it' : 'them'}.
            </p>
            <button type="button" className="people-link" onClick={forget} disabled={busy || status !== 'unlocked'}><Trash2 size={13} /> Delete comments</button>
          </div>
        )}

        {row?.people.length > 0 && (
          <>
            <ul className="people-list" aria-label="People with access">
              {row.people.map((entry) => (
                <li key={entry.id}>
                  <div className="people-who">
                    <strong>{entry.email}</strong>
                    {entry.keyChanged
                      ? <span className="people-warning"><ShieldAlert size={13} /> Their key changed since you shared this. Remove them, and compare codes before you share again.</span>
                      : <span>Safety code {entry.code}</span>}
                  </div>
                  <select aria-label={`What ${entry.email} can do`} value={entry.permission} onChange={(event) => change(entry, event.target.value)} disabled={busy || status !== 'unlocked'}>
                    <option value="VIEW">View</option>
                    <option value="EDIT">Edit</option>
                  </select>
                  <button type="button" className="people-remove" onClick={() => remove(entry)} disabled={busy || status !== 'unlocked'} aria-label={`Stop sharing with ${entry.email}`} title="Stop sharing">
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
            <ShareState row={row} />
          </>
        )}
      </div>
    </section>
    <ShareLinks docId={docId} title={title} row={row} status={status} vaultKey={vaultKey} onNotify={onNotify} />
    </>
  );
}
