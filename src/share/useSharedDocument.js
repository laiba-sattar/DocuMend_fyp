/**
 * useSharedDocument.js — a document another account shares with this one, while
 * it is on screen (S9).
 *
 * Used by both pages that can show one: the editor (/editor?shared=…) for
 * someone who may change it, and the reading page (/shared?id=…) for someone
 * who may only view it. Opened on the wrong one, it goes to the other.
 *
 * It is read from the server and put in the page's editor only: nothing of it
 * is stored in this browser, so it is gone as soon as its owner stops sharing.
 * That also means it needs a connection, and there is no version history here.
 * The owner's browser keeps one.
 *
 * If somebody else saved while this reader was writing, nothing is sent until
 * the reader says which of the two texts to go on with (`conflict`).
 *
 *   id       the share's id, or null while the page shows something else.
 *   editing  is this the page for changing it?
 *   onText   called when a text was put in the editor, or taken out of it.
 *   onSaved  called when the server has what is on screen. Both must stay the
 *            same function.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { EditorState } from '@tiptap/pm/state';
import { ask } from '../components/ask';
import { navigate, redirect } from '../router';
import { keepOpenWhile, peekVaultKey, subscribeVaultKey } from '../storage/vaultSession';
import { leaveShared, openShared, saveShared, sharedAddress, sharedStatus, shareMessage } from './sharedDocs';

const SAVE_AFTER_TYPING_MS = 2000;
const TRY_AGAIN_EVERY_MS = 5000; // whatever a save left behind
const CHECK_EVERY_MS = 20 * 1000;

const OPENING = 'Opening the document…';

const SAVE_LABEL = {
  saved: 'Saved',
  saving: 'Saving…',
  unsaved: 'Not saved yet',
  failed: 'Not saved. Trying again…',
  refused: 'Not saved',
};

const nothing = () => {};

export function useSharedDocument(editor, id, { editing = false, onText = nothing, onSaved = nothing } = {}) {
  const vaultKey = useSyncExternalStore(subscribeVaultKey, peekVaultKey);
  const [doc, setDoc] = useState(null); // what the page shows about it: title, owner, role
  const [notice, setNotice] = useState(OPENING); // shown instead of the page, or above it
  const [remedy, setRemedy] = useState(null); // the button beside the notice: 'unlock', 'retry' or none
  const [saveState, setSaveState] = useState('saved');
  const [savedAt, setSavedAt] = useState(null);
  const [conflict, setConflict] = useState(null); // { revision, changedBy } when somebody else saved first
  const [commentRevision, setCommentRevision] = useState(0);
  const [keyVersion, setKeyVersion] = useState(0);

  const sharedRef = useRef(null); // the open document with its key: what the next save is based on
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const refusedRef = useRef(false); // the server will not take this text: wait for another one
  const conflictRef = useRef(null);
  const timerRef = useRef(null);

  const noteConflict = useCallback((value) => { conflictRef.current = value; setConflict(value); }, []);

  /** Puts a text in the editor. With a fresh undo history, so Ctrl+Z cannot bring back what it replaced. */
  const show = useCallback((html, editable) => {
    if (editor.isDestroyed) return;
    editor.commands.setContent(html, { emitUpdate: false });
    editor.view.updateState(EditorState.create({ doc: editor.state.doc, plugins: editor.state.plugins }));
    editor.setEditable(editable, false);
    onText();
  }, [editor, onText]);

  /** Takes the document off the screen, with the reason where it was. */
  const close = useCallback((text, button = null) => {
    window.clearTimeout(timerRef.current);
    sharedRef.current = null;
    dirtyRef.current = false;
    noteConflict(null);
    setDoc(null);
    setRemedy(button);
    setNotice(text);
    show('', false);
  }, [show, noteConflict]);

  const load = useCallback(async (isCurrent = () => true, asking) => {
    try {
      const next = await openShared(id, asking);
      if (!isCurrent() || editor.isDestroyed) return;
      if ((next.role === 'EDIT') !== editing) {
        redirect(sharedAddress(id, next.role));
        return;
      }
      sharedRef.current = next;
      dirtyRef.current = false;
      refusedRef.current = false;
      noteConflict(null);
      show(next.html, editing);
      setDoc({ title: next.title, owner: next.owner, role: next.role, personId: next.personId });
      setKeyVersion(next.keyVersion);
      setSaveState('saved');
      setSavedAt(new Date(next.updatedAt).getTime());
      setNotice('');
      setRemedy(null);
    } catch (error) {
      if (!isCurrent()) return;
      const button = error?.code === 'vault_locked' ? 'unlock' : error?.code === 'share' || error?.status === 404 ? null : 'retry';
      close(shareMessage(error, 'This document could not be opened. Try again.'), button);
    }
  }, [id, editing, editor, show, close, noteConflict]);

  /** Sends what was typed. `over` is the revision to replace, after a conflict was settled. */
  const save = useCallback(async (over) => {
    const current = sharedRef.current;
    if (!current || !dirtyRef.current || savingRef.current || editor.isDestroyed) return;
    if ((conflictRef.current || refusedRef.current) && over === undefined) return;
    window.clearTimeout(timerRef.current);
    dirtyRef.current = false;
    savingRef.current = true;
    setSaveState('saving');
    try {
      const next = await saveShared(current, editor.getHTML(), over);
      if (sharedRef.current !== current) return;
      sharedRef.current = next;
      noteConflict(null);
      setNotice('');
      setSaveState(dirtyRef.current ? 'unsaved' : 'saved');
      setSavedAt(Date.now());
      onSaved();
    } catch (error) {
      if (sharedRef.current !== current) return;
      dirtyRef.current = true;
      setSaveState('failed');
      if (error?.code === 'revision_conflict') {
        noteConflict(await sharedStatus(id).catch(() => null));
      } else if (error?.status === 404) {
        close('This document is not shared with you any more, so your last change was not saved.');
      } else if (error?.status === 413) {
        refusedRef.current = true;
        setSaveState('refused');
        setNotice('This document is too large to save (5 MB at most). Remove a picture, or make the text shorter.');
      } else if (error?.code === 'view_only') {
        sharedRef.current = { ...current, role: 'VIEW' };
        editor.setEditable(false, false);
        dirtyRef.current = false;
        setSaveState('refused');
        setDoc((now) => now && { ...now, role: 'VIEW' });
        setNotice('You can now only read this document, so your last change was not saved. Reload the page to see its latest version.');
      }
    } finally {
      savingRef.current = false;
    }
  }, [id, editor, close, noteConflict, onSaved]);

  // Every edit is sent once the typing pauses.
  useEffect(() => {
    if (!editor || !id) return undefined;
    const onUpdate = () => {
      if (!sharedRef.current) return;
      dirtyRef.current = true;
      refusedRef.current = false;
      if (!savingRef.current) setSaveState('unsaved');
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => save(), SAVE_AFTER_TYPING_MS);
    };
    editor.on('update', onUpdate);
    const retry = window.setInterval(() => save(), TRY_AGAIN_EVERY_MS);
    return () => {
      editor.off('update', onUpdate);
      window.clearInterval(retry);
      window.clearTimeout(timerRef.current);
    };
  }, [editor, id, save]);

  // Opens it, and again after an unlock. Locking sends what is left and clears
  // the screen; the time limit waits for words that are not sent yet.
  useEffect(() => keepOpenWhile(() => dirtyRef.current || savingRef.current), []);
  useEffect(() => {
    if (!editor || !id) return undefined;
    if (!vaultKey && sharedRef.current) {
      save();
      close('Your documents are locked. Enter your sync password to open this one.', 'unlock');
      return undefined;
    }
    let current = true;
    load(() => current);
    return () => { current = false; };
  }, [editor, id, vaultKey, load, save, close]);

  // Is it still shared, and is this still the newest text?
  useEffect(() => {
    if (!id) return undefined;
    const check = async () => {
      const before = sharedRef.current;
      if (document.visibilityState !== 'visible') { save(); return; } // a phone may close a page it hides
      if (!before) return;
      try {
        const now = await sharedStatus(id);
        if (sharedRef.current) {
          setCommentRevision(now.commentRevision);
          setKeyVersion(now.keyVersion);
        }
        if (sharedRef.current !== before || savingRef.current) return; // a save is ahead of this answer
        if (now.revision !== before.revision && dirtyRef.current) noteConflict(now);
        else if (!dirtyRef.current && (now.revision !== before.revision || now.role !== before.role)) {
          load(() => sharedRef.current === before && !dirtyRef.current, { ask: false }); // not over what is typed meanwhile
        }
      } catch (error) {
        if (error?.status === 404 && sharedRef.current === before) close('This document is not shared with you any more.');
      }
    };
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [id, load, save, close, noteConflict]);

  // Leaving the page, or opening another document in its place: what is left is
  // sent, and nothing of this one stays.
  useEffect(() => {
    if (!editor || !id) return undefined;
    const onLeave = (event) => {
      if (!dirtyRef.current && !savingRef.current) return;
      save();
      event.preventDefault();
      event.returnValue = ''; // older browsers only look at this
    };
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('beforeunload', onLeave);
      save();
      close(OPENING); // what the next one starts with
    };
  }, [editor, id, save, close]);

  /** Saves what is left. Answers whether the server has all of it. */
  const finish = useCallback(async () => {
    while (savingRef.current) await new Promise((resolve) => { window.setTimeout(resolve, 30); });
    await save();
    return !dirtyRef.current;
  }, [save]);

  /** Takes it off this account's list, after asking. */
  const leave = useCallback(async () => {
    const current = sharedRef.current;
    if (!current) return;
    const sure = await ask({
      title: 'Remove from your list?',
      text: `You can open “${current.title}” again only if its owner shares it once more.`,
      action: 'Remove',
    });
    if (!sure) return;
    try {
      await leaveShared({ id, personId: current.personId });
      dirtyRef.current = false;
      navigate('/documents?view=shared');
    } catch (error) {
      setNotice(shareMessage(error, 'It could not be removed. Try again.'));
    }
  }, [id]);

  const keyFor = useCallback(async (version) => {
    const current = sharedRef.current;
    return (current?.keyVersion === version ? current : await openShared(id, { ask: false })).documentKey;
  }, [id]);

  return {
    doc,
    notice: id ? notice : '',
    remedy,
    conflict,
    saved: saveState === 'saved' && !conflict,
    saveLabel: conflict ? 'Not saved' : SAVE_LABEL[saveState],
    savedAt,
    finish,
    leave,
    reload: useCallback(() => load(), [load]),
    keepMine: useCallback(() => save(conflictRef.current?.revision), [save]),
    /** What useComments() needs, while it is open. */
    comments: doc && id ? { id, revision: commentRevision, keyVersion, keyFor } : null,
  };
}
