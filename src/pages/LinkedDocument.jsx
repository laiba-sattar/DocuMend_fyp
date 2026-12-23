/**
 * A document somebody shared with a link (S9): /read#<secret>.
 *
 * For a reader without an account, such as a supervisor. They read it and
 * comment on it, and nothing else. The text follows the owner's changes, and
 * nothing of it is stored in this browser (share/linkedDoc.js).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { MessageSquarePlus, Moon, Sun } from 'lucide-react';
import { LogoMark } from '../components/WorkspaceChrome';
import CommentsPanel from '../components/CommentsPanel';
import { useTheme } from '../components/theme';
import { buildExtensions } from '../editor/extensions';
import { navigate } from '../router';
import { openLinked } from '../share/linkedDoc';
import { shareMessage } from '../share/sharedDocs';
import { useComments } from '../share/useComments';
import './editor.css'; // the page itself looks like it does in the editor
import './shared-document.css';

const CHECK_EVERY_MS = 20 * 1000;
const secretInAddress = () => window.location.hash.slice(1);
const day = (date) => new Date(date).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

export default function LinkedDocument() {
  const { darkMode, toggleDarkMode } = useTheme();
  const [secret, setSecret] = useState(secretInAddress);
  const [linked, setLinked] = useState(null); // the open document, with its key
  const [notice, setNotice] = useState('Opening the document…');
  const [canRetry, setCanRetry] = useState(false);
  const [commentRevision, setCommentRevision] = useState(0);
  const linkedRef = useRef(null);
  const commentsRef = useRef(null);

  const options = useMemo(() => ({
    extensions: buildExtensions(),
    editable: false,
    editorProps: { attributes: { class: 'editor-prose', 'aria-label': 'Shared document' } },
  }), []);
  const editor = useEditor(options);

  /** Takes the document off the screen, with the reason where it was. */
  const close = useCallback((error) => {
    linkedRef.current = null;
    setLinked(null);
    setCanRetry(error?.code !== 'link_ended');
    setNotice(shareMessage(error, 'This document could not be opened. Try again.'));
    if (!editor.isDestroyed) editor.commands.setContent('', { emitUpdate: false });
  }, [editor]);

  const load = useCallback(async (isCurrent = () => true) => {
    try {
      const next = await openLinked(secret);
      if (!isCurrent() || editor.isDestroyed) return;
      if (linkedRef.current?.html !== next.html) editor.commands.setContent(next.html, { emitUpdate: false });
      linkedRef.current = next;
      setLinked(next);
      setCommentRevision(next.commentRevision);
      setNotice('');
    } catch (error) {
      // A connection that is gone for a moment is no reason to take away what is being read.
      if (isCurrent() && (!linkedRef.current || error?.code === 'link_ended')) close(error);
    }
  }, [secret, editor, close]);

  useEffect(() => {
    if (!editor) return undefined;
    let current = true;
    Promise.resolve().then(() => load(() => current)); // once this render is done
    return () => { current = false; linkedRef.current = null; };
  }, [editor, load]);

  // Another link pasted over this one.
  useEffect(() => {
    const onChange = () => { setLinked(null); setCanRetry(false); setNotice('Opening the document…'); setSecret(secretInAddress()); };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  // Does the link still work, and is this still the newest text?
  useEffect(() => {
    const check = async () => {
      const before = linkedRef.current;
      if (!before || document.visibilityState !== 'visible') return;
      try {
        const now = await before.server.status();
        if (linkedRef.current !== before) return;
        setCommentRevision(now.commentRevision);
        if (now.revision !== before.revision || now.keyVersion !== before.keyVersion) load(() => linkedRef.current === before);
      } catch (error) {
        if (error?.code === 'link_ended' && linkedRef.current === before) close(error);
      }
    };
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [load, close]);

  /* ---- Comments ---- */

  const keyFor = useCallback(async (version) => {
    const current = linkedRef.current;
    return (current?.keyVersion === version ? current : await openLinked(secret)).documentKey;
  }, [secret]);
  /** On a narrow screen the comments are below the text. */
  const showComments = () => window.setTimeout(() => {
    const top = commentsRef.current?.getBoundingClientRect().top ?? 0;
    if (top > window.innerHeight * 0.7 || top < 0) commentsRef.current.scrollIntoView({ block: 'start' });
  }, 0);
  const comments = useComments(editor, linked && {
    id: secret, revision: commentRevision, keyVersion: linked.keyVersion, keyFor, server: linked.server.comments, by: linked.by,
  }, showComments);

  return (
    <div className={`dash-shell ${darkMode ? 'dash-dark' : ''}`}>
      <main className="shared-main linked-main">
        <header className="linked-top">
          <button type="button" className="linked-home" onClick={() => navigate('/')} aria-label="DocuMend home"><LogoMark /></button>
          <button type="button" className="shared-back" onClick={toggleDarkMode} aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}>
            {darkMode ? <Moon size={16} /> : <Sun size={16} />}
          </button>
        </header>

        {linked && (
          <>
            <div className="shared-head">
              <div className="shared-title">
                <h1 className="dash-serif">{linked.title}</h1>
                <p>Shared by {linked.owner.name} with {linked.by || 'you'}</p>
              </div>
              <span className="shared-badge">Available until {day(linked.expiresAt)}</span>
            </div>
            <div className="shared-tools" role="toolbar" aria-label="Comments">
              <button
                type="button"
                className="shared-comment"
                title="Comment on the selected text"
                onMouseDown={(event) => event.preventDefault()} // keeps the selection
                onClick={() => { comments.startDraft(); showComments(); }}
              >
                <MessageSquarePlus size={16} /> Comment
              </button>
            </div>
          </>
        )}

        {notice && (
          <div className="shared-notice" role="status">
            <p>{notice}</p>
            {canRetry && !linked && <button type="button" onClick={() => { setCanRetry(false); setNotice('Opening the document…'); load(); }}>Try again</button>}
          </div>
        )}

        <div className="shared-body" hidden={!linked}>
          <div className="editor-paper-wrap shared-paper-wrap">
            <div className="editor-paper"><EditorContent editor={editor} /></div>
          </div>
          {linked && (
            <aside ref={commentsRef} className="shared-comments" aria-label="Comments">
              <h2>Comments{comments.openCount > 0 && ` (${comments.openCount})`}</h2>
              <CommentsPanel comments={comments} />
            </aside>
          )}
        </div>
      </main>
    </div>
  );
}
