/**
 * nliDownload.js — the download of the language model, one for the whole app.
 *
 * It belongs to no page: it goes on while the reader moves between pages. The
 * editor used to fetch the files itself, and leaving it threw away what had
 * arrived, so on a slow connection the download never came to an end.
 *
 *   const model = useModel(nliEnabled); // starts it when it is wanted and not there yet
 *   model.state   // 'none' | 'downloading' | 'ready' | 'error'
 *   model.percent // while downloading
 *   model.message // what went wrong, in the reader's words
 */
import { useEffect, useSyncExternalStore } from 'react';
import { ask } from '../components/ask';
import { setPreference } from '../settings/preferences';
import { deleteNliModels, nliModelComplete } from './nliModelCache';

let model = { state: 'none', percent: 0, message: '' };
let worker = null;
let busy = false; // asked for, and not answered yet
const listeners = new Set();

const show = (next) => {
  model = { ...model, ...next };
  listeners.forEach((callback) => callback());
};
const subscribe = (callback) => {
  listeners.add(callback);
  return () => listeners.delete(callback);
};

/** Whether the files are all on this device. */
async function look() {
  const complete = await nliModelComplete().catch(() => false);
  if (complete !== (model.state === 'ready')) show({ state: complete ? 'ready' : 'none' });
  return complete;
}

/** Ends the download. Files that arrived whole are kept. */
export function stopModel() {
  worker?.terminate();
  worker = null;
  busy = false;
  if (model.state !== 'ready') show({ state: 'none', percent: 0 });
}

/** Starts the download, or goes on with it after an error. Does nothing when the files are there. */
export async function getModel() {
  if (busy) return;
  busy = true;
  const complete = await look();
  if (!busy) return; // stopped in the meantime
  if (complete) {
    busy = false;
    return;
  }
  show({ state: 'downloading', message: '' });
  if (!worker) {
    worker = new Worker(new URL('./nliDownloadWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      show(data);
      if (data.state !== 'downloading') busy = false;
      if (data.state === 'ready') stopModel(); // its work is done
    };
    worker.onerror = () => {
      stopModel();
      show({ state: 'error', message: 'The language model could not be downloaded. Reload the page and try again.' });
    };
  }
  worker.postMessage('start');
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { if (model.state === 'error') getModel(); });
}

/** The state of the model on this device. `wanted` is the reader's switch. */
export function useModel(wanted) {
  useEffect(() => {
    if (wanted) getModel();
    else if (!busy) look();
  }, [wanted]);
  return useSyncExternalStore(subscribe, () => model);
}

/**
 * Asks, then deletes the files. The check is switched off as well, or the next
 * open document would download them again. False when the reader decides against it.
 */
export async function removeModel() {
  const sure = await ask({
    title: 'Remove language model?',
    text: '“Contradictions in different words” will be switched off. You can download the model again at any time.',
    action: 'Remove',
    danger: false,
  });
  if (!sure) return false;
  stopModel();
  await setPreference('nliEnabled', false);
  await deleteNliModels();
  show({ state: 'none', percent: 0 });
  return true;
}
