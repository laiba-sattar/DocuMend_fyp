/**
 * html.js — safe helpers for document HTML saved by the editor.
 *
 * DOMParser builds an inert document: scripts don't run and images don't
 * load while we read it, unlike innerHTML on a live element.
 */

import { countWords } from './format.js';

function parse(html) {
  return new DOMParser().parseFromString(html || '', 'text/html');
}

/** The document's text as a list of paragraphs (headings, list items and quotes count too). */
export function paragraphsOf(html) {
  const doc = parse(html);
  doc.body.querySelectorAll('del[data-change]').forEach((node) => node.remove()); // marked as deleted by track changes
  const blocks = [...doc.body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote, td')]
    .filter((node) => !node.querySelector('p, li, blockquote, td')) // skip wrappers, keep the innermost blocks
    .map((node) => node.textContent.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (blocks.length) return blocks;
  const text = doc.body.textContent.replace(/\s+/g, ' ').trim();
  return text ? [text] : [];
}

/** The words the writer has written, counted the way the editor counts them. */
export function wordsInHtml(html) {
  const { body } = parse(html);
  body.querySelectorAll('[data-toc], del[data-change]').forEach((node) => node.remove());
  body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, pre, td, th, br').forEach((node) => node.after(' '));
  return countWords(body.textContent);
}

/* ---------------------------------------------------------------------------
   Cleaning HTML

   A shared document (S9) can hold anything the other person's browser sent, so
   only what the editor itself writes is let through (src/editor/extensions.js).
   A list of known bad things would always miss one: "java\nscript:" got past the
   check that used to be here.
   ------------------------------------------------------------------------- */

const TAGS = new Set(('p h1 h2 h3 h4 h5 h6 br hr strong b em i u s ins del strike sub sup mark span a img '
  + 'ul ol li blockquote pre code table colgroup col thead tbody tfoot tr th td div label input').split(' '));
/** Removed together with what is inside them. Any other unknown tag only loses the tag. */
const DROPPED = 'script, style, iframe, frame, object, embed, link, meta, base, template, noscript, svg, math, '
  + 'form, button, select, textarea, picture, video, audio, canvas, title, xmp, plaintext, noembed, noframes';
const ATTRIBUTES = new Set(['data-type', 'data-checked', 'data-indent', 'data-spacing', 'data-style', 'data-border',
  'data-color', 'data-anchor', 'data-bookmark', 'data-jump', 'data-toc', 'data-change', 'data-by', 'data-at',
  'start', 'type', 'checked', 'colspan', 'rowspan', 'colwidth']);
const STYLES = new Set(['color', 'background-color', 'font-family', 'font-size', 'line-height', 'text-align',
  'margin-left', 'min-width', 'width']);

/**
 * A picture that is part of the document itself. One that has to be fetched is
 * refused: it would tell that server who opened the document. So is SVG, which
 * can hold scripts.
 */
export const allowedPicture = (value) => /^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value ?? '');

/** A web, mail or phone link, or one inside this site. Browsers skip control characters and spaces, so this does too. */
export function allowedUrl(value) {
  // eslint-disable-next-line no-control-regex
  const url = (value ?? '').replace(/[\u0000-\u0020]/g, '');
  return /^(https?|mailto|tel):/i.test(url) || !/^[^/?#]*:/.test(url);
}

/**
 * The style attribute with only the properties the editor writes, and only
 * plain values. Written the way a browser writes it, so text that was clean
 * already stays the same to the letter.
 */
export function allowedStyle(value) {
  const rules = (value ?? '').split(';').map((rule) => rule.trim()).filter((rule) => {
    const [, name, setting] = /^([a-z-]+)\s*:\s*(.+)$/i.exec(rule) ?? [];
    return STYLES.has(name?.toLowerCase())
      && /^[\w\s#%.,()'"+-]+$/.test(setting)
      && !/(?<!rgba?|hsla?)\(/i.test(setting); // no url(), expression(), var()
  });
  return rules.length ? `${rules.join('; ')};` : '';
}

/** Saved or received HTML with nothing in it that the editor does not write itself. */
export function sanitizeHtml(html) {
  const doc = parse(html);
  doc.body.querySelectorAll(DROPPED).forEach((node) => node.remove());
  doc.body.querySelectorAll('*').forEach((node) => {
    const tag = node.localName;
    if (tag === 'img' && !allowedPicture(node.getAttribute('src'))) {
      node.remove();
      return;
    }
    if (!TAGS.has(tag)) {
      node.replaceWith(...node.childNodes);
      return;
    }
    [...node.attributes].forEach(({ name, value }) => {
      if (name === 'style') {
        const style = allowedStyle(value);
        if (style) node.setAttribute('style', style);
        else node.removeAttribute('style');
        return;
      }
      const keep = ATTRIBUTES.has(name)
        || (tag === 'a' && ((name === 'href' && allowedUrl(value)) || (name === 'target' && value === '_blank')
          || name === 'rel')) // its value is set below
        || (tag === 'img' && ['src', 'alt', 'data-width'].includes(name))
        || (tag === 'code' && name === 'class' && /^language-[\w-]+$/.test(value));
      if (!keep) node.removeAttribute(name);
    });
    if (tag === 'a') {
      // A jump inside the document (data-jump) has no address, and the editor writes no rel for it.
      if (node.hasAttribute('href')) node.setAttribute('rel', 'noopener noreferrer nofollow');
      else node.removeAttribute('rel');
    }
    if (tag === 'input') node.setAttribute('type', 'checkbox');
  });
  return doc.body.innerHTML;
}

/** Saves a file to the user's Downloads folder. */
export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.replace(/[\\/:*?"<>|]+/g, '_');
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Saves text to the user's Downloads folder. */
export function downloadText(filename, text) {
  downloadBlob(filename, new Blob([text], { type: 'text/plain;charset=utf-8' }));
}
