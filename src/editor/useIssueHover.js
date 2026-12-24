/** useIssueHover.js — which finding the hover card (IssueHoverCard.jsx) shows, and when it closes. */
import { useCallback, useEffect, useState } from 'react';

/**
 * `issuesRef` is a ref kept pointing at the latest `engine.issues` (via a
 * `useEffect` in the caller) rather than the array itself, because the
 * editor's extensions — and the `onHighlightHover` this hook returns — are
 * built once, in a `useMemo`; a plain closure over
 * `engine.issues` would only ever see the empty array from that first
 * render. `handleHover` and `close` are themselves stable across renders
 * (via `useCallback` with no dependencies) for the same reason: passed into
 * that one-time setup, a function that changed identity on every render
 * would still only ever run the version captured at mount.
 */
export function useIssueHover(issuesRef) {
  const [hovered, setHovered] = useState(null); // { issue, rect } | null

  /** Pass as `onHighlightHover` to buildExtensions(). Leaving the word (id === null) no longer closes the card — see IssueHoverCard.jsx for why. */
  const handleHover = useCallback((id, group, rect) => {
    if (!id) return;
    const issue = issuesRef.current.find((candidate) => candidate.id === id);
    if (issue) setHovered({ issue, rect });
  }, [issuesRef]);

  const close = useCallback(() => setHovered(null), []);

  // Click anywhere that is not the card itself closes it — the one thing
  // that still needs to dismiss a card nothing else has already closed.
  useEffect(() => {
    if (!hovered) return undefined;
    const onMouseDown = (event) => {
      if (!event.target.closest?.('.editor-hover-card')) close();
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [hovered, close]);

  return { hovered, handleHover, close };
}
