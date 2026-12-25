import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Eye, Inbox, Pencil } from 'lucide-react';
import { navigate } from '../router';
import { formatModified } from '../storage/format';
import { getVaultKey, requestUnlock, subscribeVaultKey } from '../storage/vaultSession';
import { vaultStatus } from '../sync/vaultSetup';
import { listSharedWithMe, receiving, sharedAddress, shareMessage } from '../share/sharedDocs';
import '../pages/shared-document.css';

const toSettings = () => navigate('/settings');

/** What to show when there is no list: { text, label, action }. */
async function reasonForNothing() {
  if (!getVaultKey()) {
    return await vaultStatus() === 'none'
      ? { text: 'Receiving documents needs a sync password.', label: 'Set one up in Settings', action: toSettings }
      : { text: 'Shared documents are locked with your sync password.', label: 'Unlock', action: requestUnlock };
  }
  return (await receiving()).on
    ? { text: 'Nothing is shared with you yet. People need the email address of your account.' }
    : { text: 'To let people share with you, turn on “Receive shared documents”.', label: 'Open Settings', action: toSettings };
}

/** My documents → Shared with me: what other accounts share with this one (S9). Read from the server each time. */
export default function SharedWithMe({ search }) {
  const vaultKey = useSyncExternalStore(subscribeVaultKey, getVaultKey);
  const [rows, setRows] = useState([]);
  const [notice, setNotice] = useState({ text: 'Looking for shared documents…' });

  const load = useCallback(async () => {
    try {
      const found = getVaultKey() ? await listSharedWithMe() : [];
      if (!found.length) setNotice(await reasonForNothing());
      setRows(found);
    } catch (error) {
      setRows([]);
      setNotice({ text: shareMessage(error, 'The list could not be loaded.'), label: 'Try again', action: load });
    }
  }, []);

  useEffect(() => {
    load();
    const again = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [load, vaultKey]);

  const wanted = search.trim().toLowerCase();
  const shown = rows.filter((row) => `${row.title ?? ''} ${row.owner.name} ${row.owner.email}`.toLowerCase().includes(wanted));

  if (!shown.length) {
    return (
      <div className="docs-empty dash-rise dash-d4" role="status">
        <Inbox size={22} />
        <p>{rows.length ? `Nothing shared with you matches “${search}”.` : notice.text}</p>
        {!rows.length && notice.action && <button type="button" onClick={() => notice.action()}>{notice.label}</button>}
      </div>
    );
  }

  return (
    <ul className="shared-list dash-rise dash-d4">
      {shown.map((row) => (
        <li key={row.id}>
          <button type="button" className="shared-row" onClick={() => navigate(sharedAddress(row.id, row.permission))}>
            <span className="shared-row-main">
              <strong>{row.title ?? 'A document this account cannot unlock'}</strong>
              <span>{row.owner.name} · {row.owner.email}</span>
            </span>
            <span className="shared-badge">
              {row.permission === 'EDIT' ? <><Pencil size={12} /> Can edit</> : <><Eye size={12} /> Can view</>}
            </span>
            <span className="shared-row-date">{formatModified(new Date(row.updatedAt).getTime())}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
