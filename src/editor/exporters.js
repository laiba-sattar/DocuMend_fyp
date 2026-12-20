/**
 * exporters.js — download the open document as .docx, .pdf or .txt (FR-03-02-04).
 *
 *   .docx → built from the editor's JSON with the `docx` library (loaded on demand)
 *   .pdf  → the browser's print dialog with only the document on the page;
 *           choose "Save as PDF" as the printer
 *   .txt  → plain text, with the bullets, numbers and ticks written out
 */
import { downloadBlob, downloadText, sanitizeHtml } from '../storage/html';
import { buildDocx } from './docxFile';
import { toPlainText } from './plainText';

const safeName = (title) => (title || 'Untitled document').trim();

export function exportTxt(title, json) {
  downloadText(`${safeName(title)}.txt`, toPlainText(json));
}

/** Opens the print dialog for just the document (Save as PDF lives there). */
export function printDocument(title, html) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);

  const page = frame.contentDocument;
  page.open();
  page.write(`<!doctype html><html><head><meta charset="utf-8"><title>${safeName(title).replace(/</g, '&lt;')}</title>
<style>
  @page { margin: 2.2cm; }
  body { font-family: Georgia, 'Times New Roman', serif; font-size: 12pt; line-height: 1.6; color: #111; }
  h1 { font-size: 20pt; } h2 { font-size: 16pt; } h3 { font-size: 13pt; }
  h1, h2, h3 { font-family: Georgia, serif; margin: 1.2em 0 .4em; }
  p { margin: 0 0 .7em; }
  blockquote { margin: 1em 0; padding-left: 1em; border-left: 3px solid #999; font-style: italic; }
  table { border-collapse: collapse; width: 100%; margin: 1em 0; }
  td, th { border: 1px solid #999; padding: 4pt 6pt; vertical-align: top; }
  hr { border: 0; page-break-after: always; break-after: page; }
  ul[data-type="taskList"] { list-style: none; padding-left: 0; }
  ul[data-type="taskList"] li { display: flex; gap: .5em; }
  mark { padding: 0 1px; }
  pre { padding: .6em .8em; background: #f3f3f3; white-space: pre-wrap; }
  pre, code { font-family: 'Courier New', monospace; font-size: 10.5pt; }
  img { display: block; max-width: 100%; margin: .8em auto; break-inside: avoid; }
  a { color: #0563c1; }
  [data-toc] a, a[data-jump] { color: inherit; text-decoration: none; }
  p[data-style="title"] { margin: 0 0 .3em; font-size: 26pt; line-height: 1.1; }
  p[data-style="subtitle"] { margin: 0 0 1em; color: #555; font-size: 14pt; }
  [data-spacing="none"] { margin-bottom: 0; }
  [data-spacing="wide"] { margin-bottom: 1.6em; }
  [data-border="bottom"] { padding-bottom: 3px; border-bottom: 1px solid; }
  [data-border="top"] { padding-top: 3px; border-top: 1px solid; }
  [data-border="box"] { padding: 4px 8px; border: 1px solid; }
  ins[data-change] { color: #1a7f4b; text-decoration: underline; }
  del[data-change] { color: #b3402a; text-decoration: line-through; }
</style></head><body>${sanitizeHtml(html)}</body></html>`);
  page.close();

  const win = frame.contentWindow;
  const cleanup = () => window.setTimeout(() => frame.remove(), 500);
  win.addEventListener('afterprint', cleanup);
  // A picture that is not ready yet would leave a hole on the page.
  const ready = Promise.allSettled([...page.images].map((image) => image.decode()));
  window.setTimeout(() => ready.then(() => {
    win.focus();
    win.print();
    window.setTimeout(cleanup, 60000); // in case afterprint never fires
  }), 250);
}

/** Builds a Word file from Tiptap JSON (editor.getJSON()) and saves it. */
export async function exportDocx(title, json) {
  const { Packer } = await import('docx');
  downloadBlob(`${safeName(title)}.docx`, await Packer.toBlob(await buildDocx(title, json)));
}
