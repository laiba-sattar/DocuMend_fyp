/**
 * anchors.js — places in the document that other places point to.
 *
 *   bookmark         a name on a paragraph or heading (data-bookmark)
 *   cross-reference  text that jumps to a heading or bookmark (the "jump" mark)
 *   contents         a block that lists the headings, each one a jump
 *
 * A place gets an `anchor` (a short random id) the first time something points
 * to it. Jumps keep that id, so they still work after the heading is reworded
 * or moved. Their text is refreshed by updateContents().
 */
import { Extension, Mark, Node, mergeAttributes } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { insertWords } from './insertWords.js';
import { untracked } from './trackChanges.js';

const CONTENTS_TITLE = 'Contents';
const newAnchor = () => crypto.randomUUID().slice(0, 8);

/** The bookmark name and the anchor, on paragraphs and headings. */
export const Anchors = Extension.create({
  name: 'anchors',

  addGlobalAttributes() {
    const attribute = (name) => ({
      default: null,
      keepOnSplit: false, // pressing Enter must not make a second place with the same id
      parseHTML: (element) => element.getAttribute(name),
    });
    return [{
      types: ['paragraph', 'heading'],
      attributes: {
        anchor: { ...attribute('data-anchor'), renderHTML: ({ anchor }) => (anchor ? { 'data-anchor': anchor } : {}) },
        bookmark: { ...attribute('data-bookmark'), renderHTML: ({ bookmark }) => (bookmark ? { 'data-bookmark': bookmark } : {}) },
      },
    }];
  },
});

export const Jump = Mark.create({
  name: 'jump',
  inclusive: false,

  addAttributes() {
    return { to: { default: null, parseHTML: (element) => element.getAttribute('data-jump'), renderHTML: ({ to }) => ({ 'data-jump': to }) } };
  },
  parseHTML() {
    return [{ tag: 'a[data-jump]', priority: 60 }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['a', mergeAttributes(HTMLAttributes), 0];
  },

  addProseMirrorPlugins() {
    const { editor } = this;
    return [new Plugin({
      props: {
        handleClick(view, pos, event) {
          const id = event.target.closest?.('a[data-jump]')?.getAttribute('data-jump');
          return id ? jumpTo(editor, id) : false;
        },
      },
    })];
  },
});

export const TableOfContents = Node.create({
  name: 'tableOfContents',
  group: 'block',
  selectable: false,
  content: 'paragraph+',
  isolating: true,
  defining: true,
  parseHTML() {
    return [{ tag: 'div[data-toc]' }];
  },
  renderHTML() {
    return ['div', { 'data-toc': 'true' }, 0];
  },
});

/**
 * Every heading and bookmark: { pos, anchor, kind, label, level }. The contents
 * block itself is left out. A copied paragraph brings its anchor along, so only
 * the first one keeps it; the copy counts as having none yet.
 */
export function listPlaces(doc) {
  const places = [];
  const taken = new Set();
  doc.descendants((node, pos) => {
    if (node.type.name === 'tableOfContents') return false;
    if (!node.isTextblock) return true;
    const { bookmark, level } = node.attrs;
    const anchor = node.attrs.anchor && !taken.has(node.attrs.anchor) ? node.attrs.anchor : null;
    taken.add(anchor);
    const text = node.textContent.trim();
    if (node.type.name === 'heading' && text) places.push({ pos, anchor, kind: 'heading', label: text, level });
    if (bookmark) places.push({ pos, anchor, kind: 'bookmark', label: bookmark, level: 1 });
    return false;
  });
  return places;
}

/** Scrolls to the paragraph or heading at a position and puts the cursor there. */
export function goTo(editor, pos) {
  if (editor.isEditable) editor.commands.setTextSelection(pos + 1);
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  editor.view.nodeDOM(pos)?.scrollIntoView?.({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
}

/** Goes where a jump points. Answers whether that place still exists. */
export function jumpTo(editor, anchor) {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.attrs.anchor === anchor) found = pos;
    return found < 0;
  });
  if (found < 0) return false;
  goTo(editor, found);
  return true;
}

/** The paragraph or heading the cursor is in, or null. */
function blockAtCursor({ $from }) {
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if (['paragraph', 'heading'].includes($from.node(depth).type.name)) return { node: $from.node(depth), pos: $from.before(depth) };
  }
  return null;
}

/** Names the paragraph the cursor is in. An empty name takes the bookmark away again. */
export function setBookmark(editor, name) {
  const block = blockAtCursor(editor.state.selection);
  if (!block) return false;
  const { tr } = editor.state;
  const anchor = block.node.attrs.anchor ?? newAnchor();
  tr.setNodeMarkup(block.pos, undefined, { ...block.node.attrs, anchor, bookmark: name || null });
  editor.view.dispatch(untracked(tr));
  return true;
}

export function removeBookmark(editor, pos) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return;
  editor.view.dispatch(untracked(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, bookmark: null })));
}

export const bookmarkAtCursor = (editor) => blockAtCursor(editor.state.selection)?.node.attrs.bookmark ?? '';

/** Writes a reference to a place after what is selected. */
export function insertCrossReference(editor, { pos, anchor, label }) {
  const { state } = editor;
  const node = state.doc.nodeAt(pos);
  const at = state.selection.to;
  if (!node || !state.doc.resolve(at).parent.inlineContent) return false;
  const id = anchor ?? newAnchor();
  if (!anchor) editor.view.dispatch(untracked(state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, anchor: id })));
  insertWords(editor, at, label, [{ type: 'jump', attrs: { to: id } }]);
  return true;
}

/**
 * Writes the list of contents, or brings the one that is there up to date,
 * together with the text of every cross-reference. Returns what it did:
 * { headings, added }.
 */
export function updateContents(editor, { insert = true } = {}) {
  const { state } = editor;
  const { schema, doc } = state;
  const { tr } = state;
  const places = listPlaces(doc);
  const headings = places.filter((place) => place.kind === 'heading');

  let block = null;
  doc.descendants((node, pos) => {
    if (node.type.name === 'tableOfContents') block ??= { pos, size: node.nodeSize };
    return !block;
  });
  const writes = headings.length > 0 && (block || insert);

  // Adding an attribute does not move any text, so positions stay good here.
  const labels = new Map(); // a heading with a bookmark has two names, and either is right
  places.filter((place) => place.anchor).forEach(({ anchor, label }) => labels.set(anchor, [...(labels.get(anchor) ?? []), label]));
  if (writes) {
    headings.filter(({ anchor }) => !anchor).forEach((heading) => {
      heading.anchor = newAnchor();
      tr.setNodeMarkup(heading.pos, undefined, { ...doc.nodeAt(heading.pos).attrs, anchor: heading.anchor });
    });
  }

  // Cross-references whose heading now reads differently.
  const stale = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'tableOfContents') return false;
    const jump = node.isText && node.marks.find((mark) => mark.type === schema.marks.jump);
    if (!jump) return true;
    const last = stale.at(-1);
    if (last && last.to === pos && last.jump.eq(jump)) Object.assign(last, { to: pos + node.nodeSize, text: last.text + node.text });
    else stale.push({ from: pos, to: pos + node.nodeSize, jump, text: node.text, marks: node.marks });
    return true;
  });
  stale.reverse().forEach(({ from, to, jump, text, marks }) => {
    const names = labels.get(jump.attrs.to);
    if (names && !names.includes(text)) tr.replaceWith(from, to, schema.text(names[0], marks));
  });

  if (writes) {
    const top = Math.min(...headings.map((heading) => heading.level));
    const contents = schema.nodes.tableOfContents.create(null, [
      schema.nodes.paragraph.create(null, schema.text(CONTENTS_TITLE, [schema.marks.bold.create()])),
      ...headings.map(({ label, level, anchor }) => schema.nodes.paragraph.create(
        { indent: level - top },
        schema.text(label, [schema.marks.jump.create({ to: anchor })]),
      )),
    ]);
    if (block) {
      const from = tr.mapping.map(block.pos);
      tr.replaceWith(from, tr.mapping.map(block.pos + block.size), contents);
    } else {
      const { $from } = state.selection;
      tr.insert(tr.mapping.map($from.depth ? $from.before(1) : $from.pos), contents);
    }
  }
  if (tr.docChanged) editor.view.dispatch(untracked(tr));
  return { headings: headings.length, added: Boolean(writes && !block) };
}

/** Is there a list of contents? It always stands on its own, never inside a list or a table. */
export const hasContents = (doc) => {
  let found = false;
  doc.forEach((node) => { found ||= node.type.name === 'tableOfContents'; });
  return found;
};

export function removeContents(editor) {
  const { tr, doc } = editor.state;
  const blocks = [];
  doc.forEach((node, pos) => { if (node.type.name === 'tableOfContents') blocks.push([pos, pos + node.nodeSize]); });
  blocks.reverse().forEach(([from, to]) => {
    if (doc.childCount > blocks.length) tr.delete(from, to);
    else tr.replaceWith(from, to, editor.schema.nodes.paragraph.create());
  });
  if (tr.docChanged) editor.view.dispatch(untracked(tr));
}
