/**
 * SharedDocument — one document another account shares with this one, at
 * /shared?id=… (S9).
 *
 * It is read from the server and kept on this screen only: nothing of it is
 * stored in this browser, so it is gone as soon as its owner stops sharing.
 * That also means it needs a connection, and there is no version history here.
 * The owner's browser keeps one.
 *
 * If somebody else saved while this reader was writing, nothing is sent until
 * the reader says which of the two texts to go on with.
 *
 * Everyone who can read the document can comment on it, beside the text.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { EditorState } from '@tiptap/pm/state';
import {
  ArrowLeft, Bold, Eye, Heading1, Heading2, Italic, List, ListOrdered, LogOut, MessageSquarePlus, Pencil, Pilcrow, Quote, Redo2,
  Strikethrough, Underline, Undo2, Unlock,
} from 'lucide-react';
import { MobileDrawer, MobileTopbar, Sidebar, WorkspaceModal } from '../components/WorkspaceChrome';
import { workspaceRoutes } from '../components/workspace-nav';
import { useTheme } from '../components/theme';
import { ask } from '../components/ask';
import { navigate } from '../router';
import { usePreference } from '../settings/preferences';
import { buildExtensions } from '../editor/extensions';
import { getVaultKey, requestUnlock, subscribeVaultKey } from '../storage/vaultSession';
import { leaveShared, openShared, saveShared, sharedStatus, shareMessage } from '../share/sharedDocs';
import { useComments } from '../share/useComments';
import CommentsPanel from '../components/CommentsPanel';
import './editor.css'; // the page itself looks like it does in the editor
import './shared-document.css';

const SAVE_AFTER_TYPING_MS = 2000;
const TRY_AGAIN_EVERY_MS = 5000; // whatever a save left behind
const CHECK_EVERY_MS = 20 * 1000;

const SAVE_LABEL = {
  saved: 'Saved',
  saving: 'Saving…',
  unsaved: 'Not saved yet',
  failed: 'Not saved. Trying again…',
};

const TOOLS = [
  { label: 'Undo', icon: Undo2, run: (chain) => chain.undo() },
  { label: 'Redo', icon: Redo2, run: (chain) => chain.redo() },
  { label: 'Heading 1', icon: Heading1, run: (chain) => chain.toggleHeading({ level: 1 }), on: ['heading', { level: 1 }] },
  { label: 'Heading 2', icon: Heading2, run: (chain) => chain.toggleHeading({ level: 2 }), on: ['heading', { level: 2 }] },
  { label: 'Normal text', icon: Pilcrow, run: (chain) => chain.setParagraph() },
  { label: 'Bold', icon: Bold, run: (chain) => chain.toggleBold(), on: ['bold'] },
  { label: 'Italic', icon: Italic, run: (chain) => chain.toggleItalic(), on: ['italic'] },
  { label: 'Underline', icon: Underline, run: (chain) => chain.toggleUnderline(), on: ['underline'] },
  { label: 'Strikethrough', icon: Strikethrough, run: (chain) => chain.toggleStrike(), on: ['strike'] },
  { label: 'Bullet list', icon: List, run: (chain) => chain.toggleBulletList(), on: ['bulletList'] },
  { label: 'Numbered list', icon: ListOrdered, run: (chain) => chain.toggleOrderedList(), on: ['orderedList'] },
  { label: 'Quote', icon: Quote, run: (chain) => chain.toggleBlockquote(), on: ['blockquote'] },
];

export default function SharedDocument() {
  const { darkMode, toggleDarkMode } = useTheme();
  const [privacyMode, setPrivacyMode] = usePreference('privacyMode');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [modal, setModal] = useState(null);

  const [id] = useState(() => new URLSearchParams(window.location.search).get('id') ?? '');
  const vaultKey = useSyncExternalStore(subscribeVaultKey, getVaultKey);
  const [shared, setShared] = useState(null); // what the page shows about it: title, owner, role
  // shown instead of the page; an address without ?id= has nothing to open
  const [notice, setNotice] = useState(() => (id ? 'Opening the document…' : 'No document was chosen. Open one from My documents → Shared with me.'));
  const [remedy, setRemedy] = useState(null); // the button under the notice: 'unlock', 'retry' or none
  const [saveState, setSaveState] = useState('saved');
  const [conflict, setConflict] = useState(null); // { revision, changedBy } when somebody else saved first
  const [commentRevision, setCommentRevision] = useState(0);
  const [keyVersion, setKeyVersion] = useState(0);

  const sharedRef = useRef(null); // the open document with its key: what the next save is based on
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const conflictRef = useRef(null);
  const timerRef = useRef(null);
  const commentsRef = useRef(null);

  const options = useMemo(() => ({
    extensions: buildExtensions(),
    editable: false,
    editorProps: { attributes: { class: 'editor-prose', 'aria-label': 'Shared document', spellcheck: 'true' } },
  }), []);
  const editor = useEditor(options);

  const pressed = useEditorState({
    editor,
    selector: ({ editor: e }) => (e ? TOOLS.map((tool) => Boolean(tool.on) && e.isActive(...tool.on)) : []),
  }) ?? [];

  const noteConflict = useCallback((value) => { conflictRef.current = value; setConflict(value); }, []);

  /** Takes the document off the screen, with the reason where it was. */
  const close = useCallback((text, button = null) => {
    window.clearTimeout(timerRef.current);
    sharedRef.current = null;
    dirtyRef.current = false;
    noteConflict(null);
    setShared(null);
    setRemedy(button);
    setNotice(text);
    if (editor && !editor.isDestroyed) {
      editor.setEditable(false, false);
      editor.commands.setContent('', { emitUpdate: false });
    }
  }, [editor, noteConflict]);

  const load = useCallback(async (isCurrent = () => true) => {
    if (!id) return;
    try {
      const next = await openShared(id);
      if (!isCurrent() || editor.isDestroyed) return;
      sharedRef.current = next;
      dirtyRef.current = false;
      noteConflict(null);
      editor.commands.setContent(next.html, { emitUpdate: false });
      // A fresh undo history, so Ctrl+Z cannot bring back the text this replaced.
      editor.view.updateState(EditorState.create({ doc: editor.state.doc, plugins: editor.state.plugins }));
      editor.setEditable(next.role !== 'VIEW', false);
      setShared({ title: next.title, owner: next.owner, role: next.role, personId: next.personId });
      setKeyVersion(next.keyVersion);
      setSaveState('saved');
      setNotice('');
      setRemedy(null);
    } catch (error) {
      if (!isCurrent()) return;
      const button = error?.code === 'vault_locked' ? 'unlock' : error?.status === 404 ? null : 'retry';
      close(shareMessage(error, 'This document could not be opened. Try again.'), button);
    }
  }, [id, editor, close, noteConflict]);

  /** Sends what was typed. `over` is the revision to replace, after a conflict was settled. */
  const save = useCallback(async (over) => {
    const current = sharedRef.current;
    if (!current || !dirtyRef.current || savingRef.current || editor.isDestroyed) return;
    if (conflictRef.current && over === undefined) return;
    window.clearTimeout(timerRef.current);
    dirtyRef.current = false;
    savingRef.current = true;
    setSaveState('saving');
    try {
      const next = await saveShared(current, editor.getHTML(), over);
      if (sharedRef.current !== current) return;
      sharedRef.current = next;
      noteConflict(null);
      setSaveState(dirtyRef.current ? 'unsaved' : 'saved');
    } catch (error) {
      if (sharedRef.current !== current) return;
      dirtyRef.current = true;
      setSaveState('failed');
      if (error?.code === 'revision_conflict') {
        noteConflict(await sharedStatus(id).catch(() => null));
      } else if (error?.status === 404) {
        close('This document is not shared with you any more, so your last change was not saved.');
      } else if (error?.code === 'view_only') {
        editor.setEditable(false, false);
        dirtyRef.current = false;
        setShared((now) => now && { ...now, role: 'VIEW' });
        setNotice('You can now only read this document, so your last change was not saved. Reload the page to see its latest version.');
      }
    } finally {
      savingRef.current = false;
    }
  }, [id, editor, close, noteConflict]);

  // Every edit is sent once the typing pauses.
  useEffect(() => {
    if (!editor) return undefined;
    const onUpdate = () => {
      if (!sharedRef.current) return;
      dirtyRef.current = true;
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
  }, [editor, save]);

  // Opens it, and again after an unlock. Locking sends what is left and clears the screen.
  useEffect(() => {
    if (!editor) return undefined;
    if (!vaultKey && sharedRef.current) {
      save();
      close('Your documents are locked. Enter your sync password to open this one.', 'unlock');
      return undefined;
    }
    let current = true;
    load(() => current);
    return () => { current = false; };
  }, [editor, vaultKey, load, save, close]);

  // Is it still shared, and is this still the newest text?
  useEffect(() => {
    const check = async () => {
      const before = sharedRef.current;
      if (!before || document.visibilityState !== 'visible') return;
      try {
        const now = await sharedStatus(id);
        if (sharedRef.current) {
          setCommentRevision(now.commentRevision);
          setKeyVersion(now.keyVersion);
        }
        if (sharedRef.current !== before || savingRef.current) return; // a save is ahead of this answer
        if (now.revision !== before.revision && dirtyRef.current) noteConflict(now);
        else if (!dirtyRef.current && (now.revision !== before.revision || now.role !== before.role)) load();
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
  }, [id, load, close, noteConflict]);

  useEffect(() => {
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
    };
  }, [save]);

  /* ---- Comments ---- */

  const keyFor = useCallback(async (version) => {
    const current = sharedRef.current;
    return (current?.keyVersion === version ? current : await openShared(id)).documentKey;
  }, [id]);
  /** On a narrow screen the comments are below the text. */
  const showComments = () => window.setTimeout(() => {
    const top = commentsRef.current?.getBoundingClientRect().top ?? 0;
    if (top > window.innerHeight * 0.7 || top < 0) commentsRef.current.scrollIntoView({ block: 'start' });
  }, 0);
  const comments = useComments(editor, shared ? { id, revision: commentRevision, keyVersion, keyFor } : null, showComments);

  const leave = async () => {
    const sure = await ask({
      title: 'Remove from your list?',
      text: `You can open “${shared.title}” again only if its owner shares it once more.`,
      action: 'Remove',
    });
    if (!sure) return;
    try {
      await leaveShared({ id, personId: shared.personId });
      dirtyRef.current = false;
      navigate('/documents?view=shared');
    } catch (error) {
      setNotice(shareMessage(error, 'It could not be removed. Try again.'));
    }
  };

  const goTo = (label) => navigate(workspaceRoutes[label] ?? '/documents');
  const canEdit = shared?.role === 'EDIT';
  const theirs = conflict?.changedBy === 'owner' ? 'The owner' : 'Someone else';

  return (
    <div className={`dash-shell ${darkMode ? 'dash-dark' : ''} ${privacyMode ? 'dash-private' : ''}`}>
      <MobileTopbar onMenu={() => setMobileSidebar(true)} onThemeToggle={toggleDarkMode} darkMode={darkMode} />
      <Sidebar
        activeNav="My documents"
        onNavigate={goTo}
        privacyMode={privacyMode}
        onPrivacyToggle={() => setPrivacyMode(!privacyMode)}
        darkMode={darkMode}
        onThemeToggle={toggleDarkMode}
        onLogout={() => setModal('logout')}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((value) => !value)}
      />
      <MobileDrawer
        open={mobileSidebar}
        onClose={() => setMobileSidebar(false)}
        activeNav="My documents"
        onNavigate={goTo}
        onPrivacyToggle={() => setPrivacyMode(!privacyMode)}
        onLogout={() => setModal('logout')}
      />

      <main className={`dash-main shared-main ${sidebarCollapsed ? 'is-wide' : ''}`}>
        <header className="shared-head">
          <button type="button" className="shared-back" onClick={() => navigate('/documents?view=shared')}>
            <ArrowLeft size={15} /> Shared with me
          </button>
          {shared && (
            <>
              <div className="shared-title">
                <h1 className="dash-serif">{shared.title}</h1>
                <p>Shared by {shared.owner.name} · {shared.owner.email}</p>
              </div>
              <span className="shared-badge">{canEdit ? <><Pencil size={12} /> Can edit</> : <><Eye size={12} /> Can view</>}</span>
              {canEdit && <span className="shared-save" role="status">{conflict ? 'Not saved' : SAVE_LABEL[saveState]}</span>}
              {shared.personId && (
                <button type="button" className="shared-back" onClick={leave}><LogOut size={14} /> Remove from my list</button>
              )}
            </>
          )}
        </header>

        {shared && (
          <div className="shared-tools" role="toolbar" aria-label={canEdit ? 'Formatting and comments' : 'Comments'}>
            {canEdit && TOOLS.map(({ label, icon: Icon, run }, index) => (
              <button
                key={label}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={Boolean(pressed[index])}
                onMouseDown={(event) => event.preventDefault()} // keeps the selection
                onClick={() => run(editor.chain().focus()).run()}
              >
                <Icon size={16} />
              </button>
            ))}
            <button
              type="button"
              className="shared-comment"
              title="Comment on the selected text"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { comments.startDraft(); showComments(); }}
            >
              <MessageSquarePlus size={16} /> Comment
            </button>
          </div>
        )}

        {conflict && (
          <div className="shared-notice" role="alert">
            <p>
              {theirs} changed this document while you were writing, so your last change is not saved.{' '}
              {conflict.changedBy === 'owner'
                ? 'If you keep yours, theirs stays in the owner’s Version history.'
                : 'If you keep yours, theirs may be gone for good.'}
            </p>
            <button type="button" onClick={() => load()}>Load theirs, drop my last change</button>
            <button type="button" onClick={() => save(conflict.revision)}>Keep mine</button>
          </div>
        )}
        {notice && (
          <div className="shared-notice" role="status">
            <p>{notice}</p>
            {remedy === 'unlock' && <button type="button" onClick={() => requestUnlock()}><Unlock size={14} /> Unlock</button>}
            {remedy === 'retry' && <button type="button" onClick={() => load()}>Try again</button>}
          </div>
        )}

        <div className="shared-body" hidden={!shared}>
          <div className="editor-paper-wrap shared-paper-wrap">
            <div className="editor-paper"><EditorContent editor={editor} /></div>
          </div>
          {shared && (
            <aside ref={commentsRef} className="shared-comments" aria-label="Comments">
              <h2>Comments{comments.openCount > 0 && ` (${comments.openCount})`}</h2>
              <CommentsPanel comments={comments} />
            </aside>
          )}
        </div>
      </main>

      <WorkspaceModal
        mode={modal}
        onClose={() => setModal(null)}
        onSubmit={() => setModal(null)}
        onLogout={() => { setModal(null); navigate('/'); }}
      />
    </div>
  );
}
