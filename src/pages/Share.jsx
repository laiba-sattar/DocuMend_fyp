import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import QRCode from 'qrcode';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  FileKey,
  KeyRound,
  Link2,
  Lock,
  QrCode,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import {
  MobileDrawer,
  MobileTopbar,
  Sidebar,
  WorkspaceModal,
} from '../components/WorkspaceChrome';
import { workspaceRoutes } from '../components/workspace-nav';
import ListName from '../components/ListName';
import SharePeople from '../components/SharePeople';
import { useTheme } from '../components/theme';
import useEscapeKey from '../components/useEscapeKey';
import useToast from '../components/useToast';
import { navigate } from '../router';
import { usePreference } from '../settings/preferences';
import { createDocument, getDocument, listDocuments, updateDocument } from '../storage/documents';
import { getOrCreateKeyPair, importPublicKeyBase64, NO_DOCUMENT, rotateKeyPair } from '../storage/shareKeys';
import { encryptForRecipient, decryptPackage } from '../storage/shareCrypto';
import { sanitizeHtml, wordsInHtml } from '../storage/html';
import { messageFor } from '../storage/atRest';
import { logEvent } from '../storage/auditLog';
import { createHostSession, generateRoomCode, joinSession } from '../share/p2p';
import './share.css';

/** Opens what somebody else sent. Their text is cleaned before anything is done with it. */
async function openPackage(pkg, privateKey) {
  const html = sanitizeHtml(await decryptPackage(pkg, privateKey));
  return { title: String(pkg.title || 'Received document').slice(0, 200), html };
}

export default function Share() {
  // Global Shared Theme Context
  const { darkMode, toggleDarkMode } = useTheme();

  // Workspace Chrome Shell States
  const [activeNav, setActiveNav] = useState('Share Document');
  const [privacyMode, setPrivacyMode] = usePreference('privacyMode');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [modal, setModal] = useState(null);
  const [toast, notify] = useToast(2700);

  // Real documents from IndexedDB, and the one the identity bar's key belongs to.
  const storedDocuments = useLiveQuery(listDocuments, []);
  const documents = storedDocuments ?? [];
  const [activeDocId, setActiveDocId] = useState(() => new URLSearchParams(window.location.search).get('doc'));
  const currentDoc = documents.find((doc) => doc.id === activeDocId) ?? null;
  const keyId = activeDocId ?? NO_DOCUMENT; // nobody needs a document to receive one

  if (!currentDoc && documents.length) setActiveDocId(documents[0].id); // none chosen, or a link to one that is not here

  const [myPublicKey, setMyPublicKey] = useState('');
  const [keyRotated, setKeyRotated] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  useEscapeKey(qrModalOpen, () => setQrModalOpen(false));
  const [qrDataUrl, setQrDataUrl] = useState('');

  // Generates the QR only while the modal is open, and only once the real key
  // is ready — a 2048-bit RSA public key is a few hundred characters, dense
  // but well within what a QR code can hold.
  useEffect(() => {
    if (!qrModalOpen || !myPublicKey) return;
    let alive = true;
    QRCode.toDataURL(myPublicKey, { width: 220, margin: 1 }).then((url) => {
      if (alive) setQrDataUrl(url);
    });
    return () => { alive = false; };
  }, [qrModalOpen, myPublicKey]);

  // Section 1: P2P Bridge State — a real WebRTC connection, set up through a
  // short room code (api/src/routes/signal.js relays only the handshake).
  const [roomCode, setRoomCode] = useState(null);
  const [roomRole, setRoomRole] = useState(null); // 'host' | 'guest'
  const [p2pStatus, setP2pStatus] = useState('idle'); // idle | connecting | connected | disconnected | error
  const [pendingJoinCode, setPendingJoinCode] = useState(null); // from a shared link's ?room=
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [peerPublicKey, setPeerPublicKey] = useState(null);
  const [p2pLinkQr, setP2pLinkQr] = useState('');
  const sessionRef = useRef(null);
  const sendRef = useRef(null);
  // The signaling/data-channel callbacks live for the whole session, so they
  // read this ref rather than closing over activeDocId — a plain closure
  // would keep whatever document was selected the moment "Create Secure Sync
  // Bridge" was clicked, even after the reader picked a different one.
  const keyIdRef = useRef(keyId);
  useEffect(() => { keyIdRef.current = keyId; }, [keyId]);

  // A link with ?room=CODE opens straight to a one-click join prompt, never
  // an automatic connection to whoever sent it.
  useEffect(() => {
    const room = new URLSearchParams(window.location.search).get('room');
    if (room) setPendingJoinCode(room.toUpperCase());
  }, []);

  useEffect(() => () => sessionRef.current?.close(), []);

  const handleP2pMessage = async (message) => {
    if (message.type === 'hello') {
      setPeerPublicKey(await importPublicKeyBase64(message.publicKeyBase64));
      return;
    }
    if (message.type === 'package') {
      try {
        const { privateKey } = await getOrCreateKeyPair(keyIdRef.current);
        const received = await openPackage(message, privateKey);
        setDecrypted({ ...received, source: 'p2p' });
        notify(`Received “${received.title}”.`);
      } catch {
        notify('That document could not be opened. Ask them to send it again.');
      }
    }
  };

  // Both sides announce their real key the moment the channel opens — this is
  // what replaces the old "paste your teammate's public key" field, and it
  // re-announces if the reader switches documents mid-session.
  useEffect(() => {
    if (p2pStatus === 'connected' && myPublicKey) {
      sendRef.current?.({ type: 'hello', publicKeyBase64: myPublicKey });
    }
  }, [p2pStatus, myPublicKey]);

  const handleStartHost = () => {
    const code = generateRoomCode();
    setRoomCode(code);
    setRoomRole('host');
    setP2pStatus('connecting');
    sessionRef.current?.close();
    sendRef.current = null;
    sessionRef.current = createHostSession(code, {
      onStatus: setP2pStatus,
      onConnected: (send) => { sendRef.current = send; },
      onMessage: handleP2pMessage,
      onError: (error) => handleSessionError(error),
    });
  };

  const handleJoin = (code) => {
    const trimmed = code.trim().toUpperCase();
    if (!trimmed) return;
    setRoomCode(trimmed);
    setRoomRole('guest');
    setP2pStatus('connecting');
    setPendingJoinCode(null);
    sessionRef.current?.close();
    sendRef.current = null;
    sessionRef.current = joinSession(trimmed, {
      onStatus: setP2pStatus,
      onConnected: (send) => { sendRef.current = send; },
      onMessage: handleP2pMessage,
      onError: (error) => handleSessionError(error, trimmed),
    });
  };

  const handleEndSession = () => {
    sessionRef.current?.close();
    sessionRef.current = null;
    sendRef.current = null;
    setRoomCode(null);
    setRoomRole(null);
    setP2pStatus('idle');
    setPeerPublicKey(null);
  };

  // Before the two browsers meet, an error leaves nothing to wait for: back to
  // the start, with a joined code still in its box so it can be corrected.
  const handleSessionError = (error, joinedCode) => {
    notify(error.message);
    if (sendRef.current) {
      setP2pStatus('error');
      return;
    }
    handleEndSession();
    if (joinedCode) setJoinCodeInput(joinedCode);
  };

  const handleSendOverP2p = async () => {
    if (!activeDocId || !peerPublicKey || !sendRef.current) return;
    try {
      const doc = await getDocument(activeDocId);
      if (!doc) throw new Error('That document could not be found.');
      const pkg = await encryptForRecipient(doc.content ?? '', peerPublicKey);
      sendRef.current({ type: 'package', title: doc.title, ...pkg });
      logEvent('share', { docId: doc.id, detail: 'room code' });
      notify(`Sent “${doc.title}”.`);
    } catch (error) {
      notify(messageFor(error, 'That document could not be sent.'));
    }
  };

  const p2pLink = roomCode ? `${window.location.origin}${window.location.pathname}?room=${roomCode}` : '';

  useEffect(() => {
    if (!p2pLink) { setP2pLinkQr(''); return; }
    let alive = true;
    QRCode.toDataURL(p2pLink, { width: 180, margin: 1 }).then((url) => { if (alive) setP2pLinkQr(url); });
    return () => { alive = false; };
  }, [p2pLink]);

  // Section 2: Asymmetric Export State
  const [packageName, setPackageName] = useState('');
  const [restrictAccess, setRestrictAccess] = useState(true);
  const [recipientKey, setRecipientKey] = useState('');
  const [isExporting, setIsExporting] = useState(false);

  // Section 3: Import / decrypt state
  const [importFile, setImportFile] = useState(null);
  const [isImporting, setIsImporting] = useState(false);
  const [decrypted, setDecrypted] = useState(null); // { title, html }

  // The active document's real RSA-OAEP keypair, loaded (or generated once) on selection.
  useEffect(() => {
    if (!storedDocuments) return; // still reading: the key of a document may be the one to show
    let alive = true;
    getOrCreateKeyPair(keyId).then(({ publicKeyBase64 }) => {
      if (alive) setMyPublicKey(publicKeyBase64);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only whether the list is there, not what is in it
  }, [keyId, Boolean(storedDocuments)]);

  useEffect(() => {
    if (currentDoc) setPackageName(`${currentDoc.title.replace(/\.[^/.]+$/, '')}.documend_secure_package`);
    // currentDoc is re-derived (a new object) on every render; keying this
    // off its id/title instead means it only resets the field when the
    // selected document actually changes, not on every unrelated re-render,
    // which would otherwise wipe out a name the writer just typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDoc?.id, currentDoc?.title]);

  const handleRegenerateKey = async () => {
    setKeyRotated(true);
    const { publicKeyBase64 } = await rotateKeyPair(keyId);
    setMyPublicKey(publicKeyBase64);
    notify('New key made. Files locked to the old key can no longer be opened.');
    window.setTimeout(() => setKeyRotated(false), 600);
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(p2pLink).then(() => notify('Link copied.'), () => notify('The link could not be copied. Share the code instead.'));
  };

  const handleCopyMyKey = () => {
    navigator.clipboard.writeText(myPublicKey);
    setCopiedKey(true);
    notify('Key copied.');
    window.setTimeout(() => setCopiedKey(false), 2000);
  };

  /**
   * Real hybrid encryption (AES-256-GCM content key, wrapped with the
   * recipient's RSA-OAEP public key — see storage/shareCrypto.js), producing
   * an actual downloadable file. With "Restrict access" off there is no
   * recipient to encrypt for, so the document's own key is used instead —
   * still real encryption, just readable back only by this document's own
   * identity rather than someone else's.
   */
  const handleExportPackage = async (e) => {
    e.preventDefault();
    if (restrictAccess && !recipientKey.trim()) {
      notify('Paste the other person’s document key first.');
      return;
    }
    if (!activeDocId) {
      notify('Choose a document first.');
      return;
    }
    setIsExporting(true);
    try {
      const doc = await getDocument(activeDocId);
      if (!doc) throw new Error('That document could not be found.');
      const targetKeyBase64 = restrictAccess ? recipientKey.trim() : myPublicKey;
      const recipientPublicKey = await importPublicKeyBase64(targetKeyBase64);
      const pkg = await encryptForRecipient(doc.content ?? '', recipientPublicKey);
      const fileName = packageName.endsWith('.documend_secure_package')
        ? packageName
        : `${packageName}.documend_secure_package`;
      const payload = { documendPackage: 1, title: doc.title, createdAt: Date.now(), ...pkg };
      const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
      logEvent('share', { docId: doc.id, detail: 'encrypted file' });
      notify(`Exported “${fileName}”.`);
    } catch (error) {
      notify(messageFor(error, 'That key is not valid. Check it and try again.'));
    } finally {
      setIsExporting(false);
    }
  };

  const handleImportFile = (e) => {
    setImportFile(e.target.files?.[0] ?? null);
    setDecrypted(null);
  };

  /** Opens a .documend_secure_package with the selected document's private key, or the one from before there was a document. */
  const handleDecryptPackage = async (e) => {
    e.preventDefault();
    if (!importFile) return;
    setIsImporting(true);
    try {
      const pkg = JSON.parse(await importFile.text());
      const received = await getOrCreateKeyPair(keyId)
        .then(({ privateKey }) => openPackage(pkg, privateKey))
        .catch(async () => openPackage(pkg, (await getOrCreateKeyPair(NO_DOCUMENT)).privateKey));
      setDecrypted({ ...received, source: 'file' });
      notify('File opened.');
    } catch {
      setDecrypted(null);
      notify('That file could not be opened with this document’s key.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleSaveImported = async () => {
    if (!decrypted) return;
    try {
      const created = await createDocument({ title: decrypted.title, source: 'imported' });
      await updateDocument(created.id, {
        content: decrypted.html,
        wordCount: wordsInHtml(decrypted.html),
        format: 'DOCX',
      });
      logEvent('receive', { docId: created.id, detail: decrypted.source === 'p2p' ? 'room code' : 'encrypted file' });
      notify(`“${decrypted.title}” saved to My documents.`);
      setDecrypted(null);
      setImportFile(null);
      navigate(`/editor?doc=${created.id}`);
    } catch (error) {
      notify(error?.message ?? 'That document could not be saved.');
    }
  };

  const selectNav = (label) => {
    const route = workspaceRoutes?.[label];
    if (route && label !== 'Share Document') {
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
    if (label === 'Storage') return navigate('/storage');

    setActiveNav(label);
    if (label !== 'Share Document') notify(`${label} view selected`);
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

      <main className={`dash-main share-main-area ${sidebarCollapsed ? 'is-wide' : ''}`}>
        <div className="share-ambient-glow share-glow-1" aria-hidden="true" />
        <div className="share-ambient-glow share-glow-2" aria-hidden="true" />

        <div className="share-container">
          {/* Top Page Header */}
          <header className="share-header-hero">
            <div className="share-kicker-pill">
              <KeyRound size={13} />
              <span>Share</span>
            </div>
            <h1>Share a document</h1>
            <p>
              Everything you share is encrypted before it leaves this device.
            </p>
          </header>

          {/* 1. Dynamic Public Key Identity Bar */}
          <section className="share-glass-card share-identity-bar" aria-label="Document to share">
            <div className="share-identity-info">
              <div className="share-doc-pill-select">
                <FileKey size={14} className="share-accent-gold" />
                <select
                  value={activeDocId ?? ''}
                  onChange={(e) => setActiveDocId(e.target.value)}
                  className="share-doc-select"
                  aria-label="Document to share"
                  disabled={!documents.length}
                >
                  <ListName>{currentDoc?.title ?? 'No documents yet'}</ListName>
                  {documents.length === 0 && <option value="">No documents yet</option>}
                  {documents.map((doc) => (
                    <option key={doc.id} value={doc.id}>{doc.title}</option>
                  ))}
                </select>
              </div>

              <div className="share-key-display-group">
                <span className="share-identity-label">
                  <ShieldCheck size={14} className="share-accent-green" />
                  Document key
                </span>
                <code className="share-key-code" title={myPublicKey}>
                  {myPublicKey || '…'}
                </code>
              </div>
            </div>

            <div className="share-identity-actions">
              <button
                type="button"
                className={`share-rotate-key-btn ${keyRotated ? 'is-rotating' : ''}`}
                onClick={handleRegenerateKey}
                title="Make a new key for this document"
              >
                <RefreshCw size={14} />
                <span>New key</span>
              </button>

              <button
                type="button"
                className="share-copy-key-btn"
                onClick={handleCopyMyKey}
                disabled={!myPublicKey}
                title="Copy the document key"
              >
                {copiedKey ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey ? 'Copied' : 'Copy key'}</span>
              </button>

              <button
                type="button"
                className="share-qr-btn"
                onClick={() => setQrModalOpen(true)}
                disabled={!myPublicKey}
                title="Show QR code"
                aria-label="Show QR code"
              >
                <QrCode size={15} />
              </button>
            </div>
          </section>

          {currentDoc && <SharePeople key={currentDoc.id} docId={currentDoc.id} title={currentDoc.title} onNotify={notify} />}

          {/* 2. Direct P2P Link Sharing Card */}
          <section className="share-glass-card share-card-section" aria-label="Send directly">
            <div className="share-section-head">
              <div className="share-icon-bubble share-bubble-green">
                <Users size={20} strokeWidth={2.4} />
              </div>
              <div className="share-section-title-wrap">
                <div className="share-title-flex">
                  <h2>Send directly</h2>
                  <span className="share-live-sync-tag">
                    <Radio size={12} className="share-pulsing-icon" /> Device to device
                  </span>
                </div>
                <p>Send it straight to another open DocuMend with a code or a link.</p>
              </div>
            </div>

            <div className="share-card-body-panel">
              {pendingJoinCode && !roomCode && (
                <div className="share-connected-callout">
                  <Link2 size={16} />
                  <span>Join with code {pendingJoinCode}?</span>
                  <button type="button" className="share-copy-key-btn" onClick={() => handleJoin(pendingJoinCode)}>Join</button>
                  <button type="button" className="share-copy-key-btn" onClick={() => setPendingJoinCode(null)}>Ignore</button>
                </div>
              )}

              {!roomCode && !pendingJoinCode && (
                <>
                  <div className="share-btn-wrapper">
                    <button type="button" className="share-action-primary-btn" onClick={handleStartHost} disabled={!activeDocId}>
                      <Link2 size={16} />
                      <span>Create a code</span>
                    </button>
                  </div>

                  <div className="share-input-block share-mt-14">
                    <label htmlFor="join-code-input">Have a code?</label>
                    <div className="share-green-capsule">
                      <KeyRound size={16} className="share-input-key-icon" />
                      <input
                        id="join-code-input"
                        type="text"
                        value={joinCodeInput}
                        onChange={(e) => setJoinCodeInput(e.target.value)}
                        placeholder="e.g. K7M3QP"
                        maxLength={6}
                        style={{ textTransform: 'uppercase' }}
                      />
                    </div>
                    <div className="share-btn-wrapper share-mt-14">
                      <button
                        type="button"
                        className="share-action-primary-btn"
                        onClick={() => handleJoin(joinCodeInput)}
                        disabled={!joinCodeInput.trim() || !activeDocId}
                      >
                        <Link2 size={16} />
                        <span>Join</span>
                      </button>
                    </div>
                  </div>
                </>
              )}

              {roomCode && (
                <>
                  {roomRole === 'host' && p2pStatus !== 'connected' && (
                    <div className="share-identity-info" style={{ marginBottom: 14 }}>
                      <div className="share-key-display-group">
                        <span className="share-identity-label"><ShieldCheck size={14} className="share-accent-green" /> Room code:</span>
                        <code className="share-key-code">{roomCode}</code>
                      </div>
                      {p2pLinkQr && <img src={p2pLinkQr} width={140} height={140} alt="QR code of the share link" />}
                      <p className="share-qr-hint">Share the code or the link, or let them scan the QR code.</p>
                      <button type="button" className="share-copy-key-btn" onClick={handleCopyLink}><Copy size={14} /><span>Copy link</span></button>
                    </div>
                  )}

                  <div className="share-btn-wrapper">
                    <button type="button" className={`share-action-primary-btn ${p2pStatus === 'connecting' ? 'is-loading' : ''}`} disabled>
                      {p2pStatus === 'connecting' ? (
                        <>
                          <RefreshCw size={15} className="share-spin" />
                          <span>Waiting for the other person…</span>
                        </>
                      ) : p2pStatus === 'connected' ? (
                        <>
                          <CheckCircle2 size={16} />
                          <span>Connected</span>
                        </>
                      ) : (
                        <>
                          <X size={16} />
                          <span>Disconnected</span>
                        </>
                      )}
                    </button>
                  </div>

                  {p2pStatus === 'connected' && (
                    <div className="share-connected-callout">
                      <Wifi size={16} />
                      <span>
                        {peerPublicKey ? 'Connected directly. Ready to send.' : 'Connected directly.'}
                      </span>
                    </div>
                  )}

                  {/* The same `decrypted` state the file-import card below
                      uses — shown here too, right where the reader is
                      already looking, instead of only appearing several
                      cards down the page. */}
                  {decrypted?.source === 'p2p' && (
                    <div className="share-connected-callout">
                      <CheckCircle2 size={16} />
                      <span>Received “{decrypted.title}”</span>
                      <button type="button" className="share-copy-key-btn" onClick={handleSaveImported}>
                        Save as new document
                      </button>
                    </div>
                  )}

                  {p2pStatus === 'connected' && (
                    <div className="share-btn-wrapper share-mt-14">
                      <button
                        type="button"
                        className="share-action-primary-btn"
                        onClick={handleSendOverP2p}
                        disabled={!peerPublicKey || !activeDocId}
                      >
                        <Upload size={16} />
                        <span>Send this document</span>
                      </button>
                    </div>
                  )}

                  <div className="share-btn-wrapper share-mt-14">
                    <button type="button" className="share-copy-key-btn" onClick={handleEndSession}>End session</button>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* 3. Asymmetric File Export Card */}
          <section className="share-glass-card share-card-section" aria-label="Export an encrypted file">
            <div className="share-section-head">
              <div className="share-icon-bubble share-bubble-gold">
                <FileKey size={20} strokeWidth={2.4} />
              </div>
              <div className="share-section-title-wrap">
                <div className="share-title-flex">
                  <h2>Export an encrypted file</h2>
                  <span className="share-rsa-tag">
                    <Lock size={12} /> Encrypted
                  </span>
                </div>
                <p>Save a locked copy that only the person you choose can open.</p>
              </div>
            </div>

            <form className="share-card-body-panel" onSubmit={handleExportPackage}>
              {/* Output File Name */}
              <div className="share-input-block">
                <label htmlFor="package-name-input">File name</label>
                <div className="share-green-capsule share-capsule-file">
                  <FileCheck2 size={16} className="share-input-key-icon" />
                  <input
                    id="package-name-input"
                    type="text"
                    value={packageName}
                    onChange={(e) => setPackageName(e.target.value)}
                  />
                </div>
              </div>

              {/* Checkbox: Restrict to Public Key */}
              <div className="share-toggle-row">
                <label className="share-checkbox-custom">
                  <input
                    type="checkbox"
                    checked={restrictAccess}
                    onChange={(e) => setRestrictAccess(e.target.checked)}
                  />
                  <span className="share-check-square" />
                  <span className="share-checkbox-label">Lock it to one person</span>
                </label>
              </div>

              {/* Recipient Public Key Input */}
              {restrictAccess && (
                <div className="share-input-block share-mt-14 share-fade-in">
                  <label htmlFor="recipient-key-input">Their document key</label>
                  <div className="share-green-capsule">
                    <KeyRound size={16} className="share-input-key-icon" />
                    <input
                      id="recipient-key-input"
                      type="text"
                      value={recipientKey}
                      onChange={(e) => setRecipientKey(e.target.value)}
                      placeholder="Paste their key (starts with MIIB)"
                    />
                  </div>
                </div>
              )}

              <div className="share-btn-wrapper">
                <button
                  type="submit"
                  className={`share-action-primary-btn ${isExporting ? 'is-loading' : ''}`}
                  disabled={isExporting || !activeDocId}
                >
                  {isExporting ? (
                    <>
                      <RefreshCw size={15} className="share-spin" />
                      <span>Encrypting…</span>
                    </>
                  ) : (
                    <>
                      <Download size={16} />
                      <span>Export file</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>

          {/* 4. Import / Decrypt Card */}
          <section className="share-glass-card share-card-section" aria-label="Open an encrypted file">
            <div className="share-section-head">
              <div className="share-icon-bubble share-bubble-green">
                <Upload size={20} strokeWidth={2.4} />
              </div>
              <div className="share-section-title-wrap">
                <div className="share-title-flex">
                  <h2>Open an encrypted file</h2>
                  <span className="share-rsa-tag">
                    <Lock size={12} /> Needs this document’s key
                  </span>
                </div>
                <p>Open a <code>.documend_secure_package</code> file locked to the document chosen above.</p>
              </div>
            </div>

            <form className="share-card-body-panel" onSubmit={handleDecryptPackage}>
              <div className="share-input-block">
                <label htmlFor="import-file-input">File</label>
                <div className="share-green-capsule share-capsule-file">
                  <FileCheck2 size={16} className="share-input-key-icon" />
                  <input
                    id="import-file-input"
                    type="file"
                    accept=".documend_secure_package,application/json"
                    onChange={handleImportFile}
                  />
                </div>
              </div>

              <div className="share-btn-wrapper">
                <button
                  type="submit"
                  className={`share-action-primary-btn ${isImporting ? 'is-loading' : ''}`}
                  disabled={isImporting || !importFile}
                >
                  {isImporting ? (
                    <>
                      <RefreshCw size={15} className="share-spin" />
                      <span>Opening…</span>
                    </>
                  ) : (
                    <>
                      <KeyRound size={16} />
                      <span>Open file</span>
                    </>
                  )}
                </button>
              </div>

              {decrypted?.source === 'file' && (
                <div className="share-connected-callout">
                  <CheckCircle2 size={16} />
                  <span>Opened “{decrypted.title}”</span>
                  <button type="button" className="share-copy-key-btn" onClick={handleSaveImported}>
                    Save as new document
                  </button>
                </div>
              )}
            </form>
          </section>
        </div>
      </main>

      {/* QR Code Identity Modal */}
      {qrModalOpen && (
        <div
          className="share-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQrModalOpen(false);
          }}
        >
          <div className="share-qr-modal" role="dialog" aria-modal="true" aria-labelledby="share-qr-title">
            <div className="share-qr-modal-head">
              <div className="share-qr-title">
                <QrCode size={18} className="share-accent-gold" />
                <h2 id="share-qr-title">Document key</h2>
              </div>
              <button
                type="button"
                className="share-modal-close"
                onClick={() => setQrModalOpen(false)}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>

            <div className="share-qr-card-body">
              <div className="share-qr-matrix-preview">
                {qrDataUrl ? (
                  <img src={qrDataUrl} width={220} height={220} alt={`QR code of ${currentDoc?.title ?? 'this document'}’s key`} />
                ) : (
                  <span className="share-qr-hint">Generating…</span>
                )}
              </div>
              <p className="share-qr-hint">Scan to copy the key for <strong>{currentDoc?.title ?? 'this document'}</strong>.</p>
            </div>

            <div className="share-qr-modal-footer">
              <button
                type="button"
                className="share-btn-done"
                onClick={() => setQrModalOpen(false)}
              >
                Done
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
        <div className="share-toast" role="status" aria-live="polite">
          <Sparkles size={14} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
