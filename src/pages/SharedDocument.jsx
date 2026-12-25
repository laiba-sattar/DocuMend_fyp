/**
 * SharedDocument — a document another account lets this one view, at
 * /shared?id=… (S9). Someone who may also change it gets the editor instead,
 * and an address from before that is sent there (share/useSharedDocument.js).
 *
 * Everyone who can read the document can comment on it, beside the text.
 */
import { useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { ArrowLeft, Eye, LogOut, MessageSquarePlus } from 'lucide-react';
import { MobileDrawer, MobileTopbar, Sidebar, WorkspaceModal } from '../components/WorkspaceChrome';
import { workspaceRoutes } from '../components/workspace-nav';
import { useTheme } from '../components/theme';
import { navigate } from '../router';
import { usePreference } from '../settings/preferences';
import { buildExtensions } from '../editor/extensions';
import { useComments } from '../share/useComments';
import { useSharedDocument } from '../share/useSharedDocument';
import CommentsPanel from '../components/CommentsPanel';
import SharedNotes from '../components/SharedNotes';
import './editor.css'; // the page itself looks like it does in the editor
import './shared-document.css';

export default function SharedDocument() {
  const { darkMode, toggleDarkMode } = useTheme();
  const [privacyMode, setPrivacyMode] = usePreference('privacyMode');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [modal, setModal] = useState(null);
  const [id] = useState(() => new URLSearchParams(window.location.search).get('id') || null);
  const commentsRef = useRef(null);

  const options = useMemo(() => ({
    extensions: buildExtensions(),
    editable: false,
    editorProps: { attributes: { class: 'editor-prose', 'aria-label': 'Shared document' } },
  }), []);
  const editor = useEditor(options);
  const shared = useSharedDocument(editor, id);
  const { doc } = shared;

  /** On a narrow screen the comments are below the text. */
  const showComments = () => window.setTimeout(() => {
    const top = commentsRef.current?.getBoundingClientRect().top ?? 0;
    if (top > window.innerHeight * 0.7 || top < 0) commentsRef.current.scrollIntoView({ block: 'start' });
  }, 0);
  const comments = useComments(editor, shared.comments, showComments);

  const goTo = (label) => navigate(workspaceRoutes[label] ?? '/documents');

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
          {doc && (
            <>
              <div className="shared-title">
                <h1 className="dash-serif">{doc.title}</h1>
                <p>Shared by {doc.owner.name} · {doc.owner.email}</p>
              </div>
              <span className="shared-badge"><Eye size={12} /> Can view</span>
              {doc.personId && (
                <button type="button" className="shared-back" onClick={shared.leave}><LogOut size={14} /> Remove from my list</button>
              )}
            </>
          )}
        </header>

        {doc && (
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
        )}

        {id ? <SharedNotes shared={shared} className="shared-notice" /> : (
          <div className="shared-notice" role="status">
            <p>No document was chosen. Open one from My documents → Shared with me.</p>
          </div>
        )}

        <div className="shared-body" hidden={!doc}>
          <div className="editor-paper-wrap shared-paper-wrap">
            <div className="editor-paper"><EditorContent editor={editor} /></div>
          </div>
          {doc && (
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
