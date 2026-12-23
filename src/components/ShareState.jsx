import { Unlock } from 'lucide-react';
import { navigate } from '../router';
import { requestUnlock } from '../storage/vaultSession';
import { isBehind } from '../share/sharedDocs';

/** What is in the way of sharing, for both cards of the Share page. `status` is what vaultStatus() says. */
export function SharingNeeds({ status }) {
  // As tall as the notes below, so the page does not move under a click when one of them arrives.
  if (status === 'checking') return <p className="people-note">Loading…</p>;
  if (status === 'none') {
    return (
      <p className="people-note">
        Sharing needs a sync password, because it protects the keys.
        <button type="button" className="people-link" onClick={() => navigate('/settings')}>Set one up in Settings</button>
      </p>
    );
  }
  if (status === 'unavailable') return <p className="people-note">Could not reach the server. Sharing needs a connection.</p>;
  if (status !== 'locked') return null;
  return (
    <p className="people-note">
      Your documents are locked.
      <button type="button" className="people-link" onClick={() => requestUnlock()}><Unlock size={13} /> Unlock</button>
    </p>
  );
}

/** Do the others have the newest text? */
export function ShareState({ row }) {
  return (
    <p className="people-note" role="status">
      {row.problem ? `Your latest text was not sent: ${row.problem}`
        : isBehind(row) ? `${row.remoteBy ?? 'You, on another device,'} changed this document. Open it in the editor to load that version.`
          : row.pending ? 'Your latest changes are waiting to be sent.'
            : 'They see your latest version.'}
    </p>
  );
}
