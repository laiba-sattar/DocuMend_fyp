/**
 * importers.js — turns a file the user picks into editor HTML (PB-06).
 *
 *   .docx → mammoth (keeps headings, lists, bold/italic, tables and pictures)
 *   .md   → markdown.js
 *   .txt  → plain paragraphs
 *
 * The libraries are loaded only when a file is imported, so they don't slow
 * down the first page load. Nothing leaves the device.
 */
import { wordsInHtml } from '../storage/html';
import { PICTURE_ACCEPT, readPicture } from './images';
import { markdownToHtml } from './markdown';

export const IMPORT_EXTENSIONS = /\.(docx|txt|md)$/i;
export const IMPORT_ACCEPT = '.docx,.txt,.md';
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

const escapeHtml = (text) => text
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');

/** Blank lines separate paragraphs; single line breaks stay inside one. */
export function textToHtml(text) {
  return text
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p>${escapeHtml(block).replace(/\r?\n/g, '<br>')}</p>`)
    .join('');
}

async function docxToHtml(file) {
  const mammoth = (await import('mammoth')).default;
  /** Made smaller like any other picture. One the browser cannot show (Word's own EMF, WMF) is left out. */
  const picture = async (image) => {
    if (!PICTURE_ACCEPT.split(',').includes(image.contentType)) return { src: '' };
    try {
      const bytes = await image.readAsArrayBuffer();
      return { src: await readPicture(new File([bytes], 'picture', { type: image.contentType })) };
    } catch {
      return { src: '' };
    }
  };
  const result = await mammoth.convertToHtml(
    { arrayBuffer: await file.arrayBuffer() },
    {
      convertImage: mammoth.images.imgElement(picture),
      styleMap: ["p[style-name='Title'] => p.title:fresh", "p[style-name='Subtitle'] => p.subtitle:fresh"],
    },
  );
  const page = new DOMParser().parseFromString(result.value, 'text/html').body;
  page.querySelectorAll('p.title, p.subtitle').forEach((node) => {
    node.setAttribute('data-style', node.className);
    node.removeAttribute('class');
  });
  // Word puts a picture inside a paragraph; in the editor it stands on its own.
  [...page.querySelectorAll('img')].reverse().forEach((image) => { // last first, so two in a row keep their order
    const around = image.closest('p, h1, h2, h3, h4, h5, h6');
    if (!image.getAttribute('src')) image.remove();
    else if (around) around.after(image);
    if (around && !around.childNodes.length) around.remove();
  });
  // Word's own bookmarks: keep the ones something jumps to, as our cross-references.
  page.querySelectorAll('a[href^="#"]').forEach((jump) => {
    const id = jump.getAttribute('href').slice(1);
    const block = page.querySelector(`a[id="${CSS.escape(id)}"]`)?.closest('p, h1, h2, h3');
    if (!block) {
      jump.replaceWith(...jump.childNodes);
      return;
    }
    if (!block.hasAttribute('data-anchor')) block.setAttribute('data-anchor', id);
    jump.removeAttribute('href');
    jump.setAttribute('data-jump', block.getAttribute('data-anchor'));
  });
  return page.innerHTML;
}

/**
 * Reads a file and returns { title, html, wordCount, format }.
 * Throws an Error with a user-facing message when the file can't be used.
 */
export async function importFile(file) {
  if (!IMPORT_EXTENSIONS.test(file.name)) {
    throw new Error('That file type can’t be imported. Use a .docx, .txt or .md file (save a .pdf, .doc or .rtf as .docx first).');
  }
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error('That file is over the 20 MB limit.');
  }
  if (!file.size) throw new Error(`“${file.name}” is empty.`);

  const extension = file.name.split('.').pop().toLowerCase();
  let html;
  try {
    if (extension === 'docx') html = await docxToHtml(file);
    else if (extension === 'md') html = markdownToHtml(await file.text());
    else html = textToHtml(await file.text());
  } catch (error) {
    console.error(error);
    // Only say "password-protected" when the library actually says so. Guessing
    // sends people off to check a file that was never the problem.
    if (error?.name === 'PasswordException') {
      throw new Error(`“${file.name}” is password-protected. Remove the password and try again.`);
    }
    // The library's own words ("Corrupted zip …") mean nothing to a writer.
    throw new Error(`“${file.name}” could not be opened. It may be damaged: open it in Word and save it again.`);
  }

  const wordCount = wordsInHtml(html);
  if (!wordCount && !html.includes('<img')) {
    throw new Error('That file has no text to import.');
  }

  return {
    title: file.name.replace(/\.[^/.]+$/, '') || 'Imported document',
    html,
    wordCount,
    format: extension.toUpperCase(),
  };
}
