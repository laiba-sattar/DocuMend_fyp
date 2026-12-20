import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Unlock, X } from 'lucide-react';
import { useTheme } from './theme';
import { answerUnlock, subscribeVaultKey, unlockWanted } from '../storage/vaultSession';
import { unlockSync } from '../sync/vaultSetup';
import './workspace-chrome.css';
import './unlock-dialog.css';

/**
 * Asks for the sync password when something needs a document's text and the
 * vault is locked. Mounted once, in App: whatever needed the text calls
 * requestUnlock() and simply carries on when this closes.
 */
export default function UnlockDialog() {
  const wanted = useSyncExternalStore(subscribeVaultKey, unlockWanted);
  return wanted ? <Dialog /> : null;
}

function Dialog() {
  const { darkMode } = useTheme();
  const [secret, setSecret] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, [useRecovery]);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') answerUnlock(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    if (!secret || busy) return;
    setBusy(true);
    setMessage('');
    try {
      await unlockSync(secret, { recovery: useRecovery }); // closes this dialog when it works
    } catch (error) {
      setMessage(error?.message ?? 'That did not work. Try again.');
      setBusy(false);
      inputRef.current?.select();
    }
  };

  return (
    // The workspace colours are declared on .dash-shell, and this sits outside the page's own.
    <div className={`dash-shell unlock-shell ${darkMode ? 'dash-dark' : ''}`}>
      <div className="dash-modal-backdrop">
        <div className="dash-modal" role="dialog" aria-modal="true" aria-labelledby="unlock-title">
          <div className="dash-modal-head">
            <div>
              <p className="dash-modal-kicker">Encrypted on this device</p>
              <h2 id="unlock-title" className="dash-modal-title dash-serif">Unlock your documents</h2>
            </div>
            <button type="button" onClick={() => answerUnlock(false)} className="dash-modal-close" aria-label="Close"><X size={17} /></button>
          </div>
          <form onSubmit={submit}>
            <p className="dash-modal-text">
              The text of your documents is locked in this browser. Enter your sync password once, and
              it stays open until you close this tab.
            </p>
            <label className="dash-modal-label" htmlFor="unlock-secret">{useRecovery ? 'Backup code' : 'Sync password'}</label>
            <input
              id="unlock-secret"
              ref={inputRef}
              type={useRecovery ? 'text' : 'password'}
              autoComplete="off"
              className="dash-modal-input"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
            />
            {message && <p className="unlock-message" role="alert">{message}</p>}
            <button
              type="button"
              className="unlock-switch"
              onClick={() => { setUseRecovery((value) => !value); setSecret(''); setMessage(''); }}
            >
              {useRecovery ? 'Use your sync password instead' : 'Forgot it? Use your backup code'}
            </button>
            <div className="dash-modal-actions">
              <button type="button" onClick={() => answerUnlock(false)} className="dash-btn-quiet">Not now</button>
              <button type="submit" className="dash-btn-primary" disabled={busy || !secret}>
                <Unlock size={14} /> {busy ? 'Unlocking…' : 'Unlock'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
