import { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  Cloud,
  Cpu,
  Database,
  FileText,
  History,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import {
  MobileDrawer,
  MobileTopbar,
  Sidebar,
  WorkspaceModal,
} from '../components/WorkspaceChrome';
import { workspaceRoutes } from '../components/workspace-nav';
import { useTheme } from '../components/theme';
import useEscapeKey from '../components/useEscapeKey';
import useToast from '../components/useToast';
import { navigate } from '../router';
import { usePreference } from '../settings/preferences';
import {
  formatBytes,
  formatPercent,
  getStorageReport,
  requestPersistentStorage,
  WARN_AT_PERCENT,
} from '../storage/quota';
import { eraseDocuments } from '../storage/atRest';
import { deleteOldAutoVersions } from '../storage/versions';
import { clockTime } from '../storage/format';
import { deleteNliModels, nliModelBytes, nliModelComplete } from '../engine/nliModelCache';
import './storage.css';

export default function Storage() {
  // Global Shared Theme Context
  const { darkMode, toggleDarkMode } = useTheme();

  // Workspace Chrome Shell States
  const [activeNav, setActiveNav] = useState('Storage');
  const [privacyMode, setPrivacyMode] = usePreference('privacyMode');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [modal, setModal] = useState(null);
  const [toast, notify] = useToast(2700);

  // Real numbers from IndexedDB and the browser's Storage API (src/storage/quota.js).
  const [isRefreshing, setIsRefreshing] = useState(true);
  const [report, setReport] = useState(null);
  const [lastCheck, setLastCheck] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);
  useEscapeKey(confirmAction === 'wipe', () => setConfirmAction(null));
  // S7 — bytes the on-device NLI model is using, read from Cache Storage
  // rather than the Dexie-based report above (see engine/nliModelCache.js).
  const [nliBytes, setNliBytes] = useState(0);
  const [nliReady, setNliReady] = useState(false);
  const refreshNliBytes = () => {
    nliModelBytes().then(setNliBytes).catch(() => setNliBytes(0));
    nliModelComplete().then(setNliReady).catch(() => setNliReady(false));
  };
  useEffect(() => { refreshNliBytes(); }, []);

  const measure = useCallback(() => getStorageReport()
    .then((found) => {
      setReport(found);
      setLastCheck(Date.now());
    })
    .catch((error) => {
      console.error(error);
      notify('Storage could not be measured in this browser.');
    })
    .finally(() => setIsRefreshing(false)), [notify]);

  useEffect(() => { measure(); }, [measure]);

  const runStorageDiagnostics = () => {
    setIsRefreshing(true);
    measure();
  };

  // Bar widths are a share of the browser quota; tiny non-zero parts stay visible.
  const share = (bytes) => {
    if (!report?.quota || !bytes) return 0;
    return Math.max(0.6, Math.min(100, (bytes / report.quota) * 100));
  };
  const usedPercentage = report?.percent ?? 0;
  const nearlyFull = usedPercentage >= WARN_AT_PERCENT;

  // Counted, not assumed: text is encrypted here only once a sync password is
  // set and the vault has been opened in this browser.
  const encryptedHere = (() => {
    if (!report?.textCount) return { value: '–', note: 'No text stored yet' };
    if (!report.sealedCount) return { value: 'Off', note: 'Set a sync password in Settings to turn it on' };
    if (report.sealedCount < report.textCount) {
      return { value: `${report.sealedCount} of ${report.textCount}`, note: 'The rest follows after you unlock' };
    }
    return { value: 'On', note: `All ${report.textCount} documents and versions, AES-256` };
  })();

  const handleProtect = async () => {
    const granted = await requestPersistentStorage();
    notify(granted
      ? 'Protection is on.'
      : 'The browser did not allow it yet. Try again later.');
    runStorageDiagnostics();
  };

  const handleRunAction = async (actionId) => {
    setConfirmAction(null);
    try {
      if (actionId === 'cache') {
        const removed = await deleteOldAutoVersions(30 * 24 * 60 * 60 * 1000);
        notify(removed
          ? `${removed} old auto-saved ${removed === 1 ? 'version' : 'versions'} removed. Named snapshots were kept.`
          : 'Nothing to clear: there are no auto-saved versions older than 30 days.');
        runStorageDiagnostics();
      } else if (actionId === 'wipe') {
        await eraseDocuments();
        notify('Your documents were erased from this browser.');
        window.setTimeout(() => window.location.reload(), 800);
      } else if (actionId === 'nli-model') {
        await deleteNliModels();
        notify('Language model deleted.');
        refreshNliBytes();
      }
    } catch (error) {
      console.error(error);
      notify('That did not work. Close other DocuMend tabs and try again.');
    }
  };

  const selectNav = (label) => {
    const route = workspaceRoutes?.[label];
    if (route && label !== 'Storage') {
      navigate(route);
      return;
    }
    if (label === 'Dashboard') return navigate('/dashboard');
    if (label === 'Editor') return navigate('/editor');
    if (label === 'Subscription' || label === 'Pricing') return navigate('/pricing');
    if (label === 'Version history') return navigate('/version');
    if (label === 'Features') return navigate('/features');
    if (label === 'Settings') return navigate('/settings');
    if (label === 'Help and Guide') return navigate('/help');
    if (label === 'Share Document') return navigate('/share');

    setActiveNav(label);
    if (label !== 'Storage') notify(`${label} view selected`);
    setMobileSidebar(false);
  };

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
          notify(`Privacy mode ${privacyMode ? 'paused' : 'enabled'}`);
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

      <main className={`dash-main stor-main-area ${sidebarCollapsed ? 'is-wide' : ''}`}>
        <div className="stor-ambient-glow stor-glow-1" aria-hidden="true" />
        <div className="stor-ambient-glow stor-glow-2" aria-hidden="true" />

        <div className="stor-container">
          {/* Top Page Banner */}
          <header className="stor-header-bar">
            <div>
              <div className="stor-pill-tag">
                <Database size={13} />
                <span>Storage</span>
              </div>
              <h1>Storage on this device</h1>
              <p>
                See what takes up space and clear what you no longer need.
              </p>
            </div>

            <div className="stor-header-actions">
              <button
                type="button"
                className="stor-action-capsule-btn"
                onClick={() => navigate('/create-document')}
                title="Create a new document"
              >
                <Plus size={15} />
                <span>New document</span>
              </button>

              <button
                type="button"
                className={`stor-refresh-btn ${isRefreshing ? 'is-rotating' : ''}`}
                onClick={runStorageDiagnostics}
                title="Refresh"
              >
                <RefreshCw size={15} />
                <span>{isRefreshing ? 'Refreshing…' : 'Refresh'}</span>
              </button>
            </div>
          </header>

          {/* 1. Primary Dynamic Multi-Color Storage Meter Card */}
          <section className="stor-glass-card stor-meter-card" aria-label="Storage Usage Overview">
            <div className="stor-meter-top">
              <div className="stor-used-headline">
                <span className="stor-pct-number">{formatPercent(usedPercentage)}</span>
                <div className="stor-used-text">
                  <strong>used — {formatBytes(report?.usage)} of {report?.quota ? formatBytes(report.quota) : 'unknown'}</strong>
                  <small>Available to DocuMend in this browser</small>
                </div>
              </div>

              <div className={`stor-status-badge ${nearlyFull ? 'is-warning' : 'is-healthy'}`}>
                <span className="stor-pulsing-dot" />
                <span>{nearlyFull ? 'Almost full: clear old versions below' : 'Plenty of space'}</span>
              </div>
            </div>

            {/* Segmented Dynamic Track */}
            <div className="stor-dynamic-track">
              <div
                className="stor-track-seg stor-seg-green"
                style={{ width: `${isRefreshing ? 0 : share(report?.documentsBytes)}%` }}
                title={`Documents: ${formatBytes(report?.documentsBytes)}`}
              />
              <div
                className="stor-track-seg stor-seg-gold"
                style={{ width: `${isRefreshing ? 0 : share(report?.versionsBytes)}%` }}
                title={`Versions: ${formatBytes(report?.versionsBytes)}`}
              />
              <div
                className="stor-track-seg stor-seg-blue"
                style={{ width: `${isRefreshing ? 0 : share(report?.otherBytes)}%` }}
                title={`Other app data: ${formatBytes(report?.otherBytes)}`}
              />
            </div>

            {/* Legend Labels with Values */}
            <div className="stor-legend-row">
              <div className="stor-legend-chip">
                <span className="stor-legend-dot stor-dot-green" />
                <span>Documents ({formatBytes(report?.documentsBytes)})</span>
              </div>
              <div className="stor-legend-chip">
                <span className="stor-legend-dot stor-dot-gold" />
                <span>Versions ({formatBytes(report?.versionsBytes)})</span>
              </div>
              <div className="stor-legend-chip">
                <span className="stor-legend-dot stor-dot-blue" />
                <span>Other app data ({formatBytes(report?.otherBytes)})</span>
              </div>
            </div>
          </section>

          {/* 2. Top-Level Metric Stats Grid */}
          <section className="stor-metrics-grid" aria-label="Storage Metrics">
            <button type="button" className="stor-stat-box" onClick={() => navigate('/documents')}>
              <span className="stor-stat-icon stor-icon-green">
                <FileText size={18} />
              </span>
              <strong className="stor-stat-value">{report?.documentCount ?? '–'}</strong>
              <span className="stor-stat-label">Documents</span>
              <small>Open My documents</small>
            </button>

            <button type="button" className="stor-stat-box" onClick={() => navigate('/version')}>
              <span className="stor-stat-icon stor-icon-gold">
                <History size={18} />
              </span>
              <strong className="stor-stat-value">{report?.versionCount ?? '–'}</strong>
              <span className="stor-stat-label">Saved versions</span>
              <small>Open Version history</small>
            </button>

            <button type="button" className="stor-stat-box" onClick={() => navigate('/settings')}>
              <span className="stor-stat-icon stor-icon-blue">
                <Lock size={18} />
              </span>
              <strong className="stor-stat-value">{encryptedHere.value}</strong>
              <span className="stor-stat-label">Encryption</span>
              <small>{encryptedHere.note}</small>
            </button>

            <button type="button" className="stor-stat-box" onClick={report?.persisted ? undefined : handleProtect} style={{ cursor: report?.persisted ? 'default' : 'pointer' }}>
              <span className="stor-stat-icon stor-icon-teal">
                <Cloud size={18} />
              </span>
              <strong className="stor-stat-value">{report?.persisted ? 'Protected' : 'Not yet'}</strong>
              <span className="stor-stat-label">Kept when disk is low</span>
              <small>{report?.persisted ? `Last check ${lastCheck ? clockTime(lastCheck) : '–'}` : 'Turn on protection'}</small>
            </button>
          </section>

          {/* 3. Deep Breakdown Cards Grid */}
          <section className="stor-breakdown-grid" aria-label="Component Storage Breakdown">
            <div className="stor-breakdown-card">
              <div className="stor-bd-header">
                <div className="stor-bd-title">
                  <FileText size={16} className="stor-color-green" />
                  <h2>Documents</h2>
                </div>
                <span className="stor-bd-size">{formatBytes(report?.documentsBytes)}</span>
              </div>
              <p>The text of your documents.</p>
              <div className="stor-bd-mini-bar">
                <div className="stor-bd-fill stor-bg-green" style={{ width: `${report?.usage ? Math.min(100, (report.documentsBytes / report.usage) * 100) : 0}%` }} />
              </div>
              <span className="stor-bd-meta">{report?.documentCount ?? 0} {report?.documentCount === 1 ? 'document' : 'documents'}</span>
            </div>

            <div className="stor-breakdown-card">
              <div className="stor-bd-header">
                <div className="stor-bd-title">
                  <History size={16} className="stor-color-gold" />
                  <h2>Saved versions</h2>
                </div>
                <span className="stor-bd-size">{formatBytes(report?.versionsBytes)}</span>
              </div>
              <p>Automatic saves and named snapshots.</p>
              <div className="stor-bd-mini-bar">
                <div className="stor-bd-fill stor-bg-gold" style={{ width: `${report?.usage ? Math.min(100, (report.versionsBytes / report.usage) * 100) : 0}%` }} />
              </div>
              <span className="stor-bd-meta">{report?.autoVersionCount ?? 0} auto-saved · {(report?.versionCount ?? 0) - (report?.autoVersionCount ?? 0)} named</span>
            </div>

            <div className="stor-breakdown-card">
              <div className="stor-bd-header">
                <div className="stor-bd-title">
                  <Cpu size={16} className="stor-color-purple" />
                  <h2>Language model</h2>
                </div>
                <span className="stor-bd-size">{formatBytes(nliBytes)}</span>
              </div>
              <p>Finds contradictions written in different words.</p>
              <div className="stor-bd-mini-bar">
                <div className="stor-bd-fill stor-bg-purple" style={{ width: `${report?.usage ? Math.min(100, (nliBytes / report.usage) * 100) : 0}%` }} />
              </div>
              <span className="stor-bd-meta">
                {nliReady ? 'Downloaded.' : nliBytes ? 'Download not finished.' : 'Not downloaded.'}
              </span>
            </div>
          </section>

          {/* 4. Storage Maintenance & Action Table */}
          <section className="stor-glass-card stor-management-section" aria-label="Storage Management Utilities">
            <div className="stor-mgmt-header">
              <div>
                <h2>Free up space</h2>
                <p>Remove old versions, or erase everything in this browser.</p>
              </div>
            </div>

            <div className="stor-table-container">
              <table className="stor-action-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Frees up</th>
                    <th>Effect</th>
                    <th className="stor-th-action"><span className="dash-sr">Run</span></th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <div className="stor-action-cell">
                        <strong>Clear old automatic saves</strong>
                        <span>Older than 30 days. Named snapshots are kept.</span>
                      </div>
                    </td>
                    <td>
                      <span className="stor-frees-tag">Varies</span>
                    </td>
                    <td>
                      <span className="stor-risk-pill stor-risk-safe">
                        <CheckCircle2 size={12} /> Safe
                      </span>
                    </td>
                    <td className="stor-td-action">
                      <button
                        type="button"
                        className="stor-run-action-btn stor-btn-green"
                        onClick={() => handleRunAction('cache')}
                        aria-label="Clear old automatic saves"
                      >
                        Clear
                      </button>
                    </td>
                  </tr>

                  {nliBytes > 0 && (
                    <tr>
                      <td>
                        <div className="stor-action-cell">
                          <strong>Delete the language model</strong>
                          <span>Downloads again if you turn it back on in Settings.</span>
                        </div>
                      </td>
                      <td>
                        <span className="stor-frees-tag">{formatBytes(nliBytes)}</span>
                      </td>
                      <td>
                        <span className="stor-risk-pill stor-risk-safe">
                          <CheckCircle2 size={12} /> Safe
                        </span>
                      </td>
                      <td className="stor-td-action">
                        <button
                          type="button"
                          className="stor-run-action-btn stor-btn-green"
                          onClick={() => handleRunAction('nli-model')}
                          aria-label="Delete the language model"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  )}

                  <tr>
                    <td>
                      <div className="stor-action-cell">
                        <strong>Erase everything in this browser</strong>
                        <span>All your documents, saved versions and keys.</span>
                      </div>
                    </td>
                    <td>
                      <span className="stor-frees-tag stor-frees-danger">{formatBytes(report?.usage)}</span>
                    </td>
                    <td>
                      <span className="stor-risk-pill stor-risk-danger">
                        <AlertOctagon size={12} /> Permanent
                      </span>
                    </td>
                    <td className="stor-td-action">
                      <button
                        type="button"
                        className="stor-run-action-btn stor-btn-danger"
                        onClick={() => setConfirmAction('wipe')}
                        aria-label="Erase everything in this browser"
                      >
                        Erase
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </main>

      {/* Confirmation Dialog Modal */}
      {confirmAction === 'wipe' && (
        <div className="stor-modal-backdrop" role="presentation">
          <div className="stor-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="stor-erase-title">
            <div className="stor-dialog-head">
              <div className="stor-dialog-icon-danger">
                <AlertOctagon size={24} />
              </div>
              <div>
                <h2 id="stor-erase-title">Erase everything in this browser?</h2>
                <p>
                  This permanently deletes <strong>{report?.documentCount ?? 0} {report?.documentCount === 1 ? 'document' : 'documents'}</strong> and
                  all saved versions from this browser. This cannot be undone.
                </p>
              </div>
            </div>
            <div className="stor-dialog-actions">
              <button
                type="button"
                className="stor-btn-quiet"
                onClick={() => setConfirmAction(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="stor-btn-danger-confirm"
                onClick={() => handleRunAction('wipe')}
              >
                Erase everything
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Workspace Dialog Modal */}
      <WorkspaceModal
        mode={modal}
        onClose={() => setModal(null)}
        onSubmit={() => setModal(null)}
        onLogout={() => {
          setModal(null);
          navigate('/');
        }}
      />

      {/* Dynamic Toast Feedback */}
      {toast && (
        <div className="stor-toast" role="status" aria-live="polite">
          <Sparkles size={14} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}