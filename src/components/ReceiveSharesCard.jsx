import { useEffect, useState, useSyncExternalStore } from 'react';
import { Inbox } from 'lucide-react';
import { getVaultKey, subscribeVaultKey } from '../storage/vaultSession';
import { receiving, setReceiving, shareMessage } from '../share/sharedDocs';

/**
 * Settings → Account: may other accounts find this one by email and share a
 * document with it (S9)? Off until it is turned on here.
 */
export default function ReceiveSharesCard() {
  const vaultKey = useSyncExternalStore(subscribeVaultKey, getVaultKey);
  const [known, setKnown] = useState(null); // { on, code }, or null until it has been asked
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const state = vaultKey ? known : null;

  useEffect(() => {
    if (!vaultKey) return undefined;
    let alive = true;
    receiving()
      .then((value) => { if (alive) { setKnown(value); setMessage(''); } })
      .catch((error) => { if (alive) setMessage(shareMessage(error, 'Could not check this setting. Try again later.')); });
    return () => { alive = false; };
  }, [vaultKey]);

  const change = async (on) => {
    setBusy(true);
    setMessage('');
    try {
      setKnown(await setReceiving(on));
    } catch (error) {
      setMessage(shareMessage(error, 'That could not be saved. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="set-v2-card-glass set-v2-mb-24">
      <div className="set-v2-diag-head">
        <div className="set-v2-diag-title-wrap">
          <Inbox size={18} className="set-v2-accent-icon" />
          <div>
            <h4>Receive shared documents</h4>
            <p>
              Lets people who know your email address share a document with you. It shows them that
              this address can receive documents, and nothing else. Turning it off keeps new people
              from sharing with you; what is already shared stays until you remove it.
            </p>
          </div>
        </div>
        <label className="set-v2-switch">
          <span className="dash-sr">Receive documents other accounts share with me</span>
          <input type="checkbox" checked={Boolean(state?.on)} disabled={!state || busy} onChange={(event) => change(event.target.checked)} />
          <span className="set-v2-slider" />
        </label>
      </div>

      {!vaultKey && (
        <p className="set-v2-field-note">
          Turn on sync above, or unlock it, to change this. Shared documents are locked with a key
          that only your sync password opens.
        </p>
      )}
      {state?.code && (
        <p className="set-v2-field-note">
          Your safety code: <strong>{state.code}</strong>. Someone sharing with you sees the same
          code. If the two differ, they should not share.
        </p>
      )}
      {message && <p className="set-v2-field-note" role="alert">{message}</p>}
    </div>
  );
}
