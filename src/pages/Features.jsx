/**
 * Features — what DocuMend can do, at `/features`.
 *
 * The old version of this page was the most confident fiction in the project.
 * It advertised ten "engine modules" with invented specifications: a
 * "60 FPS Canvas Renderer", "Hybrid AI Deep Reasoning" with "Cloud Inference",
 * "Zero-Knowledge cloud sync", latencies of "< 50ms" and "16.6ms", and a live
 * readout of "● 42ms runtime" that was simply typed into the markup. Eight of
 * the ten were switched on, and each had a toggle that changed a number in
 * this file and nothing else.
 *
 * What it says now comes from the code:
 *
 *   · the eight writing checks are read from engine/checks.js — the same list
 *     the engine runs and the Settings page shows, and their switches are the
 *     same real preference, so turning one off here turns it off everywhere;
 *   · everything else is marked "Working now" or "Planned", where planned
 *     means a section of the build plan that has not been written yet.
 *
 * A page that lists unbuilt work as finished is worse than no page: the first
 * person to look for "Zero-Knowledge cloud sync" and not find it stops
 * believing the other nine.
 */
import { useMemo, useState } from 'react';
import {
  BookOpen,
  Cloud,
  Cpu,
  Download,
  FileCheck2,
  FileInput,
  History,
  ImagePlus,
  Laptop,
  MessageSquareText,
  Layers,
  Link2,
  ListTree,
  Lock,
  Search,
  Smartphone,
  Sparkles,
  Type,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  MobileDrawer,
  MobileTopbar,
  Sidebar,
  WorkspaceHeader,
  WorkspaceModal,
} from '../components/WorkspaceChrome';
import { workspaceRoutes } from '../components/workspace-nav';
import { useTheme } from '../components/theme';
import useToast from '../components/useToast';
import { navigate } from '../router';
import { usePreference } from '../settings/preferences';
import './features.css';

/* ==========================================================================
   What DocuMend actually does
   ========================================================================== */

/**
 * The writing checks, grouped into the families a reader actually cares
 * about rather than one card per rule — `engine/checks.js` has 29 individual
 * rules, and listing every one made this page read as the same few ideas
 * (spelling, structure, references…) repeated many times over. Settings
 * still lists every rule individually, where per-rule control belongs; this
 * page is the overview.
 *
 * Each family's switch is real: toggling it mutes or unmutes every rule in
 * `checkIds` at once, through the same `mutedChecks` preference the editor
 * reads.
 */
const CHECK_FAMILIES = [
  {
    id: 'contradictions',
    title: 'Catches contradictions',
    checkIds: ['numbers', 'claims', 'nli-contradiction'],
    description: 'Two sentences that disagree — different figures for the same thing, a claim stated and then denied, or, with the on-device model switched on, the same disagreement said in different words.',
    icon: FileCheck2,
    tone: 'coral',
  },
  {
    id: 'repetition',
    title: 'Catches repeated sentences',
    checkIds: ['repeat'],
    description: 'A sentence that already said what an earlier one said.',
    icon: Type,
    tone: 'mint',
  },
  {
    id: 'structure',
    title: 'Checks the document’s structure',
    checkIds: ['no-headings', 'missing-section', 'standard-name', 'empty-section', 'level-skip', 'duplicate-name', 'numbering'],
    description: 'Missing or empty sections, skipped heading levels, duplicate headings, an unusual name for a standard section, and gaps in numbering — measured against the template for the document’s type.',
    icon: Layers,
    tone: 'gold',
  },
  {
    id: 'references',
    title: 'Checks references and citations',
    checkIds: ['reference-year', 'citation-missing', 'reference-uncited', 'reference-style', 'reference-order', 'reference-list-name', 'isbn', 'doi'],
    description: 'A citation with no matching reference, a reference nothing cites, a reference list in the wrong order or under the wrong name, and invalid ISBNs or DOIs — plus style rules once APA, MLA or IEEE is chosen.',
    icon: BookOpen,
    tone: 'blue',
  },
  {
    id: 'punctuation',
    title: 'Checks punctuation and spacing',
    checkIds: ['extra-space', 'space-before-punctuation', 'missing-space-after-punctuation', 'repeated-punctuation', 'repeated-word'],
    description: 'Doubled spaces, a space before a comma or full stop, punctuation running into the next word, a mark repeated past what is ever correct, and the same word typed twice in a row.',
    icon: Type,
    tone: 'mint',
  },
  {
    id: 'spelling',
    title: 'Checks spelling',
    checkIds: ['spelling-inconsistent', 'misspelled-word'],
    description: 'A word spelled two different ways in the same document, and English words not in the checker’s ten-thousand-word list, with suggested corrections.',
    icon: FileCheck2,
    tone: 'coral',
  },
];

const checkCapabilities = CHECK_FAMILIES.map((family) => ({
  id: `family-${family.id}`,
  checkIds: family.checkIds,
  title: family.title,
  description: family.description,
  group: 'Writing checks',
  status: 'now',
  where: 'Editor → Review panel',
  icon: family.icon,
  tone: family.tone,
}));

/** Everything else, each line something you can go and do right now — or not. */
const otherCapabilities = [
  {
    id: 'import',
    title: 'Open what you already have',
    description: 'Word (.docx) files with their pictures and tables, plain text and Markdown become editable documents, converted in your own browser. A PDF has no headings inside it, so save it as .docx first.',
    group: 'Writing',
    status: 'now',
    where: 'Upload, or drop a file on the dashboard',
    icon: FileInput,
    tone: 'blue',
  },
  {
    id: 'export',
    title: 'Take it away again',
    description: 'Export to Word with pictures, formatting and tracked changes, print to PDF, or take the plain text. No format you cannot get back out of.',
    group: 'Writing',
    status: 'now',
    where: 'Editor → Export',
    icon: Download,
    tone: 'blue',
  },
  {
    id: 'formatting',
    title: 'A familiar editor',
    description: 'Headings, bold and italic, lists, tables, alignment, indents, highlight, find and replace.',
    group: 'Writing',
    status: 'now',
    where: 'Editor → Home ribbon',
    icon: Type,
    tone: 'mint',
  },
  {
    id: 'pictures',
    title: 'Pictures and tables',
    description: 'Add, paste or drop a picture, set its width and describe it. Add and remove table rows and columns. Pictures are kept inside the document, encrypted with it.',
    group: 'Writing',
    status: 'now',
    where: 'Editor → Insert',
    icon: ImagePlus,
    tone: 'coral',
  },
  {
    id: 'contents',
    title: 'Contents and cross-references',
    description: 'A list of contents made from your headings, bookmarks, and references to a heading that update when you rename it.',
    group: 'Writing',
    status: 'now',
    where: 'Editor → References',
    icon: BookOpen,
    tone: 'blue',
  },
  {
    id: 'track-changes',
    title: 'Track changes',
    description: 'See what was typed and deleted, then accept or reject it, one change at a time or all together. They open as tracked changes in Word too.',
    group: 'Writing',
    status: 'now',
    where: 'Editor → Review',
    icon: FileCheck2,
    tone: 'gold',
  },
  {
    id: 'outline',
    title: 'The shape of the document',
    description: 'Every heading in order, indented by level. Click one to jump to it.',
    group: 'Writing',
    status: 'now',
    where: 'Editor → Structure tab',
    icon: ListTree,
    tone: 'gold',
  },
  {
    id: 'versions',
    title: 'Going back',
    description: 'Versions are saved as you work and whenever you ask. Read an old one, or restore it.',
    group: 'Writing',
    status: 'now',
    where: 'Version history',
    icon: History,
    tone: 'coral',
  },
  {
    id: 'offline',
    title: 'Works with the internet off',
    description: 'The editor and every check run on this computer, in the browser or installed as an app of its own. Only signing in, sync, Share and looking references up online need a connection.',
    group: 'Privacy',
    status: 'now',
    where: 'Everywhere',
    icon: WifiOff,
    tone: 'mint',
  },
  {
    id: 'local',
    title: 'Your text stays on your device',
    description: 'Documents are stored in this browser, and their text is encrypted there once you set a sync password. The server is told a title, a date and a word count, and refuses the text; with encrypted sync on, it holds a copy it cannot read.',
    group: 'Privacy',
    status: 'now',
    where: 'By design',
    icon: Lock,
    tone: 'gold',
  },
  {
    id: 'privacy-scan',
    title: 'Personal details, before you share',
    description: 'Finds email addresses, phone, CNIC, card and bank account numbers in a document, on your device.',
    group: 'Privacy',
    status: 'now',
    where: 'Editor → AI Tools → Privacy scan',
    icon: Search,
    tone: 'blue',
  },
  {
    id: 'encrypted-sync',
    title: 'Encrypted sync',
    description: 'A whole document opening on your other computers, encrypted here first with a key locked by your sync password, so the server only ever holds unreadable data.',
    group: 'Privacy',
    status: 'now',
    where: 'Settings → Account',
    icon: Cloud,
    tone: 'gold',
  },
  {
    id: 'share',
    title: 'Send a document, encrypted',
    description: 'A room code, link or QR code sends it straight from your browser to theirs; or lock it into a file that only the recipient’s key can open.',
    group: 'Privacy',
    status: 'now',
    where: 'Share Document',
    icon: Users,
    tone: 'mint',
  },
  {
    id: 'share-accounts',
    title: 'Share with another account',
    description: 'Give someone’s DocuMend account a document to read or to edit. It follows your changes, the server cannot read it, and you can stop at any time.',
    group: 'Privacy',
    status: 'now',
    where: 'Share Document',
    icon: Users,
    tone: 'gold',
  },
  {
    id: 'share-link',
    title: 'A link for a supervisor',
    description: 'Someone without an account opens your document with a link, reads it and comments, for 7, 30 or 90 days. The server cannot read it, and you can delete the link at any time.',
    group: 'Privacy',
    status: 'now',
    where: 'Share Document',
    icon: Link2,
    tone: 'mint',
  },
  {
    id: 'share-comments',
    title: 'Comment on a shared document',
    description: 'Everyone who can open a shared document can comment on a passage, reply and resolve. The server cannot read the comments either.',
    group: 'Privacy',
    status: 'now',
    where: 'Editor → Review',
    icon: MessageSquareText,
    tone: 'blue',
  },
  {
    id: 'account',
    title: 'One account, any computer',
    description: 'Sign in with Google, a one-time email link, or an email and password. Your document list follows you, and with encrypted sync on, so do the documents.',
    group: 'Account',
    status: 'now',
    where: 'Sign in',
    icon: Laptop,
    tone: 'blue',
  },
  {
    id: 'plans',
    title: 'Plans that mean something',
    description: 'Basic keeps 50 documents and 10 automatic versions each; Premium removes the first limit and raises the second.',
    group: 'Account',
    status: 'now',
    where: 'Pricing',
    icon: Sparkles,
    tone: 'gold',
  },

  /* ---- not written yet. Said plainly, not dressed up as a feature. ------- */
  {
    id: 'citations',
    title: 'Looking references up online',
    description: 'Checks each reference against CrossRef, then Semantic Scholar or the DOI registry: does the source exist, do its year, title and first author match the published record, and is a DOI missing. Off by default, because it sends a reference’s DOI or title (never your text) to those services; turned on from Settings.',
    group: 'Writing checks',
    status: 'now',
    where: 'Settings → Checks',
    icon: BookOpen,
    tone: 'blue',
  },
  {
    id: 'models',
    title: 'Reading meaning, not just words',
    description: 'A small language model running in the browser, to catch claims that disagree without repeating each other word for word. Off by default — it is a real download — turned on from Settings.',
    group: 'Privacy',
    status: 'now',
    where: 'Settings → Checks',
    icon: Cpu,
    tone: 'coral',
  },
  {
    id: 'mobile',
    title: 'On a phone',
    description: 'The same workspace as an Android app, wrapped with Capacitor.',
    group: 'Planned',
    status: 'planned',
    where: 'Section S10',
    icon: Smartphone,
    tone: 'blue',
  },
];

const CAPABILITIES = [...checkCapabilities, ...otherCapabilities];

const GROUPS = ['All', 'Writing checks', 'Writing', 'Privacy', 'Account', 'Planned'];

/* ==========================================================================
   The page
   ========================================================================== */

export default function Features() {
  const [selectedFilter, setSelectedFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [toast, notify] = useToast(2700);

  const { darkMode, toggleDarkMode } = useTheme();
  const [mutedChecks, setMutedChecks] = usePreference('mutedChecks');
  const [privacyMode, setPrivacyMode] = usePreference('privacyMode');

  const [activeNav, setActiveNav] = useState('Features');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [modal, setModal] = useState(null);

  /**
   * One family's switch controls every rule it covers at once. Turning it on
   * means turning all of them on — a family partly on reads as off here, so
   * the switch always has one obvious next state rather than a surprising one.
   */
  const toggleCheckFamily = (item) => {
    const allOn = item.checkIds.every((id) => !mutedChecks.includes(id));
    // From the stored list: the one on screen may not have the last switch in it yet.
    setMutedChecks((muted) => [...muted.filter((id) => !item.checkIds.includes(id)), ...(allOn ? item.checkIds : [])]);
    notify(allOn
      ? `The editor will stop flagging: ${item.title.toLowerCase()}.`
      : `Back on: ${item.title.toLowerCase()}.`);
  };

  const onCountOf = (item) => item.checkIds.length - item.checkIds.filter((id) => mutedChecks.includes(id)).length;

  const isOn = (item) => {
    if (item.status !== 'now') return false;
    if (!item.checkIds) return true;
    return onCountOf(item) > 0;
  };

  const workingNow = useMemo(() => CAPABILITIES.filter((item) => item.status === 'now').length, []);

  const filtered = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return CAPABILITIES.filter((item) => {
      if (selectedFilter !== 'All' && item.group !== selectedFilter) return false;
      if (!query) return true;
      return `${item.title} ${item.description} ${item.where}`.toLowerCase().includes(query);
    });
  }, [selectedFilter, searchQuery]);

  const selectNav = (label) => {
    const route = workspaceRoutes?.[label];
    if (route && label !== 'Features') return navigate(route);
    if (label === 'Dashboard') return navigate('/dashboard');
    setActiveNav(label);
    setMobileSidebar(false);
  };

  return (
    <div className={`dash-shell ${darkMode ? 'dash-dark' : ''} ${privacyMode ? 'dash-private' : ''}`}>
      <MobileTopbar onMenu={() => setMobileSidebar(true)} onThemeToggle={toggleDarkMode} darkMode={darkMode} />

      <Sidebar
        activeNav={activeNav}
        onNavigate={selectNav}
        privacyMode={privacyMode}
        onPrivacyToggle={() => setPrivacyMode(!privacyMode)}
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

      <main className={`dash-main feat-main-area ${sidebarCollapsed ? 'is-wide' : ''}`}>
        <WorkspaceHeader onAnnounce={notify} />

        <div className="feat-container">
          <div className="feat-glow-orb feat-orb-1" aria-hidden="true" />
          <div className="feat-glow-orb feat-orb-2" aria-hidden="true" />

          <header className="feat-hero-header">
            <div className="feat-hero-text">
              <div className="feat-kicker">
                <Cpu size={14} className="feat-kicker-icon" />
                <span>Features</span>
              </div>
              <h1>What DocuMend can do</h1>
              <p>
                Writing checks, privacy and document tools in one place. Features still in
                development are marked Planned.
              </p>
            </div>

            {/* A real count, not a fixed "42ms runtime". */}
            <div className="feat-meter-card">
              <div className="feat-meter-info">
                <span className="feat-meter-num">
                  {workingNow}
                  <small>/{CAPABILITIES.length}</small>
                </span>
                <span className="feat-meter-label">available</span>
              </div>
              <div className="feat-progress-track">
                <div className="feat-progress-bar" style={{ width: `${(workingNow / CAPABILITIES.length) * 100}%` }} />
              </div>
              <div className="feat-meter-footer">
                <span><Lock size={12} /> On this device</span>
                <span>{CAPABILITIES.length - workingNow} planned</span>
              </div>
            </div>
          </header>

          <div className="feat-filter-toolbar">
            <div className="feat-tabs" role="tablist">
              {GROUPS.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={selectedFilter === tab}
                  className={`feat-tab-btn ${selectedFilter === tab ? 'is-active' : ''}`}
                  onClick={() => setSelectedFilter(tab)}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div className="feat-search-box">
              <Search size={14} />
              <input
                type="text"
                placeholder="Search what DocuMend does…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </div>
          </div>

          <section className="feat-grid" aria-label="What DocuMend can do">
            {filtered.map((item) => {
              const Icon = item.icon;
              const on = isOn(item);
              const planned = item.status === 'planned';
              return (
                <article
                  key={item.id}
                  className={`feat-card feat-tone-${item.tone} ${on ? 'is-enabled' : 'is-disabled'}`}
                >
                  <div className="feat-card-top">
                    <div className={`feat-icon-bubble feat-bubble-${item.tone}`}>
                      <Icon size={20} strokeWidth={2.2} />
                    </div>
                    <div className="feat-badges-group">
                      <span className="feat-tech-tag">{item.where}</span>
                      <span className={`feat-tier-pill ${planned ? 'feat-tier-premium' : 'feat-tier-core'}`}>
                        {planned ? 'Planned' : 'Working now'}
                      </span>
                    </div>
                  </div>

                  <div className="feat-card-body">
                    <div className="feat-title-row">
                      <h2>{item.title}</h2>
                    </div>
                    <p>{item.description}</p>
                  </div>

                  <div className="feat-card-footer">
                    <span className="feat-status-caption">
                      {planned ? (
                        <span className="feat-status-inactive">Not built yet</span>
                      ) : item.checkIds ? (
                        <span className={on ? 'feat-status-active' : 'feat-status-inactive'}>
                          <FileCheck2 size={13} /> {onCountOf(item)}/{item.checkIds.length} checks on
                        </span>
                      ) : (
                        <span className="feat-status-active"><FileCheck2 size={13} /> Ready to use</span>
                      )}
                    </span>

                    {/* Only the check families get a switch, because only they
                        have something behind one. */}
                    {item.checkIds && (
                      <label className="feat-switch" onClick={(event) => event.stopPropagation()}>
                        <span className="dash-sr">{item.title}</span>
                        <input type="checkbox" checked={onCountOf(item) === item.checkIds.length} onChange={() => toggleCheckFamily(item)} />
                        <span className="feat-slider" />
                      </label>
                    )}
                  </div>
                </article>
              );
            })}
          </section>

          {filtered.length === 0 && (
            <p className="feat-empty-note">Nothing here matches that.</p>
          )}
        </div>
      </main>

      <WorkspaceModal
        mode={modal}
        onClose={() => setModal(null)}
        onSubmit={() => setModal(null)}
        onLogout={() => { setModal(null); navigate('/'); }}
      />

      {toast && (
        <div className="feat-toast" role="status" aria-live="polite">
          <Sparkles size={14} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
