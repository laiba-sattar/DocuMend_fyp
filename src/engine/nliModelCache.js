/**
 * nliModelCache.js — the files of the language model on this device: which
 * they are, whether they are all there, how much they take up, and how to
 * delete them.
 *
 * Transformers.js looks for them in the browser's own Cache Storage, in a cache
 * of this name and under the full address of each file. nliDownloadWorker.js
 * puts them there.
 */
export const MODEL_CACHE = 'transformers-cache';

/** The two models nli.js loads: one finds sentences on the same subject, one reads whether they agree. */
export const EMBED_MODEL = 'Xenova/all-MiniLM-L6-v2';
export const NLI_MODEL = 'Xenova/nli-deberta-v3-xsmall';

/** Every file of the two, with its size, which is what the percentage is worked out from. */
export const MODEL_FILES = [
  [EMBED_MODEL, 'config.json', 650],
  [EMBED_MODEL, 'tokenizer_config.json', 366],
  [EMBED_MODEL, 'tokenizer.json', 711661],
  [EMBED_MODEL, 'onnx/model_quantized.onnx', 22972370],
  [NLI_MODEL, 'config.json', 1038],
  [NLI_MODEL, 'tokenizer_config.json', 384],
  [NLI_MODEL, 'tokenizer.json', 8656551],
  [NLI_MODEL, 'onnx/model_quantized.onnx', 87246587],
].map(([model, file, bytes]) => ({ url: `https://huggingface.co/${model}/resolve/main/${file}`, bytes }));

async function modelCaches() {
  if (typeof caches === 'undefined') return [];
  const names = await caches.keys();
  return names.filter((name) => name.startsWith(MODEL_CACHE));
}

/** Total bytes the downloaded NLI models take up right now (0 before the first download). */
export async function nliModelBytes() {
  const names = await modelCaches();
  let total = 0;
  for (const name of names) {
    // eslint-disable-next-line no-await-in-loop -- a handful of caches at most, and each open is quick
    const cache = await caches.open(name);
    // eslint-disable-next-line no-await-in-loop
    const requests = await cache.keys();
    for (const request of requests) {
      // eslint-disable-next-line no-await-in-loop -- reading one entry at a time keeps memory bounded for a large model
      const response = await cache.match(request);
      // eslint-disable-next-line no-await-in-loop
      const blob = await response?.blob();
      if (blob) total += blob.size;
    }
  }
  return total;
}

/** Whether every file is there. A download that was cut off leaves some of them. */
export async function nliModelComplete() {
  if (!(await modelCaches()).includes(MODEL_CACHE)) return false;
  const cache = await caches.open(MODEL_CACHE);
  return (await Promise.all(MODEL_FILES.map(({ url }) => cache.match(url)))).every(Boolean);
}

/** Deletes every cached NLI model file, freeing the space Settings offered to reclaim. */
export async function deleteNliModels() {
  const names = await modelCaches();
  await Promise.all(names.map((name) => caches.delete(name)));
}
