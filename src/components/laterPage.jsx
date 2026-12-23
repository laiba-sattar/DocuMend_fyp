/**
 * laterPage.jsx — a page in a file of its own, loaded when it is opened.
 *
 *   const Settings = laterPage(() => import('../pages/Settings'));
 *
 * gives a component like any other, so the front page does not have to bring
 * the editor along. Not React.lazy: that remembers a failed load for good, and
 * shows its waiting screen for at least 300 ms even when the file is there.
 *
 * loadTheRest() fetches all other pages while the browser has nothing to do.
 * They then open at once, also when the connection goes or a new version of
 * DocuMend has replaced the files.
 */
import { useEffect, useState } from 'react';
import Waiting from './Waiting';

const loaders = [];

export function laterPage(load) {
  let Ready = null;
  let loading = null;
  const get = () => {
    loading ??= load().then((file) => { Ready = file.default; }).catch((error) => { loading = null; throw error; });
    return loading;
  };
  loaders.push(get);

  function LaterPage(props) {
    // Kept in state: a page that is open must stay the same component.
    const [Shown, setShown] = useState(() => Ready);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Shown || failed) return undefined;
      let left = false;
      get().then(() => { if (!left) setShown(() => Ready); }, () => { if (!left) setFailed(true); });
      return () => { left = true; };
    }, [Shown, failed]);

    // A second failure with a connection means that the file is gone: a newer version is live.
    const again = () => get().then(() => setFailed(false), () => { if (navigator.onLine) window.location.reload(); });

    if (Shown) return <Shown {...props} />;
    if (!failed) return <Waiting late>Loading…</Waiting>;
    return (
      <div className="account-gate" role="alert">
        <p>This page could not be loaded.</p>
        <button type="button" className="account-gate-again" onClick={again}>Try again</button>
      </div>
    );
  }
  LaterPage.load = () => { get().catch(() => {}); };
  return LaterPage;
}

const whenIdle = (work) => (window.requestIdleCallback ? window.requestIdleCallback(work) : window.setTimeout(work, 200));

export function loadTheRest() {
  const next = ([get, ...others]) => { if (get) get().catch(() => {}).then(() => whenIdle(() => next(others))); };
  whenIdle(() => next(loaders));
}
