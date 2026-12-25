/**
 * useEngine.js — connects the editor to the analysis engine.
 *
 * The hook owns the Web Worker, asks it for a new analysis about a second
 * after typing stops, paints the highlights on the page and hands the page a
 * plain list of issues to show in the review panel.
 *
 *   const engine = useEngine(editor, { enabled: heatmapOn, docId: selectedId, kind: 'Thesis', style: 'APA' });
 *   engine.status     // 'starting' | 'ready' | 'off'
 *   engine.issues     // [{ id, kind, title, message, severity, location, repairs… }] — for the review panel
 *   engine.allIssues  // the same, plus a misspelled word — for the hover card, which needs every id
 *   engine.applyRepair(issue, repair)
 *   engine.goToIssue(issue)
 *   engine.ignoreIssue(issue)
 *
 * S7 — the on-device NLI model, when the reader has switched it on in
 * Settings (`nliEnabled` preference): it answers well after the checks
 * above, for the same request, and its issues are folded into `issues` /
 * `allIssues` once they arrive. `engine.nliStatus` ('off'|'loading'|'ready'|
 * 'error'), `engine.nliChecking` (true while this request's NLI pass is
 * still running), `engine.nliProgress` and `engine.nliErrorMessage` are for
 * showing that separately.
 *
 * S8 — looking references up online, when the reader has switched on
 * "Check references online" in Settings (`referenceLookup` preference). Its
 * issues are folded in the same way; `engine.refCheck` is
 * { state, summary } for the status line ('waiting' | 'checking' | 'done' |
 * 'offline' | 'busy' | 'error'), or null while it is off. With `online: false`
 * it stays off: the switch speaks for the reader's own documents, not for one
 * that somebody shared with them.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildTextMap, highlightClass, serializeOutline, toRange } from './textmap';
import { checkIdOf } from './checks';
import { usePreference } from '../settings/preferences';

/** How long to wait after the last keystroke before analysing again. */
const IDLE_MS = 1200;

export function useEngine(editor, { enabled = true, docId = null, loads = 0, kind = 'Other', style = '', online = true } = {}) {
  const [status, setStatus] = useState('starting');
  // Why the engine is off, or why it fell back to JavaScript. Shown to the reader.
  const [engineReason, setEngineReason] = useState('');
  // Checks the reader switched off on the Settings page.
  const [mutedChecks] = usePreference('mutedChecks');
  // Whether the on-device NLI model (S7) is turned on in Settings.
  const [nliEnabled] = usePreference('nliEnabled');
  const [engineName, setEngineName] = useState(null);
  const [issues, setIssues] = useState([]);
  const [stats, setStats] = useState(null);
  const [lastRunMs, setLastRunMs] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [dismissed, setDismissed] = useState({});
  const [outline, setOutline] = useState([]); // the document's headings
  // S7 — separate from `issues`: it answers well after the deterministic
  // result, for the same request, and must never delay or replace it.
  const [nliStatus, setNliStatus] = useState('off'); // 'off' | 'loading' | 'ready' | 'error'
  const [nliProgress, setNliProgress] = useState(null);
  const [nliErrorMessage, setNliErrorMessage] = useState('');
  const [nliIssues, setNliIssues] = useState([]);
  const [nliRequestId, setNliRequestId] = useState(null); // which analysis `nliIssues` belongs to
  // A render-safe mirror of requestRef.current (see below) — reading a ref
  // during render is what requestRef itself is for internally, but a value
  // rendered on screen (nliChecking) needs a state React knows to react to.
  const [currentRequestId, setCurrentRequestId] = useState(0);
  // S8 — whether "Check references online" is on, and its latest answer.
  // `docId` is the document that answer was for, so a late answer about the
  // previous document is never shown on this one.
  const [lookupSwitch] = usePreference('referenceLookup');
  const referenceLookup = lookupSwitch && online;
  const [refCheck, setRefCheck] = useState({ docId: null, state: 'waiting', issues: [], summary: null });

  const workerRef = useRef(null);
  const timerRef = useRef(0);
  const requestRef = useRef(0);
  const analysisRef = useRef(null); // { doc, map } the current issues belong to
  const docIdRef = useRef(docId); // the open document, for the worker's callbacks
  const requestDocRef = useRef(docId); // the document the newest analysis was for

  // ---- the worker ----------------------------------------------------------
  useEffect(() => {
    let worker;
    try {
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    } catch (error) {
      console.error('The analysis engine could not start', error);
      // oxlint-disable-next-line react/set-state-in-effect -- the reader has to be told, and there is no worker to report it
      setEngineReason(error?.message ?? String(error));
      setStatus('off');
      return undefined;
    }
    workerRef.current = worker;
    worker.onmessage = (event) => {
      const message = event.data || {};
      if (message.type === 'ready') {
        setEngineName(message.engine);
        // The worker says why it fell back to JavaScript; without this the
        // reason was thrown away and a silent fallback looked like a failure.
        if (message.reason) {
          setEngineReason(message.reason);
          console.info('[engine] WebAssembly did not load, using JavaScript:', message.reason);
        }
        setStatus('ready');
        return;
      }
      if (message.type === 'result') {
        if (message.id !== requestRef.current) return; // an older answer; a newer one is coming
        setAnalyzing(false);
        setIssues(message.issues);
        setStats(message.stats);
        setLastRunMs(message.ms);
        return;
      }
      if (message.type === 'error') {
        setAnalyzing(false);
        console.error('Analysis failed:', message.message);
        return;
      }
      // ---- S7: the on-device NLI pass, separate from the result above ----
      if (message.type === 'nli-status') {
        setNliStatus(message.state);
        setNliProgress(message.state === 'loading' ? (message.progress ?? null) : null);
        // The library's own words ("network error", "Failed to fetch") mean nothing to a writer.
        if (message.state === 'error') {
          setNliErrorMessage(/network|fetch|load failed|offline|timed? ?out/i.test(message.message ?? '')
            ? 'The language model could not be downloaded. Check your connection and try again.'
            : 'The language model could not be loaded.');
        }
        return;
      }
      if (message.type === 'nli-result') {
        if (message.id !== requestRef.current) return; // superseded by a newer analysis
        setNliIssues(message.issues);
        setNliRequestId(message.id);
        return;
      }
      // ---- S8: the online reference check, also separate -----------------
      if (message.type === 'refcheck-result') {
        if (message.id !== requestRef.current) return; // superseded by a newer analysis
        if (message.state === 'error') console.error('[references] online check failed:', message.message);
        setRefCheck({
          docId: requestDocRef.current,
          state: message.state ?? 'done',
          issues: message.issues ?? [],
          summary: message.summary ?? null,
        });
      }
    };
    worker.onerror = (event) => {
      const why = event?.message || 'the engine thread stopped before it could start';
      console.error('The analysis engine stopped:', why, event);
      setEngineReason(why);
      setStatus('off');
      setAnalyzing(false);
    };
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // ---- S7: turning the on-device NLI model on or off -----------------------
  useEffect(() => {
    const worker = workerRef.current;
    if (!worker || status !== 'ready') return;
    worker.postMessage({ type: nliEnabled ? 'enable-nli' : 'disable-nli' });
  }, [nliEnabled, status]);

  // ---- S8: turning the online reference check on or off --------------------
  useEffect(() => {
    const worker = workerRef.current;
    if (!worker || status !== 'ready') return;
    worker.postMessage({ type: lookupSwitch ? 'enable-refcheck' : 'disable-refcheck' });
  }, [lookupSwitch, status]);

  useEffect(() => { docIdRef.current = docId; }, [docId]);

  // ---- asking for an analysis ---------------------------------------------
  const runNow = useCallback(() => {
    const worker = workerRef.current;
    if (!worker || !editor || editor.isDestroyed) return;
    const map = buildTextMap(editor.state.doc);
    analysisRef.current = { doc: editor.state.doc, map };
    setOutline(map.outline);
    requestRef.current += 1;
    requestDocRef.current = docIdRef.current;
    setCurrentRequestId(requestRef.current);
    setAnalyzing(true);
    worker.postMessage({
      type: 'analyze',
      id: requestRef.current,
      text: map.text,
      outline: serializeOutline(map.outline),
      kind,
      style,
      online,
    });
  }, [editor, kind, style, online]);

  const schedule = useCallback(() => {
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(runNow, IDLE_MS);
  }, [runNow]);

  // Re-analyse while the writer types, and once when a document is opened.
  useEffect(() => {
    if (!editor || editor.isDestroyed || status !== 'ready') return undefined;
    editor.on('update', schedule);
    return () => { editor.off('update', schedule); };
  }, [editor, schedule, status]);

  useEffect(() => {
    if (!editor || status !== 'ready') return undefined;
    const timer = window.setTimeout(() => setDismissed({}), 150); // a new document starts with a clean slate
    return () => window.clearTimeout(timer);
  }, [docId, editor, runNow, status]);

  // `loads` goes up when a text is put in the editor: later than the choice of
  // the document when it takes long to open, and again when it was changed elsewhere.
  useEffect(() => {
    if (!editor || status !== 'ready') return undefined;
    const timer = window.setTimeout(runNow, 150);
    return () => window.clearTimeout(timer);
  }, [docId, loads, editor, runNow, status]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  // ---- what the page sees --------------------------------------------------
  /**
   * Two things hide an issue: "Ignore" on the card (this session only), and a
   * check switched off in Settings (for good, on this device). The engine
   * still finds them; the writer has said they do not want to be told.
   */
  // S8 — only while the switch is on, and only for the document on screen.
  const refForThisDoc = referenceLookup && refCheck.docId === docId ? refCheck : null;
  const refIssues = refForThisDoc ? refForThisDoc.issues : null;

  const openIssues = useMemo(
    () => [...issues, ...nliIssues, ...(refIssues ?? [])].filter((issue) => {
      if (dismissed[issue.id]) return false;
      const check = checkIdOf(issue);
      return !(check && mutedChecks.includes(check));
    }),
    [issues, nliIssues, refIssues, dismissed, mutedChecks],
  );

  /**
   * A misspelled word behaves like it does in Word: a mark in the text, a fix
   * on hover, never a card of its own — the review panel would otherwise list
   * every typo in a long document one line at a time. It is still analysed,
   * still highlighted, still fixable (see the highlight effect and the hover
   * card below, which both read `openIssues`, not this) — only the panel and
   * its counts leave it out.
   */
  const panelIssues = useMemo(
    () => openIssues.filter((issue) => issue.title !== 'Misspelled word'),
    [openIssues],
  );

  const counts = useMemo(() => ({
    total: panelIssues.length,
    contradiction: panelIssues.filter((issue) => issue.kind === 'contradiction').length,
    redundancy: panelIssues.filter((issue) => issue.kind === 'redundancy').length,
    structure: panelIssues.filter((issue) => issue.kind === 'structure').length,
    citation: panelIssues.filter((issue) => issue.kind === 'citation').length,
  }), [panelIssues]);

  /** Turns an engine range into an editor range, using the analysed document. */
  const rangeOf = useCallback((start, end) => {
    const analysis = analysisRef.current;
    if (!analysis || !editor || editor.isDestroyed) return null;
    if (analysis.doc !== editor.state.doc) return null; // the text moved since the analysis
    return toRange(analysis.map, start, end);
  }, [editor]);

  // ---- highlights ----------------------------------------------------------
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (!enabled) {
      editor.commands.clearHighlights('issues');
      return;
    }
    const analysis = analysisRef.current;
    if (!analysis || analysis.doc !== editor.state.doc) return; // keep the old marks; they move with the text
    const ranges = [];
    openIssues.forEach((issue) => {
      const spans = [{ start: issue.start, end: issue.end }, ...(issue.related ?? [])];
      spans.forEach((span) => {
        const range = toRange(analysis.map, span.start, span.end);
        if (range) ranges.push({ ...range, className: highlightClass(issue.kind), id: issue.id });
      });
    });
    editor.commands.setHighlights('issues', ranges);
  }, [editor, enabled, openIssues]);

  // ---- actions -------------------------------------------------------------
  /** Selects a range and brings it to the middle of the page area (ProseMirror's own scroll stops at the edge). */
  const showRange = useCallback((range) => {
    editor.chain().focus().setTextSelection(range).scrollIntoView().run();
    const { top } = editor.view.coordsAtPos(range.from);
    let box = editor.view.dom.parentElement; // the nearest part of the page that scrolls
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const area = box ? box.getBoundingClientRect() : { top: 0, height: window.innerHeight };
    (box ?? window).scrollBy({ top: top - (area.top + area.height / 2) });
  }, [editor]);

  /** Scrolls to an issue and selects the text it is about. */
  const goToIssue = useCallback((issue) => {
    const range = rangeOf(issue.start, issue.end);
    if (!range || !editor) return false;
    showRange(range);
    return true;
  }, [editor, rangeOf, showRange]);

  /** Applies a one-click fix. Returns false if the text moved and it needs a fresh analysis. */
  const applyRepair = useCallback((issue, repair) => {
    const range = rangeOf(repair.start, repair.end);
    if (!range || !editor) {
      runNow();
      return false;
    }
    if (repair.text) {
      editor.chain().focus().insertContentAt(range, repair.text).run();
    } else {
      editor.chain().focus().deleteRange(range).run();
    }
    setDismissed((current) => ({ ...current, [issue.id]: 'fixed' }));
    runNow();
    return true;
  }, [editor, rangeOf, runNow]);

  /** Scrolls to a heading (or any engine range). */
  const goToOffset = useCallback((start, end) => {
    const range = rangeOf(start, end);
    if (!range || !editor) return false;
    showRange(range);
    return true;
  }, [editor, rangeOf, showRange]);

  /** Adds a missing section's heading at the end of the document. */
  const addHeading = useCallback((issue) => {
    if (!issue.suggestion || !editor || editor.isDestroyed) return false;
    const { title, level } = issue.suggestion;
    editor
      .chain()
      .focus('end')
      .insertContentAt(editor.state.doc.content.size, [
        { type: 'heading', attrs: { level: Math.min(3, Math.max(1, level)) }, content: [{ type: 'text', text: title }] },
        { type: 'paragraph' },
      ])
      .scrollIntoView()
      .run();
    setDismissed((current) => ({ ...current, [issue.id]: 'fixed' }));
    runNow();
    return true;
  }, [editor, runNow]);

  /**
   * Adds every heading the issue suggests, in one edit.
   *
   * One edit rather than eight matters for two reasons: undo puts the document
   * back with a single Ctrl+Z, and the analysis runs once at the end instead of
   * after each heading.
   */
  const addOutline = useCallback((issue) => {
    const wanted = issue?.outline ?? [];
    if (!wanted.length || !editor || editor.isDestroyed) return false;
    const blocks = wanted.flatMap((heading) => ([
      {
        type: 'heading',
        attrs: { level: Math.min(3, Math.max(1, heading.level)) },
        content: [{ type: 'text', text: heading.title }],
      },
      { type: 'paragraph' },
    ]));
    editor
      .chain()
      .focus('end')
      .insertContentAt(editor.state.doc.content.size, blocks)
      .scrollIntoView()
      .run();
    setDismissed((current) => ({ ...current, [issue.id]: 'fixed' }));
    runNow();
    return true;
  }, [editor, runNow]);

  const ignoreIssue = useCallback((issue) => {
    setDismissed((current) => ({ ...current, [issue.id]: 'ignored' }));
  }, []);

  // Ready, and the model has already answered this exact request: nothing to wait for.
  // While it is loading, or has been asked but has not answered this request yet, say so.
  const nliChecking = nliEnabled && (nliStatus === 'loading' || (nliStatus === 'ready' && nliRequestId !== currentRequestId));

  return {
    status,
    engineName,
    engineReason,
    analyzing,
    issues: panelIssues,
    allIssues: openIssues, // for the hover card, which must still find a misspelled word by id
    counts,
    outline,
    stats,
    lastRunMs,
    dismissedCount: Object.keys(dismissed).length,
    nliEnabled,
    nliStatus,
    nliProgress,
    nliErrorMessage,
    nliChecking,
    referenceLookup,
    refCheck: referenceLookup ? { state: refForThisDoc?.state ?? 'waiting', summary: refForThisDoc?.summary ?? null } : null,
    reanalyze: runNow,
    goToIssue,
    goToOffset,
    addHeading,
    addOutline,
    applyRepair,
    ignoreIssue,
  };
}

export default useEngine;
