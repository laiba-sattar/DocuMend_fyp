/**
 * Editor — the writing surface, served at the `/editor` route.
 *
 * The page is built on Tiptap 3 (a ProseMirror-based editor). The document
 * surface is <EditorContent>; the toolbar calls Tiptap commands through
 * runCommand(). Extensions live in src/editor/extensions.js, file import in
 * src/editor/importers.js, export in src/editor/exporters.js and on-screen
 * highlights (find matches now, engine issues later) in src/editor/highlights.js.
 *
 * Documents are loaded from and saved to IndexedDB (src/storage). The page
 * reads ?doc=<id> from the URL; changes are written back a second after you
 * stop typing, every 5 seconds while you keep typing, and when you switch
 * documents, press Ctrl+S, or leave the page.
 * Documents are stored as HTML, which Version history can read directly.
 * ?shared=<id> instead opens a document that another account lets this one
 * change. It is read from the server and saved there (share/useSharedDocument.js),
 * never in IndexedDB, so what belongs to a stored document (versions, folder,
 * name, status) is not offered for it.
 * The review panel shows real findings from the ODIE engine (src/engine),
 * which runs in a Web Worker and highlights what it finds on the page.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { EditorState } from '@tiptap/pm/state';
import './editor.css';
import {
  AlertTriangle,
  AlignJustify,
  ArrowUpRight,
  AtSign,
  Bookmark,
  BookOpen,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Cloud,
  Copy,
  Download,
  FileCheck2,
  FilePlus2,
  Files,
  FileText,
  FolderInput,
  FolderOpen,
  History,
  ImagePlus,
  Info,
  LayoutPanelTop,
  Link2,
  ListFilter,
  ListOrdered,
  LockKeyhole,
  LogOut,
  Maximize2,
  MessageSquarePlus,
  PanelTop,
  Pencil,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Printer,
  Quote,
  Redo2,
  RotateCcw,
  Save,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  Table2,
  TableColumnsSplit,
  TableRowsSplit,
  Trash2,
  TriangleAlert,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  MobileDrawer,
  MobileTopbar,
  Sidebar,
  WorkspaceModal,
} from '../components/WorkspaceChrome';
import { workspaceRoutes } from '../components/workspace-nav';
import { useTheme } from '../components/theme';
import { askToDelete } from '../components/ask';
import { useAuth } from '../components/useAuth';
import { navigate } from '../router';
import { usePreference } from '../settings/preferences';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CITATION_STYLES,
  DOCUMENT_TYPES,
  createDocument as saveNewDocument,
  deleteDocument,
  getDocument,
  listDocuments,
  renameDocument,
  setDocumentIssues,
  setDocumentCitationStyle,
  setDocumentStatus,
  setDocumentType,
  updateDocument,
} from '../storage/documents';
import { clockTime, countWords, pageLabel, pagesFor } from '../storage/format';
import { createVersion, maybeAutoVersion } from '../storage/versions';
import { createFolder, deleteFolder, listFolderOptions } from '../storage/folders';
import { listRemote, remoteListAsked } from '../sync/metadata';
import { loadNewerCopy, newerElsewhere, pullRemoteDocument } from '../sync/blobs';
import { vaultStatus } from '../sync/vaultSetup';
import { keepOpenWhile, onVaultLocked, peekVaultKey, requestUnlock, subscribeVaultKey } from '../storage/vaultSession';
import { messageFor } from '../storage/atRest';
import { logEvent } from '../storage/auditLog';
import { checkShare, getShare, isBehind, loadChange, ownerKeyFor, shareMessage, workingLinks } from '../share/sharedDocs';
import { useComments } from '../share/useComments';
import { useSharedDocument } from '../share/useSharedDocument';
import CommentsPanel from '../components/CommentsPanel';
import ListName from '../components/ListName';
import SharedNotes from '../components/SharedNotes';
import { holdOpen } from '../storage/openLock';
import { onSavedInOtherTab } from '../storage/tabs';
import { buildExtensions } from '../editor/extensions';
import { findRanges, replaceAll, replaceMatch } from '../editor/highlights';
import {
  bookmarkAtCursor, goTo, hasContents, insertCrossReference, listPlaces, removeBookmark, removeContents, setBookmark, updateContents,
} from '../editor/anchors';
import { insertWords } from '../editor/insertWords';
import { PICTURE_ACCEPT, PICTURE_WIDTHS, insertPicture, readPicture } from '../editor/images';
import { toggleRhythm } from '../editor/paragraphFormat';
import { changesAtSelection, listChanges, settleChanges } from '../editor/trackChanges';
import { IMPORT_ACCEPT, IMPORT_EXTENSIONS, importFile } from '../editor/importers';
import { exportDocx, exportTxt, printDocument } from '../editor/exporters';
import FileDialog from '../editor/FileDialog';
import CitationDialog from '../editor/CitationDialog';
import InsertDialog from '../editor/InsertDialog';
import PrivacyPanel from '../editor/PrivacyPanel';
import IssueHoverCard from '../editor/IssueHoverCard';
import { useIssueHover } from '../editor/useIssueHover';
import HomeRibbon from '../editor/HomeRibbon';
import { useEngine } from '../engine/useEngine';
import { buildTextMap } from '../engine/textmap';
import { citationAfterEdit, citationsOf, findReferenceRegion, formatEntryText, formatInText, listNameFor, nextIeeeNumber } from '../editor/citations';

/* ==========================================================================
   Content data
   ========================================================================== */

const AUTOSAVE_MS = 5000;
const SAVE_AFTER_TYPING_MS = 1000;

/** The font-size dropdown's values, as CSS sizes (the paper's base size is 12px). */
const FONT_SIZES = { 3: '11px', 4: '12px', 5: '14px', 6: '16px' };

/** What the page was opened with, if anything: ?doc=<id> or ?shared=<id>. */
const idFromUrl = (name) => new URLSearchParams(window.location.search).get(name) || null;

const modeTabs = ['Home', 'Insert', 'Layout', 'References', 'Review', 'View', 'AI Tools'];

/** The words the writer has written: no list of contents, no text marked as deleted. */
const wordsIn = (editor) => countWords(buildTextMap(editor.state.doc).text);
/** Each page break starts a new page. */
const breaksIn = (editor) => { let count = 0; editor.state.doc.descendants((node) => { if (node.type.name === 'horizontalRule') count += 1; }); return count; };

/** How the engine's issues are shown in the review panel. */
const ISSUE_TONE = { high: 'coral', medium: 'amber', low: 'plum' };
const ISSUE_ICON = { contradiction: AlertTriangle, redundancy: RotateCcw, structure: ListFilter, citation: Plus };

/** S8 — the one line the review panel shows about the online reference check. */
function referenceCheckLine({ state, summary }) {
  if (state === 'error') return 'Online reference check unavailable: something went wrong. The other checks are unaffected.';
  if (!summary) return 'Checking references online…';
  if (!summary.entries) return 'Online reference check: no reference list yet';
  if (state === 'offline') return 'Online reference check unavailable: you are offline';
  if (state === 'busy') return `Online reference check unavailable right now: CrossRef did not answer. ${summary.checked} of ${summary.checkable} checked; it tries again after your next edit.`;
  if (!summary.checkable) return 'Online reference check: no entry has a DOI or a title it can read';
  if (state === 'checking' || state === 'waiting') return `Checking references online… ${summary.checked} of ${summary.checkable}`;
  const parts = [`References checked online: ${summary.checked}`, `${summary.verified} ${summary.verified === 1 ? 'matches' : 'match'} the published record`];
  if (summary.entries > summary.checkable) parts.push(`${summary.entries - summary.checkable} could not be read`);
  if (summary.partial) parts.push('Semantic Scholar did not answer');
  return parts.join(' · ');
}

/* ==========================================================================
   Pieces
   ========================================================================== */

function ToolbarButton({ icon: Icon, label, onClick, active = false }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`editor-tool-button ${active ? 'is-active' : ''}`}
    >
      <Icon size={15} strokeWidth={active ? 2.4 : 1.8} />
    </button>
  );
}

/** A ribbon button with its name written out. */
function ChoiceButton({ icon: Icon, label, title = label, onClick, active = false, disabled = false }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`editor-ribbon-choice ${active ? 'is-active' : ''}`}
    >
      {Icon && <Icon size={14} />} {label}
    </button>
  );
}

/* ==========================================================================
   The page
   ========================================================================== */
function Editor() {
  // Global Shared Theme Context
  const { darkMode, toggleDarkMode } = useTheme();
  const { user } = useAuth();

  // --- shell state ---
  const [activeNav, setActiveNav] = useState('Editor');
  const [privacyMode, setPrivacyMode] = usePreference('privacyMode');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [_workspaceSearch, _setWorkspaceSearch] = useState('');
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState('');

  // --- editor state ---
  // Live document list from IndexedDB, newest first.
  const storedDocuments = useLiveQuery(listDocuments, []);
  // Everything the account knows about, even documents this device has not
  // pulled the text for yet — so a MyDocuments "another device" card can
  // still be opened here instead of silently swapping to a different document.
  const remoteDocuments = useLiveQuery(listRemote, []);
  // Reactive, not just a function call: when a refresh restores the vault key
  // a moment after mount (storage/vaultSession.js), this re-renders so the
  // load effect below re-checks it instead of leaving a stale "locked" banner.
  const vaultKey = useSyncExternalStore(subscribeVaultKey, peekVaultKey);
  const documents = (storedDocuments ?? []).map((doc) => ({
    id: doc.id,
    title: doc.title,
    type: doc.format ?? 'DOCX',
    kind: doc.type ?? 'Other', // Thesis / Report / Legal… — the engine's structure template
    pages: pagesFor(doc.wordCount),
    color: doc.tint ?? 'gold',
  }));
  const noDocuments = storedDocuments !== undefined && storedDocuments.length === 0;
  // A document another account shares with this one, or null: then it is one of the account's own.
  const [sharedId, setSharedId] = useState(() => idFromUrl('shared'));
  const [selectedId, setSelectedId] = useState(() => (sharedId ? null : idFromUrl('doc')));
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const [wordCount, setWordCount] = useState(0);
  const [pageBreaks, setPageBreaks] = useState(0);
  const [reviewTab, setReviewTab] = useState('Issues');
  const [isSaved, setIsSaved] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [activeTool, setActiveTool] = useState('Home');
  const [showFind, setShowFind] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [trackedChanges, setTrackedChanges] = useState(false);
  // ?review=1 opens the panel straight away (used by the development samples).
  const [showReviewPanel, setShowReviewPanel] = useState(
    () => new URLSearchParams(window.location.search).get('review') === '1',
  );
  const [focusMode, setFocusMode] = useState(false);
  const [pageLayout, setPageLayout] = useState('standard');
  const [showGuides, setShowGuides] = useState(false);
  const [documentSearch, _setDocumentSearch] = useState('');
  const [showFileMenu, setShowFileMenu] = useState(false);
  const [showRecent, setShowRecent] = useState(false);
  // Which File-menu dialog is open: 'rename' | 'saveAs' | 'move' | 'version' | 'details' | null.
  const [fileDialog, setFileDialog] = useState(null);
  // The References tab's dialog: { mode: 'insert' | 'manage' } or null.
  const [citationDialog, setCitationDialog] = useState(null);
  const insertCitationAtRef = useRef(null); // the cursor position to insert into, captured when the dialog opens
  // A dialog of the Insert or References tab: { kind, start } or null (see InsertDialog.jsx).
  const [insertDialog, setInsertDialog] = useState(null);
  const folderOptions = useLiveQuery(listFolderOptions, []) ?? [];
  const [heatmapEnabled, _setHeatmapEnabled] = useState(true);
  const [_documentPanelExpanded, _setDocumentPanelExpanded] = useState(true);
  const [findMatches, setFindMatches] = useState({ count: 0, current: 0 });
  const [replaceText, setReplaceText] = useState('');
  const [importing, setImporting] = useState(false);
  // Set when `selectedId` names a document the account knows about but this
  // device has not pulled yet: null | 'searching' | 'downloading' | 'locked' | 'none' | 'error'.
  // Also 'sealed' when the text is here but locked, and any other sentence is
  // shown as it is (a document another account locked, a damaged copy).
  const [remoteNotice, setRemoteNotice] = useState(null);
  // Set when this document is shared with another account (S9).
  const sharedRow = useLiveQuery(() => getShare(selectedId), [selectedId]);
  // Set when another device of this account saved a newer copy of it.
  const newerCopy = useLiveQuery(() => newerElsewhere(selectedId), [selectedId]);
  const [loadingChange, setLoadingChange] = useState(false);
  const [reloads, setReloads] = useState(0); // goes up to show the stored text again
  const [loads, setLoads] = useState(0); // goes up when a text (or an empty page) is put in the editor
  // A shared document's type and citation style: for the checks here, while it is open.
  const [sharedChoices, setSharedChoices] = useState({ type: 'Other', citationStyle: '' });

  const loadedIdRef = useRef(null); // the document currently shown in the editor
  const dirtyIdRef = useRef(null); // set when that document has changes not yet written
  const writingRef = useRef(0); // saves that have started and not finished
  const otherTabRef = useRef(false); // another tab stored this document's text since it was loaded here
  const typingTimerRef = useRef(null); // saves once the typing pauses
  const heldRef = useRef(null); // tells the sharing code this document is on screen
  const declinedRef = useRef(null); // the document whose "Unlock" question was answered with "Not now"
  const findQueryRef = useRef('');
  const findIndexRef = useRef(0); // which match is the current one
  const editorRef = useRef(null); // the Tiptap editor instance, for callbacks
  const onEditorUpdateRef = useRef(() => {});
  const issuesRef = useRef([]); // kept in sync with engine.issues below — see IssueHoverCard's doc comment for why
  const hover = useIssueHover(issuesRef);
  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const pictureInputRef = useRef(null);
  const reviewPanelRef = useRef(null);
  const fileActionsRef = useRef({}); // the latest File-menu actions, for keyboard shortcuts

  const currentDocument = documents.find((doc) => doc.id === selectedId) ?? null;

  /**
   * The open document's stored record, before the mapping above rewrites it.
   *
   * Worth the extra line, because that mapping overloads one word: on a card,
   * `type` means the file format (DOCX, TXT) while `kind` means Thesis or
   * Report — the opposite of what the record itself calls them. Anything that
   * has to be right about the document's type reads it from here, where the
   * name means only one thing.
   */
  const currentRecord = (storedDocuments ?? []).find((doc) => doc.id === selectedId) ?? null;
  const choices = sharedId ? sharedChoices : currentRecord;
  const documentKind = choices?.type ?? 'Other';
  const citationStyle = choices?.citationStyle ?? ''; // 'APA' | 'MLA' | 'IEEE' | '' (none chosen)
  const documentIsDone = currentRecord?.status === 'done';

  // One Tiptap editor for the page; documents are swapped into it with setContent.
  const editorOptions = useMemo(() => ({
    extensions: buildExtensions({ onHighlightHover: hover.handleHover, onPictureProblem: (message) => setToast(message) }),
    editable: false, // becomes editable once a document is loaded
    editorProps: {
      attributes: { class: 'editor-prose', 'aria-label': 'Document editor', spellcheck: 'true' },
    },
    onUpdate: ({ editor: instance }) => onEditorUpdateRef.current(instance),
  }), [hover.handleHover]);
  const editor = useEditor(editorOptions);
  useLayoutEffect(() => { editorRef.current = editor; }, [editor]);

  // The ODIE engine (Rust → WebAssembly, in a Web Worker): it re-reads the
  // document about a second after typing stops and reports what it finds.
  const engine = useEngine(editor, {
    enabled: heatmapEnabled,
    docId: sharedId ?? selectedId,
    loads,
    online: !sharedId,
    // Read from the record, not from the card. This line has been wrong twice
    // in two different ways — `currentDocument.kind`, then
    // `currentDocument.type` — because the card renames both fields and swaps
    // their meanings. Either mistake sends the engine a file format where a
    // document type belongs, `template_for("docx")` finds nothing, and every
    // structure check goes quiet with no error to show for it.
    kind: documentKind,
    style: citationStyle,
  });
  // The hover popover reads this ref rather than closing over `engine.issues`
  // directly — see IssueHoverCard's doc comment for why.
  useEffect(() => { issuesRef.current = engine.allIssues; }, [engine.allIssues]);

  /** Paints find-bar matches on the page, the current one stronger. Returns the current one. */
  const refreshFind = useCallback((query = findQueryRef.current) => {
    const instance = editorRef.current;
    if (!instance || instance.isDestroyed) return null;
    const ranges = query ? findRanges(instance.state.doc, query) : [];
    const current = Math.min(findIndexRef.current, Math.max(0, ranges.length - 1));
    findIndexRef.current = current;
    instance.commands.setHighlights('find', ranges.map((range, index) => (
      { ...range, className: `editor-find-match ${index === current ? 'is-current' : ''}` })));
    setFindMatches({ count: ranges.length, current });
    return ranges[current] ?? null;
  }, []);

  /** What the status bar counts. */
  const showCounts = useCallback(() => {
    setWordCount(wordsIn(editorRef.current));
    setPageBreaks(breaksIn(editorRef.current));
  }, []);
  const onSharedText = useCallback(() => {
    setLoads((count) => count + 1);
    showCounts();
    refreshFind();
  }, [showCounts, refreshFind]);
  const shared = useSharedDocument(editor, sharedId, { editing: true, onText: onSharedText, onSaved: showCounts });
  const sharedDoc = shared.doc;
  const sharedTitle = sharedDoc?.title ?? 'Shared document';
  const hasDocument = Boolean(sharedDoc || currentRecord);

  /** Opens the review panel on a tab, and brings it into view where it sits below the page (phones). */
  const openPanel = (tab) => {
    setReviewTab(tab);
    setShowReviewPanel(true);
    window.setTimeout(() => {
      const top = reviewPanelRef.current?.getBoundingClientRect().top ?? 0;
      if (top > window.innerHeight * 0.7 || top < 0) reviewPanelRef.current.scrollIntoView({ block: 'start' });
    }, 0);
  };

  // Comments, while this document is shared and can be read (S9).
  const commentKeyFor = useCallback((version) => ownerKeyFor(selectedId, version), [selectedId]);
  const isShared = sharedRow?.docId === selectedId;
  const comments = useComments(editor, shared.comments ?? (isShared && vaultKey && !remoteNotice
    ? { id: sharedRow.shareId, revision: sharedRow.commentRevision, keyVersion: sharedRow.keyVersion, keyFor: commentKeyFor }
    : null), () => openPanel('Comments'));

  // What the cursor is in, for the tabs after Home (HomeRibbon has its own).
  const at = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) return null;
      const block = e.state.selection.$from.parent.attrs;
      return {
        table: e.isActive('table'),
        picture: e.isActive('image') ? e.getAttributes('image').width : null,
        quote: e.isActive('blockquote'),
        link: e.isActive('link'),
        bookmark: Boolean(block.bookmark),
        roomy: block.spacing === 'wide',
        readable: block.lineHeight === '1.5',
        contents: hasContents(e.state.doc),
        changes: activeTool === 'Review' ? listChanges(e.state.doc).length : 0,
      };
    },
  }) ?? {};

  // A table or a picture brings its own tab, as long as the cursor is in it.
  const extraTabs = [at.table && 'Table', at.picture && 'Picture'].filter(Boolean);
  const shownTool = modeTabs.includes(activeTool) || extraTabs.includes(activeTool) ? activeTool : 'Insert';

  useEffect(() => { editor?.commands.setTrackChanges(trackedChanges, user?.name ?? ''); }, [editor, trackedChanges, user?.name]);

  const announce = useCallback((message) => setToast(message), []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  /**
   * Writes whatever was typed since the last save. Safe to call at any time.
   * Answers whether everything typed is now stored. If another tab locked the
   * text, the timer asks for the password once; after "Not now" only an
   * explicit save (`ask: true`) asks again.
   */
  const saveNow = useCallback(async (options) => {
    const id = dirtyIdRef.current;
    const instance = editorRef.current;
    if (!id || !instance || instance.isDestroyed || loadedIdRef.current !== id) return true;
    dirtyIdRef.current = null;
    const html = instance.getHTML();
    const words = wordsIn(instance);
    writingRef.current += 1;
    try {
      const ask = options?.ask === true || declinedRef.current !== id;
      if (otherTabRef.current) {
        // Both tabs changed it: the other tab's text goes to Version history first.
        await createVersion(id, { kind: 'auto', label: 'Before a change in another tab' });
        otherTabRef.current = false;
        setToast('This document was also changed in another tab. That text is in Version history.');
      }
      await updateDocument(id, { content: html, wordCount: words }, { ask });
      declinedRef.current = null;
      maybeAutoVersion(id).catch((error) => console.error(error)); // history checkpoint, at most every 10 min
      setLastSavedAt(Date.now());
      setWordCount(words);
      setPageBreaks(breaksIn(instance));
      if (!dirtyIdRef.current) setIsSaved(true);
      return true;
    } catch (error) {
      if (!dirtyIdRef.current) dirtyIdRef.current = id; // retry on the next tick
      if (error?.code === 'vault_locked') {
        declinedRef.current = id;
        setToast('Not saved: your documents are locked. Press Ctrl+S to unlock and save.');
        return false;
      }
      console.error(error);
      setToast('Auto-save failed. Your text is still on screen; check that the browser allows site storage.');
      return false;
    } finally {
      writingRef.current -= 1;
    }
  }, []);

  /** Saves, and waits for every save that was already on its way. Answers whether all of it is stored. */
  const saveAll = useCallback(async (options) => {
    const saved = await saveNow(options);
    while (writingRef.current) await new Promise((resolve) => { window.setTimeout(resolve, 30); });
    return saved && !dirtyIdRef.current;
  }, [saveNow]);

  /** Ctrl+S, File > Save, and before another document is opened. Answers whether all of it is stored. */
  const { finish: finishShared } = shared;
  const saveNowOrSay = useCallback(async () => {
    if (!sharedId) return saveNow({ ask: true });
    const saved = await finishShared();
    if (!saved) setToast('This document is not saved yet.');
    return saved;
  }, [sharedId, finishShared, saveNow]);

  // While a document is on screen, somebody else's change never replaces it by itself.
  useEffect(() => {
    if (!selectedId) return undefined;
    const held = holdOpen(selectedId);
    heldRef.current = held;
    return () => { saveAll().finally(held.release); };
  }, [selectedId, saveAll]);

  useEffect(() => { if (selectedId && vaultKey) checkShare(selectedId); }, [selectedId, vaultKey]);

  // The same document saved in another tab: with nothing unsaved here, this tab
  // shows the newer text once it is looked at. Otherwise the next save keeps
  // the other text as a version before it writes (saveNow).
  useEffect(() => {
    const reloadIfClean = () => {
      if (!otherTabRef.current || document.visibilityState !== 'visible') return;
      if (dirtyIdRef.current || writingRef.current > 0 || !loadedIdRef.current) return;
      loadedIdRef.current = null;
      setReloads((count) => count + 1);
    };
    const stop = onSavedInOtherTab((id) => {
      if (id !== loadedIdRef.current) return;
      otherTabRef.current = true;
      reloadIfClean();
    });
    document.addEventListener('visibilitychange', reloadIfClean);
    return () => { stop(); document.removeEventListener('visibilitychange', reloadIfClean); };
  }, []);

  // Every edit: mark the document dirty, save it once the typing pauses, and keep find matches current.
  useLayoutEffect(() => {
    onEditorUpdateRef.current = () => {
      if (!loadedIdRef.current && !sharedDoc) return;
      if (loadedIdRef.current) {
        dirtyIdRef.current = loadedIdRef.current;
        setIsSaved(false);
        window.clearTimeout(typingTimerRef.current);
        typingTimerRef.current = window.setTimeout(saveNow, SAVE_AFTER_TYPING_MS);
      }
      if (findQueryRef.current) window.requestAnimationFrame(() => refreshFind());
    };
  });

  // No document chosen yet: open the most recent one. An effect on purpose: a document that was
  // not found sets this to null first, so even the same one is then loaded again.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- see above
    if (!selectedId && !sharedId && storedDocuments?.length) setSelectedId(storedDocuments[0].id);
  }, [selectedId, sharedId, storedDocuments]);

  // Load the chosen document into the editor and keep its id in the URL.
  useEffect(() => {
    if (!selectedId || !editor) return undefined;
    // Already on screen. Loading it again, because the account's list arrived
    // or the vault was opened, would throw away whatever was typed since the
    // last save.
    if (loadedIdRef.current === selectedId) return undefined;
    // "Not now" was the answer: the notice has a button, so don't ask again.
    if (declinedRef.current === selectedId && !vaultKey) return undefined;
    let cancelled = false;

    /** Nothing to show and nothing to edit, with the reason where the page would be. */
    const showNotice = (notice) => {
      loadedIdRef.current = null;
      editor.setEditable(false, false);
      editor.commands.setContent('', { emitUpdate: false });
      setLoads((count) => count + 1);
      setRemoteNotice(notice);
    };

    const applyDoc = (doc) => {
      if (cancelled || editor.isDestroyed) return;
      setRemoteNotice(null);
      loadedIdRef.current = null; // loading is not an edit
      editor.commands.setContent(doc.content || '', { emitUpdate: false });
      setLoads((count) => count + 1);
      // A fresh undo history, so Ctrl+Z can't bring back the previous document.
      editor.view.updateState(EditorState.create({ doc: editor.state.doc, plugins: editor.state.plugins }));
      editor.setEditable(true, false);
      loadedIdRef.current = doc.id;
      dirtyIdRef.current = null;
      otherTabRef.current = false;
      setIsSaved(true);
      setLastSavedAt(doc.updatedAt);
      setWordCount(doc.wordCount ?? wordsIn(editor));
      setPageBreaks(breaksIn(editor));
      refreshFind();
      window.history.replaceState({}, '', `/editor?doc=${doc.id}`);
      // Not on a phone, where it would bring up the keyboard.
      const free = !document.activeElement || document.activeElement === document.body;
      if (free && window.matchMedia('(pointer: fine)').matches) editor.commands.focus('start', { scrollIntoView: false });
    };

    heldRef.current.ready.then(() => getDocument(selectedId)).then(async (doc) => {
      if (cancelled || editor.isDestroyed) return;
      if (doc) {
        applyDoc(doc);
        return;
      }

      // Not on this device. Still wait for the account's document list before
      // deciding this is a bad link — it may simply not have arrived yet.
      if (remoteDocuments === undefined) return;
      let remoteRow = remoteDocuments.find((row) => row.id === selectedId);
      if (!remoteRow) {
        // This browser's copy of that list can be empty or old.
        showNotice('searching');
        await remoteListAsked();
        if (cancelled || editor.isDestroyed) return;
        remoteRow = (await listRemote()).find((row) => row.id === selectedId);
        if (cancelled || editor.isDestroyed) return;
      }
      if (!remoteRow) {
        setRemoteNotice(null);
        setSelectedId(null); // deleted or a bad link: fall back to the latest document
        setToast('That document was not found. It may have been deleted.');
        return;
      }

      // The account knows this document; it just lives on another device so
      // far. Stop showing (and don't let edits land on) whatever was loaded
      // before, while this resolves.
      loadedIdRef.current = null;
      editor.setEditable(false, false);
      editor.commands.setContent('', { emitUpdate: false });
      setLoads((count) => count + 1);

      // With the vault unlocked that text can be fetched right now.
      if (vaultKey) {
        setRemoteNotice('downloading');
        try {
          await pullRemoteDocument(selectedId);
          const pulled = await getDocument(selectedId);
          if (cancelled || editor.isDestroyed) return;
          if (pulled) applyDoc(pulled);
        } catch {
          if (!cancelled) setRemoteNotice('error');
        }
        return;
      }

      const status = await vaultStatus().catch(() => 'locked');
      if (cancelled || editor.isDestroyed) return;
      setRemoteNotice(status === 'none' ? 'none' : 'locked');
    }).catch((error) => {
      if (cancelled || editor.isDestroyed) return;
      if (error?.code === 'vault_locked') {
        declinedRef.current = selectedId;
        showNotice('sealed');
        return;
      }
      console.error(error);
      showNotice(messageFor(error, 'This document could not be opened. Reload the page and try again.'));
    });
    return () => { cancelled = true; };
  }, [selectedId, editor, refreshFind, remoteDocuments, vaultKey, reloads]);

  // Locked (by hand elsewhere, or after the tab was left alone): the text goes
  // from the screen and from the undo history, until the password is given.
  // Words not stored yet hold the lock back, so nothing typed is lost.
  const { reanalyze } = engine;
  useEffect(() => keepOpenWhile(() => Boolean(dirtyIdRef.current) || writingRef.current > 0), []);
  useEffect(() => {
    if (!editor) return undefined;
    return onVaultLocked(() => {
      const id = loadedIdRef.current;
      if (!id || editor.isDestroyed) return;
      loadedIdRef.current = null;
      declinedRef.current = id; // the notice has the Unlock button: don't ask straight away
      editor.setEditable(false, false);
      editor.commands.setContent('', { emitUpdate: false });
      editor.view.updateState(EditorState.create({ doc: editor.state.doc, plugins: editor.state.plugins }));
      reanalyze(); // its findings and outline quote the text
      setRemoteNotice('sealed');
    });
  }, [editor, reanalyze]);

  // With no documents at all, the page stays read-only until one is created.
  useEffect(() => {
    if (editor && noDocuments && !sharedId) {
      loadedIdRef.current = null;
      editor.setEditable(false, false);
      editor.commands.setContent('', { emitUpdate: false });
    }
  }, [editor, noDocuments, sharedId]);

  // Auto-save every 5 seconds (FR-03-02-02), and when the tab is hidden or the page is left.
  useEffect(() => {
    const timer = window.setInterval(saveNow, AUTOSAVE_MS);
    const onHide = () => { if (window.document.visibilityState === 'hidden') saveNow(); };
    // A save that starts while the page is closing is usually cut off before
    // it reaches storage, so the browser asks first when something is unsaved.
    const onLeave = (event) => {
      if (!dirtyIdRef.current && !writingRef.current) return;
      saveNow();
      event.preventDefault();
      event.returnValue = ''; // older browsers only look at this
    };
    window.addEventListener('beforeunload', onLeave);
    window.addEventListener('pagehide', saveNow);
    window.document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(typingTimerRef.current);
      window.removeEventListener('beforeunload', onLeave);
      window.removeEventListener('pagehide', saveNow);
      window.document.removeEventListener('visibilitychange', onHide);
      saveNow();
    };
  }, [saveNow]);

  useEffect(() => {
    const handleShortcut = (event) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      // Ctrl+N is not here on purpose: browsers keep it for "new window".
      if (key === 's' && event.shiftKey) {
        event.preventDefault();
        fileActionsRef.current.saveAs?.();
      } else if (key === 's') {
        event.preventDefault();
        saveNowOrSay().then((saved) => { if (saved) setToast('Document saved'); });
      }
      if (key === 'o') {
        event.preventDefault();
        fileActionsRef.current.openFile?.();
      }
      if (key === 'p') {
        event.preventDefault();
        fileActionsRef.current.print?.();
      }
      if (key === 'f') {
        event.preventDefault();
        setShowFind(true);
        window.setTimeout(() => document.getElementById('editor-find-input')?.focus(), 0);
      }
      if (key === 'h') {
        event.preventDefault(); // Ctrl+H: find and replace
        setShowFind(true);
        window.setTimeout(() => document.getElementById('editor-replace-input')?.focus(), 0);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [saveNowOrSay]);

  useEffect(() => {
    if (!showFileMenu) return;
    const close = (event) => {
      if (event.type === 'keydown' && event.key !== 'Escape') return;
      setShowFileMenu(false);
    };
    window.addEventListener('keydown', close);
    window.addEventListener('pointerdown', close);
    return () => {
      window.removeEventListener('keydown', close);
      window.removeEventListener('pointerdown', close);
    };
  }, [showFileMenu]);

  const canEdit = () => Boolean(editor && !editor.isDestroyed && (loadedIdRef.current || sharedDoc?.role === 'EDIT'));

  /** Shows the change somebody made, or another device saved. The text it replaces is kept as a version. */
  const showSharedChange = async () => {
    if (!canEdit()) return;
    setLoadingChange(true);
    editor.setEditable(false, false); // nothing may be typed into text that is about to go
    try {
      if (!(await saveAll({ ask: true }))) return;
      if (isBehind(sharedRow)) await loadChange(selectedId);
      else await loadNewerCopy(selectedId);
      loadedIdRef.current = null;
      setReloads((count) => count + 1);
      announce('Their version is loaded. Yours is in Version history.');
    } catch (error) {
      announce(shareMessage(error, 'Their version could not be loaded. Nothing was changed.'));
    } finally {
      if (loadedIdRef.current && !editor.isDestroyed) editor.setEditable(true, false);
      setLoadingChange(false);
    }
  };

  /** Runs a toolbar command on the selection (command names kept from the old editor). */
  const runCommand = (command, value) => {
    if (!ready()) return;
    if (command === 'copy') {
      const { from, to } = editor.state.selection;
      const text = editor.state.doc.textBetween(from, to, '\n');
      if (text) navigator.clipboard?.writeText(text).catch(() => {});
      return;
    }
    const chain = editor.chain().focus();
    const listItem = editor.isActive('taskItem') ? 'taskItem' : 'listItem';
    switch (command) {
      case 'undo': chain.undo(); break;
      case 'redo': chain.redo(); break;
      case 'bold': chain.toggleBold(); break;
      case 'italic': chain.toggleItalic(); break;
      case 'underline': chain.toggleUnderline(); break;
      case 'strikeThrough': chain.toggleStrike(); break;
      case 'backColor': chain.toggleHighlight({ color: value }); break;
      case 'superscript': chain.toggleSuperscript(); break;
      case 'subscript': chain.toggleSubscript(); break;
      case 'removeFormat': chain.clearFormatting(); break;
      case 'foreColor': chain.setColor(value); break;
      case 'justifyLeft': chain.setTextAlign('left'); break;
      case 'justifyCenter': chain.setTextAlign('center'); break;
      case 'justifyRight': chain.setTextAlign('right'); break;
      case 'justifyFull': chain.setTextAlign('justify'); break;
      case 'insertUnorderedList': chain.toggleBulletList(); break;
      case 'insertOrderedList': chain.toggleOrderedList(); break;
      case 'insertTaskList': chain.toggleTaskList(); break;
      case 'indent': chain.sinkListItem(listItem); break;
      case 'outdent': chain.liftListItem(listItem); break;
      // What is selected stays: the new part goes after it.
      case 'pageBreak': {
        // At the start of a quote the break goes before it, not into it.
        const { $from, empty } = editor.state.selection;
        let quote = $from.depth;
        while (quote > 0 && $from.node(quote).type.name !== 'blockquote') quote -= 1;
        if (empty && quote > 0 && editor.state.doc.textBetween($from.start(quote), $from.pos) === '') chain.insertContentAt($from.before(quote), { type: 'horizontalRule' });
        else chain.setTextSelection(editor.state.selection.to).setHorizontalRule();
        break;
      }
      case 'insertTable': chain.setTextSelection(editor.state.selection.to).insertTable({ rows: 2, cols: 2, withHeaderRow: true }); break;
      case 'fontName': chain.setFontFamily(value); break;
      case 'fontSize': chain.setFontSize(FONT_SIZES[value] ?? value); break;
      case 'formatBlock':
        if (value === 'p') chain.setParagraph();
        else if (value === 'blockquote') chain.toggleBlockquote();
        else chain.toggleHeading({ level: Number(value.slice(1)) });
        break;
      default:
        return;
    }
    chain.run();
  };

  /** Is there a document to work on? Says why when there is none. */
  function ready() {
    if (canEdit()) return true;
    if (sharedId) announce(sharedDoc ? 'You can only read this document.' : 'This document is not open.');
    else announce(['locked', 'sealed'].includes(remoteNotice) ? 'This document is locked. Unlock it first.' : 'Open or create a document first.');
    return false;
  }

  const insertTable = () => {
    if (!ready()) return;
    runCommand('insertTable');
    setActiveTool('Table');
  };

  /** One step in the table the cursor is in: a Tiptap command, by name. */
  const changeTable = (command) => {
    if (ready()) editor.chain().focus()[command]().run();
  };

  const addPicture = async (files) => {
    const file = files?.[0];
    if (!file || !ready()) return;
    const id = loadedIdRef.current;
    try {
      const src = await readPicture(file);
      if (loadedIdRef.current !== id || !canEdit()) return; // another document was opened meanwhile
      if (insertPicture(editor, { src, alt: '' })) announce('Picture added');
    } catch (error) {
      announce(error.message);
    }
  };

  const changePicture = (attributes) => {
    const { from } = editor.state.selection;
    editor.chain().focus().updateAttributes('image', attributes).setNodeSelection(from).run();
  };

  /** More room between lines or paragraphs: for what is selected, or for the whole document. */
  const changeRhythm = (name, value) => {
    if (ready()) toggleRhythm(editor, name, value);
  };

  const refreshContents = () => {
    if (!ready()) return;
    const { headings, added } = updateContents(editor);
    if (!headings) announce('Add headings first (Home → Styles).');
    else announce(added ? `Contents added, with ${headings} ${headings === 1 ? 'heading' : 'headings'}` : 'Contents and cross-references updated');
  };

  /** Accepts or rejects every change, or only the one at the cursor (or in the selection). */
  const settle = (accept, all) => {
    if (!ready()) return;
    const done = accept ? 'accepted' : 'rejected';
    const count = all ? settleChanges(editor, accept) : settleChanges(editor, accept, changesAtSelection(editor.state));
    if (count) announce(`${count} ${count === 1 ? 'change' : 'changes'} ${done}`);
    else announce(all ? 'There are no tracked changes.' : 'Put the cursor in a tracked change first.');
  };

  const openInsertDialog = (kind) => {
    if (!ready()) return;
    const { doc, selection } = editor.state;
    const places = ['bookmark', 'reference'].includes(kind) ? listPlaces(doc) : [];
    const start = {
      link: () => ({ href: editor.getAttributes('link').href, needsText: selection.empty && !editor.isActive('link') }),
      bookmark: () => ({ name: bookmarkAtCursor(editor), places: places.filter((place) => place.kind === 'bookmark') }),
      reference: () => ({ places }),
      mention: () => ({}),
      picture: () => ({ alt: editor.getAttributes('image').alt }),
    }[kind]();
    setInsertDialog({ kind, start });
  };

  const submitInsertDialog = (values) => {
    const { kind } = insertDialog;
    setInsertDialog(null);
    if (!canEdit()) return;
    const after = editor.state.selection.to; // what is selected stays
    if (kind === 'link') {
      const chain = editor.chain().focus().extendMarkRange('link');
      if (!values.href) chain.unsetLink().run();
      else if (insertDialog.start.needsText) {
        insertWords(editor, after, values.text || values.href.replace(/^mailto:/, ''), [{ type: 'link', attrs: { href: values.href } }]);
      } else chain.setLink({ href: values.href }).run();
    } else if (kind === 'bookmark') {
      announce(setBookmark(editor, values.value) ? `Bookmark “${values.value}” set on this paragraph` : 'Put the cursor in a paragraph first.');
      editor.commands.focus();
    } else if (kind === 'reference') {
      announce(insertCrossReference(editor, values.place) ? 'Cross-reference added' : 'Put the cursor in a line of text first.');
    } else if (kind === 'mention') {
      insertWords(editor, after, `@${values.value.replace(/^@/, '')}`, [], { spaceAfter: true });
    } else if (kind === 'picture') {
      changePicture({ alt: values.value });
      announce('Description saved');
    }
  };

  const keepCitationStyle = async (style) => {
    if (sharedId) setSharedChoices((now) => ({ ...now, citationStyle: style }));
    else await setDocumentCitationStyle(currentRecord.id, style);
  };

  /** Opens the References dialog, remembering where the cursor was so a citation lands there. */
  const openCitationDialog = (mode) => {
    if (!ready()) return;
    insertCitationAtRef.current = editor.state.selection.to;
    setCitationDialog({ mode, region: findReferenceRegion(editor.state.doc) });
  };

  /**
   * Carries out one action from the References dialog: insert an in-text
   * citation, add a new source (and cite it), edit an entry's text, or remove
   * one. The dialog only collects values (see CitationDialog.jsx); this is
   * where they become real edits to the document.
   *
   * Each branch re-reads the document's current state right before it changes
   * it, rather than trusting the region captured when the dialog opened —
   * inserting the in-text citation first can shift where the reference list
   * now sits, and a stale position would land the new entry in the wrong
   * place.
   */
  const handleCitationAction = (action) => {
    if (!canEdit()) return;
    // The dialog's own choice wins: it is what the writer just picked (or
    // confirmed) on the standard-picker screen, which may not match the
    // document's saved style yet — see the sync below.
    const style = action.style ?? citationStyle;
    if (style && style !== citationStyle && hasDocument) {
      keepCitationStyle(style).catch((error) => console.error(error));
    }
    const at = insertCitationAtRef.current ?? editor.state.doc.content.size;
    const paragraphNode = (text) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] });
    const headingNode = (text) => ({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text }] });
    const insertCiteText = (text) => insertWords(editor, at, text);
    const appendEntry = (entryText) => {
      const region = findReferenceRegion(editor.state.doc);
      if (region) {
        editor.chain().focus().insertContentAt(region.sectionEnd, paragraphNode(entryText)).run();
      } else {
        editor.chain().focus().insertContentAt(editor.state.doc.content.size, [headingNode(listNameFor(style || 'APA')), paragraphNode(entryText)]).run();
      }
    };

    if (action.type === 'insertExisting') {
      const { entry, page } = action;
      insertCiteText(formatInText(style, { surname: entry.surname, year: entry.year, number: entry.number ?? 1, page }));
      announce('Citation inserted');
    } else if (action.type === 'addNew') {
      const { source, page } = action;
      const regionBefore = findReferenceRegion(editor.state.doc);
      const number = style === 'IEEE' ? nextIeeeNumber(regionBefore?.entries ?? []) : null;
      insertCiteText(formatInText(style, { surname: source.surname, surname2: source.surname2, year: source.year, number, page }));
      appendEntry(formatEntryText(style, source, number));
      announce('Source added and cited');
    } else if (action.type === 'editEntry') {
      // Its citations in the text follow the new name, year or number.
      editor.chain().focus().command(({ tr }) => {
        for (const cite of citationsOf(tr.doc, action.entry, style).reverse()) tr.insertText(citationAfterEdit(style, cite.match, action.text), cite.from, cite.to);
        tr.replaceWith(tr.mapping.map(action.entry.from), tr.mapping.map(action.entry.to), editor.schema.nodeFromJSON(paragraphNode(action.text)));
        return true;
      }).run();
      announce('Source updated');
    } else if (action.type === 'deleteEntry') {
      // Its citations in the text go with it, each with the space before it.
      editor.chain().focus().command(({ tr }) => {
        for (const cite of citationsOf(tr.doc, action.entry, style).reverse()) {
          tr.delete(tr.doc.textBetween(Math.max(0, cite.from - 1), cite.from) === ' ' ? cite.from - 1 : cite.from, cite.to);
        }
        tr.delete(tr.mapping.map(action.entry.from), tr.mapping.map(action.entry.to));
        return true;
      }).run();
      announce('Source removed');
    }
    setCitationDialog(null);
  };

  /** Brings the current find match into view. */
  const showMatch = () => {
    editor?.view.dom.querySelector('.editor-find-match.is-current')?.scrollIntoView({ block: 'center' });
  };

  const updateFind = (query) => {
    setFindQuery(query);
    findQueryRef.current = query;
    // Start at the cursor, not at the top of the document.
    const from = editor && !editor.isDestroyed ? editor.state.selection.from : 0;
    const next = query && editor ? findRanges(editor.state.doc, query).findIndex((range) => range.from >= from) : 0;
    findIndexRef.current = Math.max(0, next);
    if (refreshFind(query)) showMatch();
  };

  /** To the next match, or with -1 to the previous one. After the last comes the first. */
  const stepFind = (step) => {
    if (!findMatches.count) return;
    findIndexRef.current = (findMatches.current + step + findMatches.count) % findMatches.count;
    refreshFind();
    showMatch();
  };

  const openFind = () => {
    setShowFind(true);
    window.setTimeout(() => document.getElementById('editor-find-input')?.focus(), 0);
  };

  const openReplace = () => {
    setShowFind(true);
    window.setTimeout(() => document.getElementById('editor-replace-input')?.focus(), 0);
  };

  const closeFind = () => {
    const match = findQuery ? refreshFind() : null;
    if (canEdit()) {
      const chain = editor.chain().focus(); // carry on writing where the cursor was
      if (match) chain.setTextSelection(match); // or where the search ended
      chain.run();
    }
    updateFind('');
    setReplaceText('');
    setShowFind(false);
  };

  const handleReplace = () => {
    if (!canEdit() || !findQuery) return;
    const match = refreshFind();
    if (!match) return;
    replaceMatch(editor, match, replaceText);
    // The next one now has this one's number, unless the new text holds the search words too.
    const at = findRanges(editor.state.doc, findQuery).findIndex((range) => range.from >= match.from + replaceText.length);
    findIndexRef.current = Math.max(0, at);
    refreshFind();
    showMatch();
  };

  const handleReplaceAll = () => {
    if (!canEdit() || !findQuery) return;
    const count = replaceAll(editor, findQuery, replaceText);
    refreshFind();
    announce(count ? `Replaced ${count} ${count === 1 ? 'match' : 'matches'}` : 'No matches to replace');
  };

  const currentTitle = () => sharedDoc?.title ?? currentDocument?.title ?? 'Untitled document';

  const handleExport = async (format) => {
    if (!canEdit()) {
      announce('Open a document to export it.');
      return;
    }
    try {
      if (format === 'docx') await exportDocx(currentTitle(), editor.getJSON());
      else if (format === 'txt') exportTxt(currentTitle(), editor.getJSON());
      else printDocument(currentTitle(), editor.getHTML());
      logEvent('export', { docId: loadedIdRef.current, detail: format });
      if (format === 'pdf') announce('Choose "Save as PDF" in the print window');
      else if (format !== 'print') announce(`Saved "${currentTitle()}.${format}" to your Downloads`);
    } catch (error) {
      console.error(error);
      announce('The export did not work. Try again, or export as .txt.');
    }
  };

  /** Imports a .docx / .txt / .md file as a new document and opens it. */
  const handleOpenFile = async (files) => {
    const file = files?.[0];
    if (!file || importing) return;
    setImporting(true);
    announce(`Reading ${file.name}…`);
    try {
      const imported = await importFile(file);
      const doc = await saveNewDocument({ title: imported.title, source: 'imported' });
      await updateDocument(doc.id, { content: imported.html, wordCount: imported.wordCount, format: imported.format });
      await changeDocument(doc.id);
      announce(`${file.name} imported as a new document`);
    } catch (error) {
      announce(error.message || 'That file could not be imported.');
    } finally {
      setImporting(false);
    }
  };

  /**
   * Copies the open document into a new one and switches to it.
   * Save as and Make a copy are this same thing with different defaults.
   */
  const copyInto = async ({ title, type, folderId, doneMessage }) => {
    if (!canEdit()) return;
    try {
      await saveNow();
      const source = await getDocument(loadedIdRef.current);
      if (!source) return;
      const copy = await saveNewDocument({
        title,
        type: type ?? source.type,
        folderId: folderId ?? source.folderId,
        source: source.source ?? 'created', // a copy of an imported file is still an imported file
      });
      await updateDocument(copy.id, { content: source.content, wordCount: source.wordCount, format: source.format });
      await changeDocument(copy.id);
      announce(doneMessage);
    } catch (error) {
      console.error(error);
      announce(messageFor(error, 'The copy could not be saved.'));
    }
  };

  const makeCopy = () => copyInto({ title: `${currentTitle()} (copy)`, doneMessage: 'Copy created and opened' });

  /**
   * Imports every .docx / .txt / .md file in a chosen folder into a new
   * folder of the same name. Sub-folders are flattened into it. The plan's
   * document limit stops the import part-way, and the message says so.
   */
  const handleOpenFolder = async (fileList) => {
    if (importing) return;
    const all = Array.from(fileList ?? []);
    if (!all.length) return;
    const folderName = all[0].webkitRelativePath?.split('/')[0] || 'Imported files';
    const supported = all.filter((file) => IMPORT_EXTENSIONS.test(file.name));
    if (!supported.length) {
      announce(`“${folderName}” has no .docx, .txt or .md files to import.`);
      return;
    }

    setImporting(true);
    announce(`Importing ${supported.length} ${supported.length === 1 ? 'file' : 'files'} from “${folderName}”…`);
    let imported = 0;
    let failed = 0;
    let stoppedByPlan = '';
    let firstId = null;
    try {
      await saveNow();
      const folder = await createFolder({ name: folderName });
      for (const file of supported) {
        try {
          const data = await importFile(file);
          const doc = await saveNewDocument({ title: data.title, source: 'imported', folderId: folder.id });
          await updateDocument(doc.id, { content: data.html, wordCount: data.wordCount, format: data.format });
          firstId ??= doc.id;
          imported += 1;
        } catch (error) {
          if (error?.code === 'plan_limit' || error?.code === 'vault_locked') {
            stoppedByPlan = error.message;
            break;
          }
          failed += 1;
        }
      }
      if (!imported) {
        await deleteFolder(folder.id); // nothing came in, so no empty folder is left behind
        announce(stoppedByPlan || 'None of those files could be imported.');
        return;
      }
      await changeDocument(firstId);
      const notes = [
        `Imported ${imported} of ${supported.length} into “${folderName}”.`,
        failed ? `${failed} could not be read.` : '',
        stoppedByPlan,
      ].filter(Boolean);
      announce(notes.join(' '));
    } catch (error) {
      console.error(error);
      announce('That folder could not be imported.');
    } finally {
      setImporting(false);
    }
  };

  /** Opens one of the File-menu dialogs, after writing any unsaved typing so it shows current data. */
  const openFileDialog = async (kind) => {
    if (sharedId) {
      announce('Not available for a shared document.');
      return;
    }
    if (!canEdit()) {
      announce('Open a document first.');
      return;
    }
    await saveNow();
    setFileDialog(kind);
  };

  const submitFileDialog = async ({ name, type, folderId, label }) => {
    const kind = fileDialog;
    const record = currentRecord;
    setFileDialog(null);
    if (!record) return;
    try {
      if (kind === 'rename') {
        await renameDocument(record.id, name);
        announce(`Renamed to “${name}”`);
      } else if (kind === 'move') {
        if (folderId !== record.folderId) await updateDocument(record.id, { folderId });
        announce(`Moved to “${folderOptions.find((folder) => folder.id === folderId)?.name ?? 'Root level'}”`);
      } else if (kind === 'version') {
        const version = await createVersion(record.id, { kind: 'manual', label });
        announce(`Version v${version.number} saved`);
      } else if (kind === 'saveAs') {
        await copyInto({ title: name, type, folderId, doneMessage: `Saved as “${name}”` });
      }
    } catch (error) {
      console.error(error);
      announce('That could not be saved.');
    }
  };

  /** Deletes the open document and its versions, then leaves the editor. */
  const deleteCurrent = async () => {
    if (!currentRecord) {
      announce('Open a document first.');
      return;
    }
    if (!await askToDelete(currentRecord)) return;
    try {
      dirtyIdRef.current = null; // the autosave must not write it back
      await deleteDocument(currentRecord.id);
      navigate('/documents');
    } catch (error) {
      console.error(error);
      announce('That document could not be deleted.');
    }
  };

  useEffect(() => {
    fileActionsRef.current = {
      openFile: () => fileInputRef.current?.click(),
      saveAs: () => openFileDialog('saveAs'),
      print: () => handleExport('print'),
    };
  });

  /** Applies one of the engine's one-click fixes. */
  const applyRepair = (issue, repair) => {
    if (!canEdit()) {
      announce('Open a document first.');
      return;
    }
    if (engine.applyRepair(issue, repair)) announce(`Fixed: ${repair.label}`);
    else announce('The text moved. Checking the document again…');
  };

  /** Adds the heading the engine suggests for a missing section. */
  const addHeading = (issue) => {
    if (!canEdit()) {
      announce('Open a document first.');
      return;
    }
    if (engine.addHeading(issue)) announce(`“${issue.suggestion.title}” heading added at the end`);
  };

  /** Adds every heading at once, for a document that has none yet. */
  const addOutline = (issue) => {
    if (!canEdit()) {
      announce('Open a document first.');
      return;
    }
    const count = issue.outline?.length ?? 0;
    if (engine.addOutline(issue)) {
      announce(`${count} headings added`);
    }
  };

  const ignoreIssue = (issue) => {
    engine.ignoreIssue(issue);
    announce('Issue ignored');
  };

  /**
   * Changes the open document's type, and says what that changed.
   *
   * Nothing else is needed to re-run the checks: the type is read from the
   * live query, so writing it re-renders this page with a new `kind`, and
   * useEngine analyses again whenever `kind` changes.
   */
  const changeKind = async (next) => {
    if (!hasDocument || next === documentKind) return;
    try {
      if (sharedId) setSharedChoices((now) => ({ ...now, type: next }));
      else await setDocumentType(currentRecord.id, next);
      announce(next === 'Other'
        ? 'Type set to Other. Sections are no longer checked; wording and repetition still are.'
        : `Type set to ${next}. The structure checks now use the ${next.toLowerCase()} template.`);
    } catch (error) {
      console.error(error);
      announce('That could not be saved.');
    }
  };

  /**
   * Chooses the citation style this document's references are checked against.
   * Like the type, it is read from the live query, so writing it re-renders
   * this page with a new `citationStyle` and useEngine analyses again.
   */
  const changeCitationStyle = async (next) => {
    if (!hasDocument || next === citationStyle) return;
    try {
      await keepCitationStyle(next);
      announce(next
        ? `Citation style set to ${next}. Your reference list is now checked against it.`
        : 'Citation style cleared. Only style-free reference checks remain.');
    } catch (error) {
      console.error(error);
      announce('That could not be saved.');
    }
  };

  /**
   * Marks the open document finished, or puts it back to work.
   *
   * There was no way to do this anywhere in the app, which is why the
   * dashboard's finished count could only ever be zero.
   */
  const toggleDone = async () => {
    if (!currentRecord) return;
    const next = documentIsDone ? 'draft' : 'done';
    try {
      await setDocumentStatus(currentRecord.id, next);
      announce(next === 'done'
        ? `“${currentRecord.title}” marked as done. You can keep editing it — this only changes how it is counted.`
        : `“${currentRecord.title}” is back in progress.`);
    } catch (error) {
      console.error(error);
      announce('That could not be saved.');
    }
  };

  const changeDocument = async (id) => {
    if (id === selectedId) return;
    if (!(await saveNowOrSay())) return; // finish the current document before switching
    setSharedId(null);
    setSelectedId(id);
  };

  const createDocument = async (title) => {
    const clean = title.trim();
    if (!clean) return;
    try {
      const doc = await saveNewDocument({ title: clean });
      setModal(null);
      await changeDocument(doc.id);
      announce('New document created');
    } catch (error) {
      console.error(error);
      announce(messageFor(error, 'The document could not be saved. Check that your browser allows site storage, then try again.'));
    }
  };

  const saveAndAnnounce = (message) => {
    saveNowOrSay().then((saved) => { if (saved) announce(message); });
  };

  const closeEditor = () => navigate(sharedId ? '/documents?view=shared' : '/documents');

  const selectNav = (label) => {
    if (label === 'Version history' && selectedId) {
      navigate(`/version?doc=${selectedId}`); // open the history of the document being edited
      return;
    }
    const route = workspaceRoutes[label];
    if (route && label !== 'Editor') {
      navigate(route);
      return;
    }
    if (label === 'Dashboard') return navigate('/dashboard');
    if (label === 'Subscription' || label === 'Pricing') return navigate('/pricing');
    if (label === 'Version history') return navigate('/version');
    if (label === 'Features') return navigate('/features');
    if (label === 'Settings') return navigate('/settings');
    if (label === 'Help and Guide') return navigate('/help');
    if (label === 'Storage') return navigate('/storage');
    if (label === 'Share Document') return navigate('/share');

    setActiveNav(label);
    if (label !== 'Editor') announce(`${label} view selected`);
    setMobileSidebar(false);
  };

  const changeZoom = (delta) => setZoom((value) => Math.min(200, Math.max(50, value + delta)));

  const issueCount = engine.counts.total;
  const savedAt = sharedId ? shared.savedAt : lastSavedAt;

  // While there is no list of comments: why.
  const commentsAt = sharedId ? shared.remedy === 'unlock' && 'locked' : isShared ? 'locked' : 'share';
  const startComment = () => {
    if (comments.ready) comments.startDraft();
    openPanel('Comments');
  };

  /**
   * Tells the record what the engine just found.
   *
   * My documents shows "Issues found" across the library, and the number came
   * from `doc.issueCount` — a field nothing ever wrote. The editor has known
   * this number all along; it simply never said so.
   *
   * Three guards, and each one earns its place. It waits for a finished
   * analysis (`stats` present, not `analyzing`), because a document that has
   * just been opened would otherwise be recorded as having no problems before
   * it has been read. It waits for a ready engine, so a browser that cannot
   * run the checks does not write nought over a real count from last time.
   * And it only writes when the number has actually changed, because analysis
   * runs about a second after every pause in typing.
   */
  useEffect(() => {
    if (!currentRecord || engine.status !== 'ready') return;
    if (engine.analyzing || !engine.stats) return;
    if (currentRecord.issueCount === issueCount) return;
    setDocumentIssues(currentRecord.id, issueCount, engine.counts).catch((error) => {
      console.error('The issue count could not be saved', error);
    });
  }, [currentRecord, issueCount, engine.status, engine.analyzing, engine.stats, engine.counts]);

  const engineLabel = engine.status === 'ready'
    ? (engine.engineName === 'wasm' ? 'Engine ready' : 'Engine ready (JavaScript)')
    : engine.status === 'starting' ? 'Engine starting…' : 'Engine off';
  const _visibleDocuments = documents
    .filter((doc) => doc.title.toLowerCase().includes(documentSearch.toLowerCase()))
    .slice(0, 5);

  return (
    <div className={`dash-shell ${darkMode ? 'dash-dark' : ''}`}>
      <MobileTopbar
        onMenu={() => setMobileSidebar(true)}
        onThemeToggle={toggleDarkMode}
        darkMode={darkMode}
      />

      <Sidebar
        activeNav={activeNav}
        onNavigate={selectNav}
        privacyMode={privacyMode}
        onPrivacyToggle={() => {
          setPrivacyMode(!privacyMode);
          announce(`Privacy mode ${privacyMode ? 'paused' : 'enabled'}`);
        }}
        darkMode={darkMode}
        onThemeToggle={toggleDarkMode}
        onLogout={() => setModal('logout')}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
      />

      <MobileDrawer
        open={mobileSidebar}
        onClose={() => setMobileSidebar(false)}
        activeNav={activeNav}
        onNavigate={selectNav}
        onPrivacyToggle={() => setPrivacyMode(!privacyMode)}
        onLogout={() => setModal('logout')}
      />

      <main className={`dash-main ${sidebarCollapsed ? 'is-wide' : ''}`}>
        <div className="editor-page">
          <div className={`editor-workspace ${focusMode ? 'is-focus-mode' : ''} ${showReviewPanel ? '' : 'review-hidden'}`}>

            <h1 className="dash-sr">Editor</h1>

            {/* Topbar: document title and save status, a few quick actions */}
            <div className="editor-topbar">
              <div className="editor-topbar-identity">
                <button type="button" onClick={closeEditor} className="editor-back-button" aria-label="Back to documents" title={sharedId ? 'Back to Shared with me' : 'Back to My documents'}>
                  <ArrowUpRight size={16} className="editor-back-icon" />
                </button>
                <span className="editor-file-icon"><FileText size={17} /></span>
                <div className="editor-topbar-titles">
                  <label className="editor-document-select">
                    <span className="dash-sr">Choose document</span>
                    <select value={currentDocument?.id ?? ''} disabled={noDocuments} onChange={(event) => changeDocument(event.target.value)}>
                      <ListName>{sharedId ? sharedTitle : currentDocument?.title}</ListName>
                      {sharedId && <option value="">{sharedTitle}</option>}
                      {documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.title}</option>)}
                    </select>
                    <ChevronDown size={13} />
                  </label>
                  {sharedId ? (sharedDoc && (
                    <p className={`editor-save-line ${shared.saved ? 'is-saved' : 'is-saving'}`} title={sharedDoc.owner.email}>
                      <span aria-hidden="true" />
                      {shared.saved ? `${shared.saveLabel} · ${clockTime(shared.savedAt)}` : shared.saveLabel} · Shared by {sharedDoc.owner.name}
                    </p>
                  )) : (
                    <p className={`editor-save-line ${isSaved ? 'is-saved' : 'is-saving'}`}>
                      <span aria-hidden="true" />
                      {isSaved
                        ? (lastSavedAt ? `Saved on this device · ${clockTime(lastSavedAt)}` : 'Saved on this device')
                        : 'Saving…'}
                    </p>
                  )}
                </div>
              </div>

              <div className="editor-topbar-actions">
                <button type="button" className="editor-top-icon-action" onMouseDown={(event) => event.preventDefault()} onClick={() => runCommand('undo')} aria-label="Undo" title="Undo (Ctrl+Z)"><Undo2 size={15} /></button>
                <button type="button" className="editor-top-icon-action" onMouseDown={(event) => event.preventDefault()} onClick={() => runCommand('redo')} aria-label="Redo" title="Redo (Ctrl+Y)"><Redo2 size={15} /></button>
                {!sharedId && <button type="button" className="editor-top-icon-action" onClick={() => navigate(selectedId ? `/version?doc=${selectedId}` : '/version')} aria-label="Version history" title="Version history"><History size={15} /></button>}
                <span className="editor-topbar-divider" />
                {/* The one control the whole app was missing. Until this
                    existed, `status` was written once as 'draft' and never
                    again, so the dashboard's finished ring could only read 0%
                    and its "Done" filter matched nothing, for ever. */}
                {!sharedId && (
                  <button
                    type="button"
                    className={`editor-top-action editor-done-action ${documentIsDone ? 'is-done' : ''}`}
                    onClick={toggleDone}
                    disabled={!currentRecord}
                    aria-pressed={documentIsDone}
                    title={documentIsDone
                      ? 'Put this document back in progress'
                      : 'Mark this document as done — it stays editable'}
                  >
                    <CheckCircle2 size={15} />
                    <span className="editor-hide-sm">{documentIsDone ? 'Done' : 'Mark done'}</span>
                  </button>
                )}
                <button type="button" className="editor-top-action" onClick={() => handleExport('docx')} title="Download as a Word file"><Printer size={15} /><span className="editor-hide-sm">Export</span></button>
                {!sharedId && <button type="button" className="editor-top-action editor-share-action" onClick={() => navigate(selectedId ? `/share?doc=${encodeURIComponent(selectedId)}` : '/share')}><Share2 size={14} /><span className="editor-hide-sm">Share</span></button>}
              </div>
            </div>

            {/* Ribbon tabs and the File menu */}
            <div className="editor-navigation">
              <div className="editor-mode-tabs">
                <div className="editor-file-menu-wrap" onPointerDown={(event) => event.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => { setShowFileMenu((value) => !value); setShowRecent(false); }}
                    className={`editor-mode-tab editor-file-tab ${showFileMenu ? 'is-active' : ''}`}
                    aria-expanded={showFileMenu}
                    aria-haspopup="menu"
                  >
                    File <ChevronDown size={12} />
                  </button>
                  {showFileMenu && (
                    <div className="editor-file-menu" role="menu">
                      <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); setModal('document'); }}><FilePlus2 size={14} /><span>New document</span></button>
                      <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); fileInputRef.current?.click(); }}><FileText size={14} /><span>Open file…</span><kbd>Ctrl O</kbd></button>
                      <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); folderInputRef.current?.click(); }}><FolderOpen size={14} /><span>Open folder…</span></button>
                      <button type="button" role="menuitem" aria-expanded={showRecent} onClick={() => setShowRecent((value) => !value)}><Files size={14} /><span>Open recent</span><ChevronRight size={12} className={showRecent ? 'is-open' : ''} /></button>
                      {showRecent && (
                        <div className="editor-file-menu-sub">
                          {documents.filter((doc) => doc.id !== selectedId).slice(0, 6).map((doc) => (
                            <button key={doc.id} type="button" role="menuitem" onClick={() => { setShowFileMenu(false); changeDocument(doc.id); }}>
                              <span>{doc.title}</span>
                            </button>
                          ))}
                          {documents.filter((doc) => doc.id !== selectedId).length === 0 && (
                            <p className="editor-file-menu-note">No other documents yet.</p>
                          )}
                          <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); navigate('/documents'); }}><span>All documents…</span></button>
                        </div>
                      )}
                      <div className="editor-file-menu-divider" />
                      <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); saveAndAnnounce('Document saved'); }}><Save size={14} /><span>Save</span><kbd>Ctrl S</kbd></button>
                      {!sharedId && (
                        <>
                          <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); openFileDialog('saveAs'); }}><Copy size={14} /><span>Save as…</span><kbd>Ctrl Shift S</kbd></button>
                          <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); openFileDialog('version'); }}><Bookmark size={14} /><span>Save version…</span></button>
                          <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); makeCopy(); }}><FilePlus2 size={14} /><span>Make a copy</span></button>
                          <div className="editor-file-menu-divider" />
                          <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); openFileDialog('rename'); }}><Pencil size={14} /><span>Rename…</span></button>
                          <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); openFileDialog('move'); }}><FolderInput size={14} /><span>Move to folder…</span></button>
                          <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); openFileDialog('details'); }}><Info size={14} /><span>Document details</span></button>
                        </>
                      )}
                      <div className="editor-file-menu-divider" />
                      {/* Opens on hover or keyboard focus (see .editor-file-menu-group in editor.css). */}
                      <div className="editor-file-menu-group">
                        <button type="button" role="menuitem" aria-haspopup="menu"><Download size={14} /><span>Export</span><ChevronRight size={12} /></button>
                        <div className="editor-file-menu editor-file-menu-flyout" role="menu" aria-label="Export as">
                          <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); handleExport('pdf'); }}><Printer size={14} /><span>PDF</span></button>
                          <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); handleExport('docx'); }}><FileText size={14} /><span>Word (.docx)</span></button>
                          <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); handleExport('txt'); }}><FileText size={14} /><span>Plain text (.txt)</span></button>
                        </div>
                      </div>
                      <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); handleExport('print'); }}><Printer size={14} /><span>Print</span><kbd>Ctrl P</kbd></button>
                      <div className="editor-file-menu-divider" />
                      {sharedId
                        ? sharedDoc?.personId && <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); shared.leave(); }} className="editor-file-menu-danger"><LogOut size={14} /><span>Remove from my list</span></button>
                        : <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); deleteCurrent(); }} className="editor-file-menu-danger"><Trash2 size={14} /><span>Delete document</span></button>}
                      <button type="button" role="menuitem" onClick={() => { setShowFileMenu(false); closeEditor(); }}><X size={14} /><span>Close editor</span></button>
                    </div>
                  )}
                </div>
                {[...modeTabs, ...extraTabs].map((item) => (
                  <button
                    key={item}
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setActiveTool(item)}
                    className={`editor-mode-tab ${shownTool === item ? 'is-active' : ''} ${extraTabs.includes(item) ? 'is-extra' : ''}`}
                  >
                    {item === 'AI Tools' ? <Sparkles size={13} /> : item === 'Review' ? <CheckCircle2 size={13} /> : null}{item}
                  </button>
                ))}
              </div>
              <div className="editor-utility-tabs">
                <button
                  type="button"
                  className={`editor-review-switch ${showReviewPanel ? 'is-on' : ''}`}
                  onClick={() => { if (showReviewPanel) setShowReviewPanel(false); else openPanel(reviewTab); }}
                  aria-pressed={showReviewPanel}
                  title={showReviewPanel ? 'Hide the review panel' : 'Show contradictions, gaps and other checks'}
                >
                  {showReviewPanel ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
                  Review panel
                </button>
              </div>
            </div>

            <input ref={fileInputRef} type="file" hidden accept={IMPORT_ACCEPT} onChange={(event) => { handleOpenFile(event.target.files); event.target.value = ''; }} />
            <input ref={pictureInputRef} type="file" hidden accept={PICTURE_ACCEPT} onChange={(event) => { const picked = Array.from(event.target.files); event.target.value = ''; addPicture(picked); }} />
            <input ref={folderInputRef} type="file" hidden multiple webkitdirectory="" directory="" onChange={(event) => { const picked = Array.from(event.target.files); event.target.value = ''; handleOpenFolder(picked); }} />

            {/* The ribbon itself */}
            <div className="editor-toolkit" aria-label={`${shownTool} ribbon`}>
              {shownTool === 'Home' && (
                <HomeRibbon editor={editor} canEdit={canEdit} ready={ready} announce={announce} onFind={openFind} onReplace={openReplace} />
              )}

              {shownTool === 'Insert' && (
                <>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Pages</span>
                    <div className="editor-tool-group">
                      <ToolbarButton icon={FilePlus2} label="Insert page break" onClick={() => runCommand('pageBreak')} />
                      <ToolbarButton icon={Quote} label="Turn this paragraph into a quote" onClick={() => runCommand('formatBlock', 'blockquote')} active={at.quote} />
                    </div>
                  </div>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Media</span>
                    <div className="editor-tool-group">
                      <ToolbarButton icon={ImagePlus} label="Add a picture" onClick={() => { if (ready()) pictureInputRef.current?.click(); }} />
                      <ToolbarButton icon={Link2} label="Insert or edit link" onClick={() => openInsertDialog('link')} active={at.link} />
                      <ToolbarButton icon={Table2} label="Insert 2 by 2 table" onClick={insertTable} />
                    </div>
                  </div>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Annotations</span>
                    <div className="editor-tool-group">
                      <ToolbarButton icon={Bookmark} label="Bookmark" onClick={() => openInsertDialog('bookmark')} active={at.bookmark} />
                      <ToolbarButton icon={AtSign} label="Mention a person" onClick={() => openInsertDialog('mention')} />
                    </div>
                  </div>
                </>
              )}

              {shownTool === 'Table' && (
                <>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Rows</span>
                    <div className="editor-tool-group">
                      <ChoiceButton icon={TableRowsSplit} label="Add row" title="Add a row below this one" onClick={() => changeTable('addRowAfter')} />
                      <ChoiceButton label="Delete row" onClick={() => changeTable('deleteRow')} />
                      <ChoiceButton icon={PanelTop} label="Header row" title="Make the first row a header row, or a normal one" onClick={() => changeTable('toggleHeaderRow')} />
                    </div>
                  </div>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Columns</span>
                    <div className="editor-tool-group">
                      <ChoiceButton icon={TableColumnsSplit} label="Add column" title="Add a column to the right of this one" onClick={() => changeTable('addColumnAfter')} />
                      <ChoiceButton label="Delete column" onClick={() => changeTable('deleteColumn')} />
                    </div>
                  </div>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Table</span>
                    <div className="editor-tool-group">
                      <ChoiceButton icon={Trash2} label="Delete table" onClick={() => changeTable('deleteTable')} />
                    </div>
                  </div>
                </>
              )}

              {shownTool === 'Picture' && (
                <>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Width</span>
                    <div className="editor-tool-group">
                      {PICTURE_WIDTHS.map((width) => (
                        <ChoiceButton key={width} label={`${width}%`} title={`${width}% of the page`} active={at.picture === width} onClick={() => changePicture({ width })} />
                      ))}
                    </div>
                  </div>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Picture</span>
                    <div className="editor-tool-group">
                      <ChoiceButton icon={Pencil} label="Describe" title="What the picture shows, for people who cannot see it" onClick={() => openInsertDialog('picture')} />
                      <ChoiceButton icon={Trash2} label="Remove" onClick={() => editor.chain().focus().deleteSelection().run()} />
                    </div>
                  </div>
                </>
              )}

              {shownTool === 'Layout' && (
                <>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Page setup</span>
                    <div className="editor-tool-group">
                      <button type="button" className={`editor-ribbon-choice ${pageLayout === 'standard' ? 'is-active' : ''}`} onClick={() => setPageLayout('standard')}><LayoutPanelTop size={14} /> Standard</button>
                      <button type="button" className={`editor-ribbon-choice ${pageLayout === 'wide' ? 'is-active' : ''}`} onClick={() => setPageLayout('wide')}><Maximize2 size={14} /> Wide</button>
                    </div>
                  </div>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Document rhythm</span>
                    <div className="editor-tool-group">
                      <ToolbarButton icon={Type} label="More space between paragraphs" onClick={() => changeRhythm('spacing', 'wide')} active={at.roomy} />
                      <ToolbarButton icon={AlignJustify} label="Readable line spacing (1.5)" onClick={() => changeRhythm('lineHeight', '1.5')} active={at.readable} />
                      <ToolbarButton icon={ListFilter} label="Show layout guides" onClick={() => setShowGuides((value) => !value)} active={showGuides} />
                    </div>
                  </div>
                </>
              )}

              {shownTool === 'References' && (
                <>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Citations</span>
                    <div className="editor-tool-group">
                      <ToolbarButton icon={Bookmark} label="Insert citation" onClick={() => openCitationDialog('insert')} />
                      <ToolbarButton icon={AtSign} label="Manage sources" onClick={() => openCitationDialog('manage')} />
                      <ToolbarButton
                        icon={BookOpen}
                        label="Bibliography"
                        onClick={() => {
                          if (!ready()) return;
                          if (findReferenceRegion(editor.state.doc)) { openCitationDialog('manage'); return; }
                          editor.chain().focus().insertContentAt(editor.state.doc.content.size, [
                            { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: listNameFor(citationStyle || 'APA') }] },
                            { type: 'paragraph', content: [] },
                          ]).run();
                          announce(`"${listNameFor(citationStyle || 'APA')}" heading added`);
                        }}
                      />
                    </div>
                  </div>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Navigation</span>
                    <div className="editor-tool-group">
                      <ToolbarButton icon={ListOrdered} label={at.contents ? 'Update the table of contents' : 'Table of contents'} onClick={refreshContents} />
                      <ToolbarButton icon={FileCheck2} label="Cross-reference" onClick={() => openInsertDialog('reference')} />
                      {at.contents && <ChoiceButton icon={X} label="Remove contents" onClick={() => { if (ready()) removeContents(editor); }} />}
                    </div>
                  </div>
                </>
              )}

              {shownTool === 'Review' && (
                <>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Track changes</span>
                    <div className="editor-tool-group">
                      <ChoiceButton
                        icon={Pencil}
                        label={trackedChanges ? 'Tracking is on' : 'Track changes'}
                        title="Mark what you type and delete, until it is accepted or rejected"
                        active={trackedChanges}
                        onClick={() => {
                          setTrackedChanges((value) => !value);
                          announce(trackedChanges ? 'Track changes off' : 'Track changes on');
                        }}
                      />
                    </div>
                  </div>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">{at.changes ? `${at.changes} ${at.changes === 1 ? 'change' : 'changes'}` : 'No changes'}</span>
                    <div className="editor-tool-group">
                      <ChoiceButton icon={Check} label="Accept" title="Accept the change at the cursor, or the ones you selected" disabled={!at.changes} onClick={() => settle(true, false)} />
                      <ChoiceButton icon={X} label="Reject" title="Reject the change at the cursor, or the ones you selected" disabled={!at.changes} onClick={() => settle(false, false)} />
                      <ChoiceButton icon={CheckCheck} label="Accept all" disabled={!at.changes} onClick={() => settle(true, true)} />
                      <ChoiceButton icon={RotateCcw} label="Reject all" disabled={!at.changes} onClick={() => settle(false, true)} />
                    </div>
                  </div>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Comments</span>
                    <div className="editor-tool-group">
                      <ChoiceButton icon={MessageSquarePlus} label="Comment" title="Comment on the selected text" disabled={!hasDocument} onClick={startComment} />
                    </div>
                  </div>
                </>
              )}

              {shownTool === 'View' && (
                <>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Zoom</span>
                    <div className="editor-tool-group">
                      <ToolbarButton icon={ZoomOut} label="Zoom out" onClick={() => changeZoom(-10)} />
                      <span className="editor-zoom-label">{zoom}%</span>
                      <ToolbarButton icon={ZoomIn} label="Zoom in" onClick={() => changeZoom(10)} />
                    </div>
                  </div>
                  <div className="editor-ribbon-section">
                    <span className="editor-ribbon-label">Window</span>
                    <div className="editor-tool-group">
                      <ToolbarButton icon={Maximize2} label="Focus mode" onClick={() => setFocusMode((value) => !value)} active={focusMode} />
                      <ToolbarButton icon={LayoutPanelTop} label="Toggle review panel" onClick={() => { if (showReviewPanel) setShowReviewPanel(false); else openPanel(reviewTab); }} active={showReviewPanel} />
                    </div>
                  </div>
                </>
              )}

              {shownTool === 'AI Tools' && (
                <div className="editor-ribbon-section">
                  <span className="editor-ribbon-label">Checks on this device</span>
                  <div className="editor-tool-group">
                    <ChoiceButton icon={ShieldCheck} label="Privacy scan" title="Find personal details in the text" onClick={() => openPanel('Privacy')} />
                    <ChoiceButton icon={ListFilter} label="Structure gaps" title="Find missing and empty sections" onClick={() => openPanel('Structure')} />
                    <ChoiceButton icon={Search} label="Contradictions" title="Find statements that do not agree" onClick={() => { openPanel('Issues'); engine.reanalyze(); }} />
                  </div>
                </div>
              )}
            </div>

            {showFind && (
              <div className="editor-findbar">
                <Search size={15} />
                <input id="editor-find-input" autoFocus value={findQuery} onChange={(event) => updateFind(event.target.value)} placeholder="Find in document" aria-label="Find in document" onKeyDown={(event) => { if (event.key === 'Escape') closeFind(); if (event.key === 'Enter') { event.preventDefault(); stepFind(event.shiftKey ? -1 : 1); } }} />
                <span role="status">{!findQuery ? 'Type to search' : findMatches.count ? `${findMatches.current + 1} of ${findMatches.count}` : 'No matches'}</span>
                <button type="button" className="editor-find-step" onClick={() => stepFind(-1)} disabled={!findMatches.count} aria-label="Previous match" title="Previous match (Shift+Enter)"><ChevronUp size={14} /></button>
                <button type="button" className="editor-find-step" onClick={() => stepFind(1)} disabled={!findMatches.count} aria-label="Next match" title="Next match (Enter)"><ChevronDown size={14} /></button>
                <input id="editor-replace-input" className="editor-replace-input" value={replaceText} onChange={(event) => setReplaceText(event.target.value)} placeholder="Replace with…" aria-label="Replace with" onKeyDown={(event) => { if (event.key === 'Escape') closeFind(); if (event.key === 'Enter') handleReplace(); }} />
                <button type="button" className="editor-replace-button" onClick={handleReplace} disabled={!findMatches.count}>Replace</button>
                <button type="button" className="editor-replace-button" onClick={handleReplaceAll} disabled={!findMatches.count}>Replace all</button>
                <button type="button" onClick={closeFind} aria-label="Close find bar"><X size={14} /></button>
              </div>
            )}

            {/* Navigator | canvas | review */}
            <div className="editor-main-grid is-clean">

              {/* The document list lives in My documents and File → Open recent. */}

              <section className="editor-canvas-shell">
                <div className="editor-paper-wrap">
                  {(isBehind(sharedRow) || (newerCopy && vaultKey)) && !remoteNotice && (
                    <div className="editor-empty-note" role="status">
                      <p>
                        {(isBehind(sharedRow) && sharedRow.remoteBy) || 'You, on another device,'} changed this document. Until you load that
                        version, your own changes here are not sent. What you have now is kept in Version history.
                      </p>
                      <button type="button" onClick={showSharedChange} disabled={loadingChange}>
                        {loadingChange ? 'Loading…' : 'Load their version'}
                      </button>
                    </div>
                  )}
                  {sharedId ? <SharedNotes shared={shared} className="editor-empty-note" /> : remoteNotice ? (
                    <div className="editor-empty-note" role="status">
                      {remoteNotice === 'searching' && <p>Looking for this document in your account…</p>}
                      {remoteNotice === 'downloading' && <p>Bringing this document over from your other device…</p>}
                      {remoteNotice === 'locked' && (
                        <>
                          <p>This document is on another device. Unlock sync to bring it here.</p>
                          <button type="button" onClick={() => navigate('/settings')}>Unlock sync</button>
                        </>
                      )}
                      {remoteNotice === 'none' && (
                        <>
                          <p>This document is on another device. Turn on sync to bring it here.</p>
                          <button type="button" onClick={() => navigate('/settings')}>Turn on sync</button>
                        </>
                      )}
                      {remoteNotice === 'error' && <p>Could not fetch this document. Check your connection and try again.</p>}
                      {remoteNotice === 'sealed' && (
                        <>
                          <p>This document is locked. Enter your sync password to read it.</p>
                          <button type="button" onClick={() => requestUnlock()}><LockKeyhole size={14} /> Unlock</button>
                        </>
                      )}
                      {!['searching', 'downloading', 'locked', 'none', 'error', 'sealed'].includes(remoteNotice) && <p>{remoteNotice}</p>}
                    </div>
                  ) : noDocuments && (
                    <div className="editor-empty-note" role="status">
                      <p>You have no documents yet.</p>
                      <button type="button" onClick={() => setModal('document')}><Plus size={14} /> Create a document</button>
                    </div>
                  )}
                  <div
                    className={`editor-paper ${pageLayout === 'wide' ? 'is-wide' : ''} ${showGuides ? 'has-guides' : ''} ${heatmapEnabled ? '' : 'heatmap-muted'} ${sharedDoc || currentDocument ? '' : 'is-disabled'}`}
                    style={{ transform: `scale(${zoom / 100})`, transformOrigin: 'top center', marginBottom: `${(zoom - 100) * 1.5}px` }}
                    onMouseDown={(event) => {
                      // Clicking the page margin puts the cursor at the end of the text.
                      if (event.target === event.currentTarget && editor?.isEditable) {
                        event.preventDefault();
                        editor.commands.focus('end');
                      }
                    }}
                  >
                    <EditorContent editor={editor} />
                  </div>
                </div>

                <div className="editor-statusbar">
                  <span>{pageLabel(pagesFor(wordCount) + pageBreaks)}</span>
                  <span>{wordCount.toLocaleString()} {wordCount === 1 ? 'word' : 'words'}</span>
                  {(!sharedId || sharedDoc) && <span>{savedAt ? `Last Saved: ${clockTime(savedAt)}` : 'Not saved yet'}</span>}
                  <button
                    type="button"
                    className={`editor-engine-pill engine-${engine.status} ${engine.analyzing ? 'is-busy' : ''}`}
                    onClick={() => openPanel('Issues')}
                    title={engine.status === 'ready' ? 'Open the review panel' : 'The analysis engine is starting'}
                  >
                    <span className="editor-engine-dot" />
                    {engine.analyzing ? 'Checking…' : engineLabel}
                    {engine.status === 'ready' && !engine.analyzing && issueCount > 0 ? ` · ${issueCount}` : ''}
                  </button>
                  {comments.openCount > 0 && (
                    <button type="button" className="editor-comments-pill" onClick={() => openPanel('Comments')}>
                      {comments.openCount} {comments.openCount === 1 ? 'comment' : 'comments'}
                    </button>
                  )}
                  <span className="editor-statusbar-spacer" />
                  <div className="editor-zoom" aria-label="Zoom">
                    <button type="button" onClick={() => changeZoom(-10)} aria-label="Zoom out" title="Zoom out">−</button>
                    <span>{zoom}%</span>
                    <button type="button" onClick={() => changeZoom(10)} aria-label="Zoom in" title="Zoom in">+</button>
                  </div>
                </div>
              </section>

              <aside ref={reviewPanelRef} className="editor-review-panel" aria-label="Document review">
                <div className="editor-review-header">
                  <div className="editor-review-tabs">
                    {['Issues', 'Structure', 'Comments', 'Privacy', 'Stats'].map((tab) => (
                      <button key={tab} type="button" onClick={() => setReviewTab(tab)} className={reviewTab === tab ? 'is-active' : ''}>
                        {tab}{tab === 'Issues' ? <sup>{issueCount}</sup> : null}
                        {tab === 'Comments' && comments.openCount > 0 ? <sup>{comments.openCount}</sup> : null}
                      </button>
                    ))}
                  </div>
                  <button type="button" className="editor-review-collapse" onClick={() => setShowReviewPanel(false)} aria-label="Collapse review panel" title="Collapse review panel"><PanelRightClose size={14} /></button>
                </div>

                {reviewTab === 'Issues' && (
                  <>
                    <div className="editor-scan-card">
                      <div className="editor-scan-row">
                        <span className="editor-scan-label"><span className="editor-scan-dot" /> {engine.analyzing ? 'Checking your document…' : 'Checked on this device'}</span>
                        <span className="editor-live-status"><span /> {engine.status === 'ready' ? 'Live' : 'Starting'}</span>
                      </div>
                      <div className={`editor-scan-progress ${engine.analyzing ? 'is-busy' : ''}`}><span /></div>
                      <div className="editor-scan-row editor-scan-counts">
                        <span>{issueCount} {issueCount === 1 ? 'issue' : 'issues'} found</span>
                        <span>
                          {engine.stats
                            ? `${engine.stats.sentences} sentences · ${engine.stats.checks} checks`
                            : '—'}
                        </span>
                      </div>

                      {/* S7 — the on-device model runs after the checks above, for the
                          same document, and can take a few seconds. This says so,
                          rather than leaving the reader wondering why a contradiction
                          shows up a moment after the rest of the scan already finished. */}
                      {engine.nliState && (
                        <div className="editor-scan-row editor-scan-nli">
                          <span className="editor-scan-label">
                            <span className="editor-scan-dot" />
                            {{
                              downloading: `Downloading the language model… ${engine.nliState.percent}%`,
                              checking: 'Reading for meaning, not just words…',
                              done: 'Meaning check done',
                              error: engine.nliState.message,
                            }[engine.nliState.state]}
                          </span>
                        </div>
                      )}

                      {/* S8 — the online reference check answers later still (it
                          waits for typing to stop, then asks one reference at a
                          time). Offline or unavailable, it says so here and every
                          other check carries on as before. */}
                      {engine.refCheck && (
                        <div className="editor-scan-row editor-scan-nli">
                          <span className="editor-scan-label">
                            <span className="editor-scan-dot" />
                            {referenceCheckLine(engine.refCheck)}
                          </span>
                        </div>
                      )}

                      {/* The document's type, as a control rather than a label.
                          It decides which template the structure checks measure
                          against, and it used to be fixed at the moment the
                          document was created — so an imported thesis was stuck
                          as "Other" for ever, with every structure check quietly
                          switched off and nothing on screen to say why. */}
                      <div className="editor-scan-kind">
                        <label htmlFor="editor-doc-kind">Document type</label>
                        <select
                          id="editor-doc-kind"
                          value={documentKind}
                          disabled={!hasDocument}
                          onChange={(event) => changeKind(event.target.value)}
                        >
                          {DOCUMENT_TYPES.map((name) => (
                            <option key={name} value={name}>{name}</option>
                          ))}
                        </select>
                      </div>

                      {/* The citation standard. Chosen once per document; the
                          reference list is then read the way that style asks. */}
                      <div className="editor-scan-kind editor-scan-style">
                        <label htmlFor="editor-citation-style">Citation style</label>
                        <select
                          id="editor-citation-style"
                          value={citationStyle}
                          disabled={!hasDocument}
                          onChange={(event) => changeCitationStyle(event.target.value)}
                        >
                          <option value="">Not chosen</option>
                          {CITATION_STYLES.map((name) => (
                            <option key={name} value={name}>{name}</option>
                          ))}
                        </select>
                      </div>
                      <p className="editor-scan-hint">
                        {citationStyle
                          ? `Write your references under a "${citationStyle === 'MLA' ? 'Works Cited' : 'References'}" heading. Anything that does not follow ${citationStyle} appears below, with what to change.`
                          : 'Choose the style your course asks for, then write your reference list. DocuMend will say what is missing and how to fix it.'}
                      </p>
                    </div>
                    <div className="editor-review-heading">
                      <span>Active issues</span>
                      <button type="button" onClick={() => { engine.reanalyze(); announce('Checking the document again'); }}><RotateCcw size={13} /> Scan now</button>
                    </div>
                    <div className="editor-issues">
                      {engine.issues.map((issue) => {
                        const Icon = ISSUE_ICON[issue.kind] ?? AlertTriangle;
                        return (
                          <div className={`editor-issue-card issue-${ISSUE_TONE[issue.severity] ?? 'amber'}`} key={issue.id}>
                            <div className="editor-issue-head">
                              <span className="editor-issue-kind"><Icon size={13} />{issue.title}</span>
                              <button type="button" className="editor-issue-location" onClick={() => engine.goToIssue(issue)} title="Show this in the document">{issue.location}</button>
                            </div>
                            <p>{issue.message}</p>
                            <div className="editor-issue-actions">
                              {issue.repairs.map((repair) => (
                                <button type="button" key={repair.label} onClick={() => applyRepair(issue, repair)} className="editor-issue-action action-fix">{repair.label}</button>
                              ))}
                              {issue.suggestion && (
                                <button type="button" onClick={() => addHeading(issue)} className="editor-issue-action action-fix">Add “{issue.suggestion.title}” heading</button>
                              )}
                              {issue.outline?.length > 0 && (
                                <button type="button" onClick={() => addOutline(issue)} className="editor-issue-action action-fix">
                                  Add all {issue.outline.length} headings
                                </button>
                              )}
                              <button type="button" onClick={() => engine.goToIssue(issue)} className="editor-issue-action action-source">Show me</button>
                              <button type="button" onClick={() => ignoreIssue(issue)} className="editor-issue-action action-ignore">Ignore</button>
                            </div>
                          </div>
                        );
                      })}
                      {issueCount === 0 && (
                        /* Three states, not two: "Starting the engine" used to
                           sit here for ever when the engine had in fact failed. */
                        <div className="editor-no-issues">
                          {engine.status === 'off' ? <TriangleAlert size={20} /> : <CheckCircle2 size={20} />}
                          <strong>
                            {engine.status === 'ready' ? 'All clear for now'
                              : engine.status === 'off' ? 'The checks are not running'
                              : 'Starting the engine'}
                          </strong>
                          <span>
                            {engine.status === 'ready'
                              ? 'DocuMend found no contradictions or repeated sentences.'
                              : engine.status === 'off'
                                ? `The engine could not start, so nothing is being checked. ${engine.engineReason || 'Reloading the page usually fixes it.'}`
                                : 'The checks begin as soon as the engine is ready.'}
                          </span>
                        </div>
                      )}
                    </div>
                  </>
                )}

                {reviewTab === 'Structure' && (
                  <div className="editor-insight-panel">
                    <p className="editor-insight-kicker">Document outline</p>
                    <h3>{engine.outline.length ? `${engine.outline.length} ${engine.outline.length === 1 ? 'heading' : 'headings'}` : 'No headings yet'}</h3>

                    {engine.outline.map((heading, index) => (
                      <button
                        type="button"
                        key={`${heading.start}-${heading.title}`}
                        className={`editor-outline-item level-${heading.level}`}
                        onClick={() => engine.goToOffset(heading.start, heading.end)}
                        title="Go to this heading"
                      >
                        <span>{String(index + 1).padStart(2, '0')}</span>
                        {heading.title || 'Untitled heading'}
                        <em>H{heading.level}</em>
                      </button>
                    ))}

                    {!engine.outline.length && (
                      <p className="editor-outline-empty">
                        Give your sections headings from the Styles gallery (Heading 1, 2 or 3). DocuMend then checks the
                        outline for missing sections and empty ones.
                      </p>
                    )}

                    {/* Why nothing is being reported, when nothing is being
                        reported. "Other" has no template on purpose — but a
                        silent panel looked identical to a broken one. */}
                    {documentKind === 'Other' && (
                      <p className="editor-outline-empty">
                        This document's type is <strong>Other</strong>, which has no template,
                        so no section is ever called missing. Set a type on the Issues tab to
                        check it against a thesis, paper, report or agreement.
                      </p>
                    )}

                    <div className="editor-outline-note">
                      {engine.counts.structure > 0
                        ? (<><AlertTriangle size={15} /> {engine.counts.structure} structure {engine.counts.structure === 1 ? 'issue' : 'issues'} — see the Issues tab.</>)
                        : (<><CheckCircle2 size={15} /> {engine.outline.length ? 'The outline looks complete.' : 'Nothing to check yet.'}</>)}
                    </div>
                  </div>
                )}

                {reviewTab === 'Comments' && (comments.ready ? (
                  <CommentsPanel comments={comments} isOwner={!sharedId} />
                ) : (
                  <div className="editor-insight-panel">
                    <p className="editor-insight-kicker">Comments</p>
                    <h3>{commentsAt === 'locked' ? 'Unlock your documents to see the comments' : commentsAt === 'share' ? 'Share this document to add comments' : 'No document is open'}</h3>
                    <div className="editor-comments-go">
                      {commentsAt === 'locked' && <button type="button" onClick={() => requestUnlock()}><LockKeyhole size={14} /> Unlock</button>}
                      {commentsAt === 'share' && (
                        <button type="button" disabled={!currentDocument} onClick={() => navigate(`/share?doc=${encodeURIComponent(selectedId)}`)}><Share2 size={14} /> Share</button>
                      )}
                    </div>
                  </div>
                ))}

                {reviewTab === 'Privacy' && (
                  <PrivacyPanel
                    editor={editor}
                    docId={sharedId ?? selectedId}
                    sharedBy={sharedId ? sharedDoc?.owner.name ?? 'someone else' : null}
                    encrypted={Boolean(currentRecord?.sealed)}
                    vaultOpen={Boolean(vaultKey)}
                    sharedWith={sharedRow?.people.length ?? 0}
                    links={workingLinks(sharedRow).length}
                    referenceLookup={Boolean(engine.referenceLookup)}
                  />
                )}

                {reviewTab === 'Stats' && (
                  <div className="editor-insight-panel">
                    <p className="editor-insight-kicker">Writing signals</p>
                    <h3>{engine.stats?.sentences ? `${Math.round(wordCount / engine.stats.sentences)} words per sentence on average` : 'Nothing to count yet'}</h3>
                    <div className="editor-stat-grid">
                      <div><strong>{wordCount.toLocaleString()}</strong><span>Words</span></div>
                      <div><strong>{Math.max(1, Math.ceil(wordCount / 200))} min</strong><span>Read time</span></div>
                      <div><strong>{engine.stats?.headings ?? 0}</strong><span>Headings</span></div>
                      <div><strong>{issueCount}</strong><span>Open issues</span></div>
                    </div>
                    <p className="editor-stat-caption">
                      {engine.lastRunMs !== null
                        ? `Last check took ${engine.lastRunMs} ms on this device${engine.stats?.numbers ? ` · ${engine.stats.numbers} numbers read` : ''}.`
                        : 'The engine has not read this document yet.'}
                    </p>
                  </div>
                )}

                <div className="editor-review-footer">
                  <span><Cloud size={13} /> {engine.engineName === 'wasm' ? 'Rust engine · offline' : 'Offline-ready workspace'}</span>
                  <button type="button" onClick={() => { engine.reanalyze(); announce('Checking the document again'); }} aria-label="Check the document again" title="Check the document again"><RotateCcw size={13} /></button>
                </div>
              </aside>
            </div>
          </div>
        </div>
      </main>

      <WorkspaceModal
        key={String(modal)}
        mode={modal}
        initialValue=""
        onClose={() => setModal(null)}
        onSubmit={createDocument}
        onLogout={() => { setModal(null); navigate('/'); }}
      />

      {fileDialog && currentRecord && (
        <FileDialog
          key={`${fileDialog}-${currentRecord.id}`}
          kind={fileDialog}
          doc={currentRecord}
          folders={folderOptions}
          onClose={() => setFileDialog(null)}
          onSubmit={submitFileDialog}
        />
      )}

      {insertDialog && hasDocument && (
        <InsertDialog
          key={insertDialog.kind}
          kind={insertDialog.kind}
          start={insertDialog.start}
          onClose={() => setInsertDialog(null)}
          onSubmit={submitInsertDialog}
          onGo={(place) => { setInsertDialog(null); editor.commands.focus(); goTo(editor, place.pos); }}
          onRemove={(place) => { removeBookmark(editor, place.pos); openInsertDialog('bookmark'); }}
        />
      )}

      {citationDialog && hasDocument && (
        <CitationDialog
          mode={citationDialog.mode}
          style={citationStyle}
          region={citationDialog.region}
          onClose={() => setCitationDialog(null)}
          onAction={handleCitationAction}
        />
      )}

      {toast && <div className="dash-toast" role="status">{toast}</div>}

      <IssueHoverCard
        hovered={hover.hovered}
        close={hover.close}
        onApply={(issue, repair) => { applyRepair(issue, repair); hover.close(); }}
        onIgnore={(issue) => { ignoreIssue(issue); hover.close(); }}
      />
    </div>
  );
}

export default Editor;