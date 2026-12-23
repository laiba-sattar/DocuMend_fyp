import { useState } from 'react';
import { shareMessage } from '../share/sharedDocs';

/** Runs one sharing action at a time: `busy` meanwhile, and `message` says why it failed. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const run = async (action, fallback) => {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (error) {
      setMessage(shareMessage(error, fallback));
    } finally {
      setBusy(false);
    }
  };
  return { busy, message, setMessage, run };
}
