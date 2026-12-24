import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, Link2, Lock, Trash2 } from 'lucide-react';
import { createLink, getShare, readLinks, removeLink } from '../share/sharedDocs';
import { MAX_NAME } from '../share/linkKeys.js';
import { SharingNeeds, ShareState } from './ShareState';
import { useAction } from './useAction';
import { ask } from './ask';

const day = (date) => new Date(date).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Share page: links that open a document without an account, to read and
 * comment, for a number of days (S9). One for each person, so that a comment
 * says who wrote it and one of them can be ended alone.
 */
export default function ShareLinks({ docId, title, row, status, vaultKey, onNotify }) {
  const links = useLiveQuery(async () => {
    const share = await getShare(docId);
    return share && vaultKey ? readLinks(share) : [];
  }, [docId, vaultKey]) ?? [];
  const [name, setName] = useState('');
  const [days, setDays] = useState('30');
  const { busy, message, run } = useAction();

  const create = (event) => {
    event.preventDefault();
    run(async () => {
      await createLink(docId, { name, days: Number(days) });
      onNotify(`The link for ${name.trim()} is ready.`);
      setName('');
    }, 'The link could not be made. Try again.');
  };

  const copy = (link) => navigator.clipboard.writeText(link.address)
    .then(() => onNotify('Link copied.'), () => onNotify('The link could not be copied. Try again.'));

  const remove = async (link) => {
    const sure = await ask({
      title: 'Delete link?',
      text: [`The link for ${link.name ?? 'this person'} will no longer open “${title}”.`, 'This cannot take back what they already read or copied.'],
      action: 'Delete',
    });
    if (!sure) return;
    run(async () => {
      await removeLink(docId, link.id);
      onNotify('The link was deleted.');
    }, 'The link could not be deleted, so it still works. Try again.');
  };

  return (
    <section className="share-glass-card share-card-section" aria-label="Share with a link">
      <div className="share-section-head">
        <div className="share-icon-bubble share-bubble-gold">
          <Link2 size={20} strokeWidth={2.4} />
        </div>
        <div className="share-section-title-wrap">
          <div className="share-title-flex">
            <h2>Share with a link</h2>
            <span className="share-rsa-tag"><Lock size={12} /> End-to-end encrypted</span>
          </div>
          <p>For a supervisor or anyone without an account. Anyone with the link can read and comment.</p>
        </div>
      </div>

      <div className="share-card-body-panel">
        <SharingNeeds status={status} />
        {status === 'unlocked' && (
          <form className="people-form" onSubmit={create}>
            <div className="people-field people-field-wide">
              <label htmlFor="link-name">Who it is for</label>
              <input id="link-name" required autoComplete="off" maxLength={MAX_NAME} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Dr. Ahmed" />
            </div>
            <div className="people-field">
              <label htmlFor="link-days">Works for</label>
              <select id="link-days" value={days} onChange={(event) => setDays(event.target.value)}>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
              </select>
            </div>
            <button type="submit" className="share-action-primary-btn people-go" disabled={busy || !name.trim()}>
              <Link2 size={16} /> <span>{busy ? 'Working…' : 'Create link'}</span>
            </button>
          </form>
        )}

        {message && <p className="people-message" role="alert">{message}</p>}

        {links.length > 0 && (
          <>
            <ul className="people-list" aria-label="Links to this document">
              {links.map((link) => (
                <li key={link.id}>
                  <div className="people-who">
                    <strong dir="auto">{link.name ?? 'This link could not be opened'}</strong>
                    {link.expired
                      ? <span className="people-warning">Expired on {day(link.expiresAt)}</span>
                      : <span>Works until {day(link.expiresAt)}</span>}
                  </div>
                  {link.address && !link.expired && (
                    <button type="button" className="share-copy-key-btn" onClick={() => copy(link)}><Copy size={14} /> <span>Copy link</span></button>
                  )}
                  <button type="button" className="people-remove" onClick={() => remove(link)} disabled={busy} aria-label={`Delete the link for ${link.name ?? 'this person'}`} title="Delete the link">
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
            {row && links.some((link) => !link.expired) && <ShareState row={row} />}
          </>
        )}
      </div>
    </section>
  );
}
