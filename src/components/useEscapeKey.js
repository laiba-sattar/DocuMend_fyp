import { useEffect, useLayoutEffect, useState } from 'react';

/**
 * Esc closes the dialog while `open` is true, and closing it puts the focus
 * back on whatever had it before the dialog opened, so the person is back
 * where they were.
 */
export default function useEscapeKey(open, onClose) {
  // Read while rendering: by the time an effect runs, a field in the dialog
  // with autoFocus has already taken the focus.
  const [opener, setOpener] = useState(() => (open ? document.activeElement : null));
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setOpener(open ? document.activeElement : null);
  }

  // Before the dialog is drawn: with useEffect an Esc in that moment was lost.
  useLayoutEffect(() => {
    if (!open) return undefined;
    // An Esc on an option closes its list, not the dialog the list is in.
    const onKey = (event) => { if (event.key === 'Escape' && !(event.target instanceof HTMLOptionElement)) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !(opener instanceof HTMLElement)) return undefined;
    return () => {
      // Only if the focus went nowhere, as it does when the dialog that held
      // it is removed. A dialog that puts the cursor back itself (the
      // editor's, after inserting) keeps that.
      const now = document.activeElement;
      if ((now && now !== document.body) || !opener.isConnected) return;
      // The page of a document puts its own cursor back at once. With a plain
      // focus() it stands at the very start for a moment, and typing lands there.
      if (opener.editor) opener.editor.view.focus();
      else opener.focus({ preventScroll: true });
    };
  }, [open, opener]);
}
