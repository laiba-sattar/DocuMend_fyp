/**
 * Settings — the account, the templates, and the checks. At `/settings`.
 *
 * This page used to be a showroom. It greeted "Mahnoor Aslam", offered a
 * password field full of bullets that saved nowhere, listed four invented
 * document blueprints ("IEEE Conference Manuscript", "Corporate Mutual NDA")
 * that the engine had never heard of, and switched on "Zero-Knowledge Disk
 * Encryption" that does not exist in this build. Every control has been
 * replaced by one that does what it says.
 *
 * Three tabs, three real subjects:
 *
 *   Account    the signed-in user, their plan, their password, their sessions,
 *              and the two ways to leave (clear this device, close the account)
 *   Templates  the document types the engine actually checks against, straight
 *              out of engine/src/structure.rs, and which one new documents start as
 *   Checks     the rules the engine runs, each one switchable, plus the
 *              browser storage this device is really using
 */
import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Cpu,
  Database,
  FileCheck,
  Globe,
  KeyRound,
  Layers,
  LogOut,
  Save,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  User,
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
import { ask } from '../components/ask';
import { useAuth } from '../components/useAuth';
import { navigate } from '../router';
import { TEMPLATES } from '../engine/fallback';
import { CHECKS, KIND_LABELS } from '../engine/checks';
import { nliModelBytes } from '../engine/nliModelCache';
import { getModel, removeModel, stopModel, useModel } from '../engine/nliDownload';
import EncryptedSyncCard from '../components/EncryptedSyncCard';
import ReceiveSharesCard from '../components/ReceiveSharesCard';
import ActivityCard from '../components/ActivityCard';
import useToast from '../components/useToast';
import { eraseDocuments } from '../storage/atRest';
import { usePreference } from '../settings/preferences';
import { formatBytes, formatPercent, getStorageReport, wipeAllData } from '../storage/quota';
import { clearReferenceCache } from '../storage/referenceCache';
import './settings.css';

/* ==========================================================================
   Document types — the engine's own list, not a made-up one
   ========================================================================== */

/**
 * The kinds "Create document" offers. The first four have a template in the
 * engine; "Other" deliberately has none, so no section is ever called missing
 * in a document that was never meant to have chapters.
 */
const KINDS = [
  { name: 'Thesis', key: 'thesis', blurb: 'A long academic document with chapters, from Abstract to References.' },
  { name: 'Research paper', key: 'research paper', blurb: 'A conference or journal paper: shorter, same bones as a thesis.' },
  { name: 'Report', key: 'report', blurb: 'A working document that ends in findings and what to do about them.' },
  { name: 'Legal', key: 'legal', blurb: 'An agreement: who, what they must do, and which court decides.' },
  { name: 'Other', key: 'other', blurb: 'No template. Wording and repetition are still checked; sections are not.' },
];

const sectionsFor = (key) => TEMPLATES[key] ?? [];

/* ==========================================================================
   The page
   ========================================================================== */

export default function Settings() {
  const [activeTab, setActiveTab] = useState('account');
  const [toast, notify] = useToast(3200);

  const { darkMode, toggleDarkMode } = useTheme();
  const { user, tier, hasPassword, updateProfile, signOutEverywhere, deleteAccount } = useAuth();

  // WorkspaceChrome shell states
  const [activeNav, setActiveNav] = useState('Settings');
  const [privacyMode, setPrivacyMode] = usePreference('privacyMode');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [modal, setModal] = useState(null);

  // --- the account form -----------------------------------------------------
  const [name, setName] = useState(user?.name ?? '');
  const [savingName, setSavingName] = useState(false);
  const [knownName, setKnownName] = useState(user?.name);
  if (knownName !== user?.name) { // saved, or changed on another device
    setKnownName(user?.name);
    setName(user?.name ?? '');
  }
  const nameChanged = name.trim() !== (user?.name ?? '').trim() && name.trim().length >= 2;

  // --- templates and checks -------------------------------------------------
  const [defaultKind, setDefaultKind] = usePreference('defaultKind');
  const [mutedChecks, setMutedChecks] = usePreference('mutedChecks');
  const activeKind = useMemo(
    () => KINDS.find((entry) => entry.name === defaultKind) ?? KINDS[0],
    [defaultKind],
  );
  // The "nli-contradiction" check has its own card below (it needs a download,
  // not just a switch), and so do the S8 online checks (they need the online
  // switch), so they are left out of the plain on/off list.
  const switchableChecks = useMemo(() => CHECKS.filter((check) => check.id !== 'nli-contradiction' && !check.online), []);
  const onlineChecks = useMemo(() => CHECKS.filter((check) => check.online), []);

  // --- S8: looking references up online -----------------------------------
  const [referenceLookup, setReferenceLookup] = usePreference('referenceLookup');
  const changeReferenceLookup = async (on) => {
    await setReferenceLookup(on);
    if (on) {
      notify('References will be checked online from the next time a document is checked.');
      return;
    }
    // Off means off: nothing is asked again, and nothing that was learnt is kept.
    try {
      await clearReferenceCache();
      notify('Online reference check is off, and its saved answers are deleted.');
    } catch {
      notify('Online reference check is off. Its saved answers could not be deleted just now.');
    }
  };

  // --- S7: the on-device model that reads meaning, not just words -----------
  const [nliEnabled, setNliEnabled] = usePreference('nliEnabled');
  const model = useModel(nliEnabled);
  const [nliBytes, setNliBytes] = useState(0);
  useEffect(() => { nliModelBytes().then(setNliBytes).catch(() => setNliBytes(0)); }, [model.state]);

  const switchNli = (on) => {
    setNliEnabled(on);
    if (!on) stopModel();
  };

  const removeNliModel = async () => {
    try {
      if (await removeModel()) {
        setNliBytes(0);
        notify('Language model removed.');
      }
    } catch (error) {
      console.error(error);
      notify('It could not be removed. Try again.');
    }
  };

  // --- real browser storage -------------------------------------------------
  const [storage, setStorage] = useState(null);
  useEffect(() => {
    let alive = true;
    getStorageReport().then((report) => { if (alive) setStorage(report); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const saveName = async (event) => {
    event.preventDefault();
    if (!nameChanged || savingName) return;
    setSavingName(true);
    try {
      await updateProfile({ name: name.trim() });
      notify('Your name is saved.');
    } catch (error) {
      notify(error?.message ?? 'That could not be saved.');
    } finally {
      setSavingName(false);
    }
  };

  const endEverySession = async () => {
    const text = 'You will be signed out of DocuMend on every device, including this one.';
    if (!await ask({ title: 'Sign out everywhere?', text, action: 'Sign out', danger: false })) return;
    try {
      await signOutEverywhere();
      navigate('/login');
    } catch (error) {
      notify(error?.message ?? 'That did not work.');
    }
  };

  /**
   * Closing the account. The local documents are cleared first, on purpose:
   * the server cannot reach them, so if the order were the other way round a
   * failed request would leave a browser full of documents with no account.
   */
  const closeAccount = async () => {
    const sure = await ask({
      title: 'Close your account?',
      text: ['Your account and all your documents in this browser will be erased.', 'This cannot be undone.'],
      word: 'DELETE',
      action: 'Close account',
    });
    if (!sure) return;
    try {
      await wipeAllData();
      await deleteAccount();
      navigate('/');
    } catch (error) {
      notify(error?.message ?? 'The account could not be closed.');
    }
  };

  const clearThisDevice = async () => {
    const sure = await ask({
      title: 'Erase your documents?',
      text: ['All your documents will be erased from this browser. Your account stays.', 'This cannot be undone.'],
      action: 'Erase',
    });
    if (!sure) return;
    await eraseDocuments();
    notify('Your documents were erased from this browser.');
  };

  const toggleCheck = (check) => {
    const mute = !mutedChecks.includes(check.id);
    // From the stored list: the one on screen may not have the last switch in it yet.
    setMutedChecks((muted) => [...muted.filter((id) => id !== check.id), ...(mute ? [check.id] : [])]);
    notify(mute
      ? `The editor will stop flagging "${check.title}".`
      : `"${check.title}" is back on.`);
  };

  const selectNav = (label) => {
    const route = workspaceRoutes?.[label];
    if (route && label !== 'Settings') return navigate(route);
    if (label === 'Dashboard') return navigate('/dashboard');
    setActiveNav(label);
    setMobileSidebar(false);
  };

  const initials = (user?.name ?? 'You')
    .split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase();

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

      <main className={`dash-main set-v2-main ${sidebarCollapsed ? 'is-wide' : ''}`}>
        <WorkspaceHeader onAnnounce={notify} />

        <div className="set-v2-wrapper">
          <header className="set-v2-hero">
            <div className="set-v2-hero-copy">
              <div className="set-v2-pill-tag">
                <Sliders size={13} className="set-v2-tag-icon" />
                <span>Settings</span>
              </div>
              <h1>Account and preferences</h1>
              <p>
                Manage your account, document types and writing checks.
              </p>
            </div>
          </header>

          <div className="set-v2-tabs-dock" role="tablist">
            {[
              { id: 'account', icon: User, label: 'Account' },
              { id: 'templates', icon: Layers, label: 'Document types' },
              { id: 'checks', icon: Cpu, label: 'Checks & storage' },
            ].map(({ id, icon: Icon, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeTab === id}
                className={`set-v2-tab-item ${activeTab === id ? 'is-active' : ''}`}
                onClick={() => setActiveTab(id)}
              >
                <Icon size={15} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {/* ================================================== TAB 1: ACCOUNT */}
          {activeTab === 'account' && (
            <div className="set-v2-panel set-v2-fade-in">
              <EncryptedSyncCard />
              <ReceiveSharesCard />
              <ActivityCard />
              <div className="set-v2-card-glass">
                <div className="set-v2-profile-card">
                  <div className="set-v2-avatar-badge">
                    <span>{initials || 'YOU'}</span>
                    <div className="set-v2-avatar-status" title="Signed in" />
                  </div>
                  <div className="set-v2-profile-info">
                    <div className="set-v2-profile-title">
                      <h2>{user?.name ?? 'Your account'}</h2>
                      <span className="set-v2-badge-verified">
                        <CheckCircle2 size={12} /> {tier.charAt(0) + tier.slice(1).toLowerCase()} plan
                      </span>
                    </div>
                    <div className="set-v2-avatar-actions">
                      <span className="set-v2-avatar-limits">
                        {user?.createdAt
                          ? `With DocuMend since ${new Date(user.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`
                          : 'Signed in on this device'}
                      </span>
                    </div>
                  </div>
                </div>

                <form className="set-v2-form" onSubmit={saveName}>
                  <div className="set-v2-input-field">
                    <label htmlFor="set-name">Your name</label>
                    <div className="set-v2-input-shell">
                      <input
                        id="set-name"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        placeholder="The name shown around the app"
                        maxLength={80}
                      />
                    </div>
                  </div>

                  <div className="set-v2-input-field set-v2-mt-20">
                    <label htmlFor="set-email">Email address</label>
                    <div className="set-v2-input-shell">
                      <input id="set-email" type="email" value={user?.email ?? ''} readOnly disabled />
                    </div>
                    <p className="set-v2-field-note">
                      The email address cannot be changed yet.
                    </p>
                  </div>

                  <div className="set-v2-form-submit">
                    <button type="submit" className="set-v2-save-btn" disabled={!nameChanged || savingName}>
                      <Save size={15} />
                      <span>{savingName ? 'Saving…' : 'Save your name'}</span>
                    </button>
                  </div>
                </form>

                <div className="set-v2-security-section">
                  <div className="set-v2-action-strip">
                    <div className="set-v2-strip-copy">
                      <div className="set-v2-strip-title">
                        <KeyRound size={16} className="set-v2-accent-icon" />
                        <strong>{hasPassword ? 'Change your password' : 'Choose a password'}</strong>
                      </div>
                      <p>
                        {hasPassword
                          ? 'Signs you out on your other devices.'
                          : 'Adds a second way to sign in.'}
                      </p>
                    </div>
                    <button type="button" className="set-v2-secondary-btn" onClick={() => navigate('/set-password')}>
                      {hasPassword ? 'Change' : 'Set one'} <ArrowRight size={13} />
                    </button>
                  </div>

                  <div className="set-v2-action-strip">
                    <div className="set-v2-strip-copy">
                      <div className="set-v2-strip-title">
                        <Sparkles size={16} className="set-v2-accent-icon" />
                        <strong>Your plan</strong>
                      </div>
                      <p>You are on the {tier.toLowerCase()} plan.</p>
                    </div>
                    <button type="button" className="set-v2-secondary-btn" onClick={() => navigate('/pricing')}>
                      See plans <ArrowRight size={13} />
                    </button>
                  </div>

                  <div className="set-v2-action-strip">
                    <div className="set-v2-strip-copy">
                      <div className="set-v2-strip-title">
                        <LogOut size={16} className="set-v2-accent-icon" />
                        <strong>Sign out everywhere</strong>
                      </div>
                      <p>Signs you out on every device, including this one.</p>
                    </div>
                    <button type="button" className="set-v2-secondary-btn" onClick={endEverySession}>
                      Sign out everywhere
                    </button>
                  </div>

                  <div className="set-v2-action-strip set-v2-danger-strip">
                    <div className="set-v2-strip-copy">
                      <div className="set-v2-strip-title">
                        <Database size={16} className="set-v2-danger-icon" />
                        <strong className="set-v2-danger-text">Erase your documents in this browser</strong>
                      </div>
                      <p>
                        Your account and document list stay. This cannot be undone{storage?.usage ? ` (${formatBytes(storage.usage)} stored)` : ''}.
                      </p>
                    </div>
                    <button type="button" className="set-v2-danger-btn" onClick={clearThisDevice}>
                      <Trash2 size={14} /> <span>Erase</span>
                    </button>
                  </div>

                  <div className="set-v2-action-strip set-v2-danger-strip">
                    <div className="set-v2-strip-copy">
                      <div className="set-v2-strip-title">
                        <AlertTriangle size={16} className="set-v2-danger-icon" />
                        <strong className="set-v2-danger-text">Close your account</strong>
                      </div>
                      <p>Erases the account, the document list on the server, and all your documents in this browser.</p>
                    </div>
                    <button type="button" className="set-v2-danger-btn" onClick={closeAccount}>
                      <Trash2 size={14} /> <span>Close account</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ============================================ TAB 2: DOCUMENT TYPES */}
          {activeTab === 'templates' && (
            <div className="set-v2-panel set-v2-fade-in">
              <div className="set-v2-template-layout">
                <div className="set-v2-blueprints-column">
                  <div className="set-v2-section-heading">
                    <h2>Default document type</h2>
                    <p>
                      New documents start as this type. You can change it when you create one.
                    </p>
                  </div>

                  <div className="set-v2-bp-grid">
                    {KINDS.map((entry) => {
                      const selected = defaultKind === entry.name;
                      const sections = sectionsFor(entry.key);
                      return (
                        <div
                          key={entry.key}
                          className={`set-v2-bp-card ${selected ? 'is-selected' : ''}`}
                          onClick={() => setDefaultKind(entry.name)}
                        >
                          <div className="set-v2-bp-top">
                            <span className="set-v2-bp-badge">
                              {sections.length ? `${sections.length} sections` : 'No template'}
                            </span>
                            {selected && (
                              <span className="set-v2-selected-indicator">
                                <Check size={12} strokeWidth={3} /> Default
                              </span>
                            )}
                          </div>

                          <h3>{entry.name}</h3>
                          <p>{entry.blurb}</p>

                          <div className="set-v2-bp-tags">
                            {sections.slice(0, 4).map(([sectionName]) => (
                              <span key={sectionName} className="set-v2-bp-tag-pill">{sectionName}</span>
                            ))}
                            {sections.length > 4 && (
                              <span className="set-v2-bp-tag-pill">+{sections.length - 4} more</span>
                            )}
                          </div>

                          <button
                            type="button"
                            className={`set-v2-bp-use-btn ${selected ? 'is-active-btn' : ''}`}
                            onClick={(event) => { event.stopPropagation(); setDefaultKind(entry.name); }}
                          >
                            <span>{selected ? 'Default for new documents' : 'Make this the default'}</span>
                            <ArrowRight size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <aside className="set-v2-specs-aside" aria-label="Sections in this document type">
                  <div className="set-v2-specs-card">
                    <div className="set-v2-specs-head">
                      <div className="set-v2-specs-kicker">
                        <FileCheck size={14} />
                        <span>What it looks for</span>
                      </div>
                      <h3>{activeKind.name}</h3>
                    </div>

                    <div className="set-v2-specs-tree">
                      {sectionsFor(activeKind.key).length === 0 ? (
                        <p className="set-v2-field-note">
                          No template, so no heading is ever reported as missing. Wording,
                          figures and repetition are still checked.
                        </p>
                      ) : (
                        sectionsFor(activeKind.key).map(([sectionName, keywords]) => (
                          <div key={sectionName} className="set-v2-tree-node">
                            <div className="set-v2-node-title">
                              <span className="set-v2-node-bullet" />
                              <strong>{sectionName}</strong>
                            </div>
                            {/* These are the words a heading may use and still
                                count as this section — the engine's own list. */}
                            <div className="set-v2-node-sublist">
                              <div className="set-v2-subnode">
                                <span>↳</span> also accepts: {keywords.join(', ')}
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="set-v2-specs-footer-callout">
                      <ShieldCheck size={16} className="set-v2-accent-gold" />
                      <p>
                        This list is read straight from the engine, so what you see here is
                        exactly what your draft is measured against.
                      </p>
                    </div>
                  </div>
                </aside>
              </div>
            </div>
          )}

          {/* ========================================== TAB 3: CHECKS & STORAGE */}
          {activeTab === 'checks' && (
            <div className="set-v2-panel set-v2-fade-in">
              <div className="set-v2-diag-layout">
                <div className="set-v2-card-glass set-v2-mb-24">
                  <div className="set-v2-diag-head">
                    <div className="set-v2-diag-title-wrap">
                      <Database size={18} className="set-v2-accent-icon" />
                      <div>
                        <h2>Storage in this browser</h2>
                        <p>Space used by DocuMend on this device.</p>
                      </div>
                    </div>
                    <span className="set-v2-quota-pill">
                      {storage?.quota
                        ? `${formatBytes(storage.usage)} of ${formatBytes(storage.quota)} (${formatPercent(storage.percent)})`
                        : 'Measuring…'}
                    </span>
                  </div>

                  <div className="set-v2-meter-box">
                    <div className="set-v2-meter-track">
                      <div
                        className="set-v2-seg-snap"
                        style={{ width: `${Math.min(100, storage?.percent ?? 0)}%` }}
                        title={storage ? formatBytes(storage.usage) : ''}
                      />
                    </div>
                    <div className="set-v2-meter-legend">
                      <div className="set-v2-legend-item">
                        <span className="set-v2-dot set-v2-dot-blue" />
                        <span>Used by DocuMend{storage ? ` (${formatBytes(storage.usage)})` : ''}</span>
                      </div>
                      <div className="set-v2-legend-item">
                        <span className="set-v2-dot set-v2-dot-empty" />
                        <span>
                          Still free
                          {storage?.quota ? ` (${formatBytes(Math.max(0, storage.quota - storage.usage))})` : ''}
                        </span>
                      </div>
                    </div>
                    {storage?.nearlyFull && (
                      <p className="set-v2-field-note">
                        Nearly full. Clear old versions on the Storage page.
                      </p>
                    )}
                  </div>
                </div>

                <div className="set-v2-card-glass">
                  <div className="set-v2-diag-head">
                    <div className="set-v2-diag-title-wrap">
                      <Cpu size={18} className="set-v2-accent-green" />
                      <div>
                        <h2>Writing checks</h2>
                        <p>
                          Choose what the editor looks for. These checks run on this device.
                        </p>
                      </div>
                    </div>
                    <span className="set-v2-badge-verified">
                      <CheckCircle2 size={12} /> {switchableChecks.filter((c) => !mutedChecks.includes(c.id)).length} of {switchableChecks.length} on
                    </span>
                  </div>

                  <div className="set-v2-rules-list">
                    {switchableChecks.map((check) => {
                      const on = !mutedChecks.includes(check.id);
                      return (
                        <div key={check.id} className="set-v2-rule-card">
                          <div className="set-v2-rule-info">
                            <div className="set-v2-rule-title">
                              <strong>{check.title}</strong>
                              <span className={on ? 'set-v2-pill-on' : 'set-v2-pill-off'}>
                                {KIND_LABELS[check.kind]}
                              </span>
                            </div>
                            <p>{check.blurb}</p>
                          </div>
                          <label className="set-v2-switch">
                            <span className="dash-sr">{check.title}</span>
                            <input type="checkbox" checked={on} onChange={() => toggleCheck(check)} />
                            <span className="set-v2-slider" />
                          </label>
                        </div>
                      );
                    })}
                  </div>

                  <div className="set-v2-validation-banner">
                    <ShieldCheck size={16} />
                    <span>
                      Every check above runs inside this browser, in WebAssembly compiled from Rust.
                      No sentence of yours leaves the device to be analysed. The online reference
                      check below is the one exception, and only if you turn it on.
                    </span>
                  </div>
                </div>

                {/* S7 — a separate card, not another row above: turning this on
                    means a real download (tens of megabytes) and a slower,
                    lower-confidence check, so it gets its own explanation
                    rather than looking like an instant switch. */}
                <div className="set-v2-card-glass">
                  <div className="set-v2-diag-head">
                    <div className="set-v2-diag-title-wrap">
                      <Cpu size={18} className="set-v2-accent-icon" />
                      <div>
                        <h2>Contradictions in different words</h2>
                        <p>
                          Uses a small language model (114 MB) that is downloaded once and runs on
                          this device. Slower and less certain than the checks above.
                        </p>
                      </div>
                    </div>
                    <label className="set-v2-switch">
                      <span className="dash-sr">Find contradictions in different words</span>
                      <input type="checkbox" checked={nliEnabled} onChange={(event) => switchNli(event.target.checked)} />
                      <span className="set-v2-slider" />
                    </label>
                  </div>

                  {model.state === 'downloading' && (
                    <div className="set-v2-model-row">
                      <span>Downloading… {model.percent}%</span>
                      <div className="set-v2-meter-track" role="progressbar" aria-label="Language model download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={model.percent}>
                        <div className="set-v2-meter-fill" style={{ width: `${model.percent}%` }} />
                      </div>
                    </div>
                  )}
                  {model.state === 'error' && (
                    <div className="set-v2-model-row">
                      <span role="alert">{model.message}</span>
                      <button type="button" className="set-v2-secondary-btn" onClick={getModel}>Try again</button>
                    </div>
                  )}
                  {(model.state === 'ready' || (model.state === 'none' && !nliEnabled)) && nliBytes > 0 && (
                    <div className="set-v2-model-row">
                      <span>{model.state === 'ready' ? 'Downloaded' : 'Download not finished'} · {formatBytes(nliBytes)}</span>
                      <button type="button" className="set-v2-secondary-btn" onClick={removeNliModel}>
                        <Trash2 size={14} /> Remove
                      </button>
                    </div>
                  )}

                  {nliEnabled && (
                    <>
                      {CHECKS.filter((check) => check.id === 'nli-contradiction').map((check) => {
                        const on = !mutedChecks.includes(check.id);
                        return (
                          <div key={check.id} className="set-v2-rule-card">
                            <div className="set-v2-rule-info">
                              <div className="set-v2-rule-title">
                                <strong>{check.title}</strong>
                                <span className={on ? 'set-v2-pill-on' : 'set-v2-pill-off'}>{KIND_LABELS[check.kind]}</span>
                              </div>
                              <p>{check.blurb}</p>
                            </div>
                            <label className="set-v2-switch">
                              <span className="dash-sr">{check.title}</span>
                              <input type="checkbox" checked={on} onChange={() => toggleCheck(check)} />
                              <span className="set-v2-slider" />
                            </label>
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>

                {/* S8 — its own card, like the model above, because it is the one
                    check that asks a service outside this device. Off by default,
                    and it says exactly what it sends before it is turned on. */}
                <div className="set-v2-card-glass">
                  <div className="set-v2-diag-head">
                    <div className="set-v2-diag-title-wrap">
                      <Globe size={18} className="set-v2-accent-icon" />
                      <div>
                        <h2>Check references online</h2>
                        <p>
                          Looks up each entry in your reference list on CrossRef, and on
                          Semantic Scholar or the DOI registry when CrossRef has nothing, to
                          confirm the source exists and that its year, title and first author
                          match the published record. Off by default: it is the only check
                          that asks a service outside this device.
                        </p>
                      </div>
                    </div>
                    <label className="set-v2-switch">
                      <span className="dash-sr">Turn on the online reference check</span>
                      <input type="checkbox" checked={referenceLookup} onChange={(event) => changeReferenceLookup(event.target.checked)} />
                      <span className="set-v2-slider" />
                    </label>
                  </div>

                  <p className="set-v2-field-note">
                    What is sent, for each reference: its DOI, or else its title and the first
                    author&rsquo;s surname. Never the text of your document, and nothing goes
                    through DocuMend&rsquo;s server. Answers are kept in this browser so a reference
                    is only looked up once; turning this off deletes them.
                  </p>

                  {referenceLookup && onlineChecks.map((check) => {
                    const on = !mutedChecks.includes(check.id);
                    return (
                      <div key={check.id} className="set-v2-rule-card">
                        <div className="set-v2-rule-info">
                          <div className="set-v2-rule-title">
                            <strong>{check.title}</strong>
                            <span className={on ? 'set-v2-pill-on' : 'set-v2-pill-off'}>{KIND_LABELS[check.kind]}</span>
                          </div>
                          <p>{check.blurb}</p>
                        </div>
                        <label className="set-v2-switch">
                          <span className="dash-sr">{check.title}</span>
                          <input type="checkbox" checked={on} onChange={() => toggleCheck(check)} />
                          <span className="set-v2-slider" />
                        </label>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* The end of the page, on every tab.
              "Sign out everywhere" further up is a different thing: it revokes
              every session on every machine. This one just closes this one, on
              this computer, and it is the one most people are looking for. The
              dialog it opens really signs out — it revokes the refresh token on
              the server before it sends you home. */}
          <div className="set-v2-signout-foot">
            <div className="set-v2-signout-copy">
              <strong>Finished for now?</strong>
              <p>Signs you out of DocuMend on this computer. Your documents stay in this browser, exactly where they are.</p>
            </div>
            <button type="button" className="set-v2-signout-btn" onClick={() => setModal('logout')}>
              <LogOut size={15} /> <span>Log out</span>
            </button>
          </div>
        </div>
      </main>

      <WorkspaceModal
        mode={modal}
        onClose={() => setModal(null)}
        onSubmit={() => setModal(null)}
        onLogout={() => { setModal(null); navigate('/'); }}
      />

      {toast && (
        <div className="set-v2-toast" role="status" aria-live="polite">
          <Sparkles size={14} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
