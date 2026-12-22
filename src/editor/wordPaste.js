/**
 * wordPaste.js — lists pasted from Microsoft Word.
 *
 * Word puts a list on the clipboard as ordinary paragraphs: each says
 * `mso-list:l0 level1` in its style and starts with its bullet or number as
 * text ("·" in the Symbol font, then a run of small spaces). Pasted as they
 * are, they look like a list without being one, and go into exported files that
 * way. listsFromWord() turns each run of them into a real list, nested by level.
 */
import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';

const LIST_STYLE = /mso-list:\s*(l\d+)\s+level(\d+)/i;
const NUMBER = /^\(?([0-9]+|[a-z]{1,4})[.)]$/i; // 1.  a)  iv.  (2)

const listOf = (paragraph) => {
  const found = paragraph.localName === 'p' && (paragraph.getAttribute('style') ?? '').match(LIST_STYLE);
  return found ? { id: found[1], level: Number(found[2]) } : null;
};

/** Takes the bullet or number off the front of the paragraph and says which it was. */
function takeMarker(paragraph) {
  const marker = [...paragraph.querySelectorAll('span')].find((span) => /mso-list:\s*ignore/i.test(span.getAttribute('style') ?? ''));
  if (!marker) return { numbered: false, start: 1 };
  const text = marker.textContent.replace(/[\s\u00a0]+/g, '');
  let outer = marker; // the Symbol-font span around it goes too
  while (outer.parentElement !== paragraph && outer.parentElement.textContent.trim() === outer.textContent.trim()) outer = outer.parentElement;
  outer.remove();
  const number = text.match(NUMBER);
  return { numbered: Boolean(number), start: number && /^\d+$/.test(number[1]) ? Number(number[1]) : 1 };
}

/** The style without Word's list parts, which would turn into an indent here. */
const plainStyle = (style) => style.split(';').filter((part) => part.trim() && !/^\s*(mso-list|text-indent|margin-left|mso-add-space)\s*:/i.test(part)).join(';');

export function listsFromWord(html) {
  if (!LIST_STYLE.test(html) || typeof DOMParser === 'undefined') return html;
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const first of [...page.body.querySelectorAll('p')]) {
    const about = first.isConnected && listOf(first);
    if (!about) continue;
    const run = [first]; // the paragraphs of this one list, in order
    for (let next = first.nextElementSibling; next && listOf(next)?.id === about.id; next = next.nextElementSibling) run.push(next);

    const make = (numbered, start) => {
      const list = page.createElement(numbered ? 'ol' : 'ul');
      if (numbered && start > 1) list.setAttribute('start', String(start));
      return list;
    };
    let stack = [];
    for (const paragraph of run) {
      const { level } = listOf(paragraph);
      const { numbered, start } = takeMarker(paragraph);
      while (stack.length > 1 && level < stack.at(-1).level) stack.pop();
      if (!stack.length) stack = [{ list: make(numbered, start), level }];
      else if (level > stack.at(-1).level) {
        const holder = stack.at(-1).list.lastElementChild ?? stack.at(-1).list.appendChild(page.createElement('li'));
        stack.push({ list: holder.appendChild(make(numbered, start)), level });
      }
      const item = page.createElement('li');
      const text = item.appendChild(page.createElement('p'));
      const style = plainStyle(paragraph.getAttribute('style') ?? '');
      if (style) text.setAttribute('style', style);
      text.append(...paragraph.childNodes);
      stack.at(-1).list.append(item);
    }
    first.replaceWith(stack[0].list);
    for (const paragraph of run.slice(1)) paragraph.remove();
  }
  return page.body.innerHTML;
}

/** Puts listsFromWord() between the clipboard and the editor. */
export const WordPaste = Extension.create({
  name: 'wordPaste',
  addProseMirrorPlugins() {
    return [new Plugin({ props: { transformPastedHTML: listsFromWord } })];
  },
});
