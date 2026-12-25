/**
 * nliDownloadWorker.js — fetches the language model's files into the browser's
 * Cache Storage, where nli.js finds them. Started and stopped by nliDownload.js.
 *
 *   in:  anything, to start or to go on after an error
 *   out: { state: 'downloading', percent } | { state: 'ready' } | { state: 'error', message }
 *
 * A worker, because the pages may not talk to the model's address (see
 * security/contentPolicy.js).
 */
import { MODEL_CACHE, MODEL_FILES } from './nliModelCache';

const TOTAL = MODEL_FILES.reduce((sum, file) => sum + file.bytes, 0);
/** What has arrived of the file that was being fetched, so a broken connection goes on from there. */
let part = null;

async function fetchFile(cache, url, onSize) {
  if (part?.url !== url) part = { url, chunks: [], size: 0, whole: false };
  if (!part.whole) {
    const response = await fetch(url, part.size ? { headers: { Range: `bytes=${part.size}-` } } : {});
    if (!response.ok) throw new Error(`${response.status} for ${url}`);
    if (response.status !== 206) Object.assign(part, { chunks: [], size: 0 }); // it starts from the beginning after all
    const reader = response.body.getReader();
    for (;;) {
      // eslint-disable-next-line no-await-in-loop -- one piece after the other
      const { done, value } = await reader.read();
      if (done) break;
      part.chunks.push(value);
      part.size += value.length;
      onSize(part.size);
    }
    part.whole = true;
  }
  await cache.put(url, new Response(new Blob(part.chunks), { headers: { 'Content-Length': String(part.size) } }));
  part = null;
}

async function download() {
  const cache = await caches.open(MODEL_CACHE);
  let before = 0;
  let shown = -1;
  const tell = (bytes) => {
    const percent = Math.min(99, Math.floor((bytes / TOTAL) * 100));
    if (percent === shown) return;
    shown = percent;
    self.postMessage({ state: 'downloading', percent });
  };
  for (const { url, bytes } of MODEL_FILES) {
    // eslint-disable-next-line no-await-in-loop -- one file after the other
    if (!await cache.match(url)) await fetchFile(cache, url, (size) => tell(before + Math.min(size, bytes)));
    before += bytes;
    tell(before);
  }
  self.postMessage({ state: 'ready' });
}

self.onmessage = () => {
  // One tab at a time: a second one waits, and then finds the files there.
  navigator.locks.request(MODEL_CACHE, download).catch((error) => {
    console.error('[nli] download failed', error);
    self.postMessage({
      state: 'error',
      message: error?.name === 'QuotaExceededError'
        ? 'There is not enough free space for the language model.'
        : 'The language model could not be downloaded. Check your connection and try again.',
    });
  });
};
