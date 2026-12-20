/**
 * trackChanges.js — "Track changes", as in a desktop word processor.
 *
 * While it is on, text you type is marked as inserted (<ins data-change>) and
 * text you delete stays in place, marked as deleted (<del data-change>), until
 * somebody accepts or rejects it. The marks carry a name and a time, and are
 * saved with the document.
 *
 * How it works: the edit happens as usual, and right after it the plugin looks
 * at each step, puts deleted text back with its mark, and marks what came in.
 * Both land in the same undo step.
 *
 * Only text is tracked. Formatting, a new or joined paragraph, lists, pictures
 * and text inside a code block change straight away.
 */
import { Extension, Mark, mergeAttributes } from '@tiptap/core';
import { isHistoryTransaction } from '@tiptap/pm/history';
import { Fragment, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Mapping, ReplaceStep } from '@tiptap/pm/transform';

const UNTRACKED = 'documendUntracked';
const TIME_STEP = 5 * 60 * 1000; // a time per letter would cut a word into pieces

/** Marks a transaction as bookkeeping (a refreshed contents list), not as somebody's change. */
export const untracked = (tr) => tr.setMeta(UNTRACKED, true);

function changeMark(name, tag) {
  return Mark.create({
    name,
    inclusive: false, // typing next to a change is not part of it
    addAttributes() {
      return {
        by: { default: '', parseHTML: (element) => element.getAttribute('data-by') ?? '', renderHTML: ({ by }) => ({ 'data-by': by }) },
        at: { default: 0, parseHTML: (element) => Number(element.getAttribute('data-at')) || 0, renderHTML: ({ at }) => ({ 'data-at': at }) },
      };
    },
    parseHTML() {
      return [{ tag: `${tag}[data-change]`, priority: 60 }]; // before "strike", which reads <del> too
    },
    renderHTML({ HTMLAttributes }) {
      return [tag, mergeAttributes({ 'data-change': name }, HTMLAttributes), 0];
    },
  });
}

export const Insertion = changeMark('insertion', 'ins');
export const Deletion = changeMark('deletion', 'del');

const isDeleted = (node) => node.marks.some((mark) => mark.type.name === 'deletion');
const isInserted = (node) => node.marks.some((mark) => mark.type.name === 'insertion');

/**
 * The deleted content that has to stay visible. Text that was only an insertion
 * so far is really gone, and so is a deleted picture or page break. The first
 * and last block are kept even when empty, because the slice is open there.
 */
function keepDeleted(fragment, mark, openStart, openEnd) {
  const kept = [];
  let hasText = false;
  fragment.forEach((node, _offset, index) => {
    if (node.isInline) {
      if (isInserted(node)) return;
      kept.push(isDeleted(node) ? node : node.mark(mark.addToSet(node.marks)));
      hasText = true;
      return;
    }
    if (node.isLeaf) return;
    const first = index === 0 && openStart > 0;
    const last = index === fragment.childCount - 1 && openEnd > 0;
    const markable = !node.isTextblock || node.type.allowsMarkType(mark.type);
    const inner = markable ? keepDeleted(node.content, mark, first ? openStart - 1 : 0, last ? openEnd - 1 : 0)
      : { content: Fragment.empty, hasText: false };
    if (!inner.hasText && !first && !last) return;
    hasText ||= inner.hasText;
    kept.push(node.copy(inner.content));
  });
  return { content: Fragment.fromArray(kept), hasText };
}

const trackKey = new PluginKey('documendTrackChanges');

export const TrackChanges = Extension.create({
  name: 'trackChanges',

  addStorage() {
    return { on: false, by: '' };
  },

  addCommands() {
    return {
      setTrackChanges: (on, by = '') => () => {
        this.storage.on = on;
        this.storage.by = by;
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const { storage } = this;
    return [new Plugin({
      key: trackKey,
      appendTransaction(transactions, oldState, newState) {
        if (!storage.on) return null;
        const edits = transactions.filter((tr) => tr.docChanged);
        if (!edits.length || edits.some((tr) => tr.getMeta(UNTRACKED) || isHistoryTransaction(tr)
          || tr.getMeta('preventUpdate') !== undefined)) return null; // setContent: another document

        const { insertion, deletion } = newState.schema.marks;
        const about = { by: storage.by, at: Math.floor(Date.now() / TIME_STEP) * TIME_STEP };
        const steps = edits.flatMap((tr) => tr.steps.map((step, index) => ({ step, before: tr.docs[index] })));
        const maps = new Mapping(steps.map(({ step }) => step.getMap()));
        const { tr } = newState;

        steps.forEach(({ step, before }, index) => {
          if (!(step instanceof ReplaceStep)) return; // formatting and structure
          const { parent } = before.resolve(step.from);
          if (parent.isTextblock && !parent.type.allowsMarkType(deletion)) return; // a code block cannot hold marks
          const rest = maps.slice(index + 1);
          const here = (pos, side) => tr.mapping.map(rest.map(pos, side), side);

          if (step.slice.size) {
            const from = here(step.from, -1);
            const to = here(step.from + step.slice.size, 1);
            if (to > from) {
              tr.removeMark(from, to, deletion);
              tr.addMark(from, to, insertion.create(about));
            }
          }
          if (step.to <= step.from) return;
          const gone = before.slice(step.from, step.to);
          const kept = keepDeleted(gone.content, deletion.create(about), gone.openStart, gone.openEnd);
          if (!kept.hasText) return;
          const at = here(step.from, -1);
          const size = tr.doc.content.size;
          tr.replace(at, at, new Slice(kept.content, gone.openStart, gone.openEnd));
          if (step.slice.size) return;
          // After Backspace the cursor belongs in front of the crossed-out text, after Delete behind it.
          const forwards = oldState.selection.empty && oldState.selection.head === step.from;
          const cursor = forwards ? at + (tr.doc.content.size - size) : at;
          tr.setSelection(TextSelection.near(tr.doc.resolve(cursor), forwards ? 1 : -1));
        });
        return tr.docChanged ? untracked(tr) : null;
      },
    })];
  },
});

/* ---------------------------------------------------------------------------
   Reading and settling changes
   ------------------------------------------------------------------------- */

/** Every change, one entry per run of text: { from, to, type, by, at }. */
export function listChanges(doc, from = 0, to = doc.content.size) {
  const changes = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true;
    const mark = node.marks.find(({ type }) => type.name === 'insertion' || type.name === 'deletion');
    if (!mark) return false;
    const last = changes.at(-1);
    const end = pos + node.nodeSize;
    if (last && last.to === pos && last.type === mark.type.name && last.by === mark.attrs.by) last.to = end;
    else changes.push({ from: pos, to: end, type: mark.type.name, by: mark.attrs.by, at: mark.attrs.at });
    return false;
  });
  return changes;
}

/** The changes the selection touches, or the one the cursor is in or right next to. */
export function changesAtSelection({ doc, selection }) {
  const { from, to, empty } = selection;
  return listChanges(doc).filter((change) => (empty
    ? change.from <= from && change.to >= from
    : change.from < to && change.to > from)).slice(0, empty ? 1 : undefined);
}

/** Removes text, and the paragraph around it when nothing else was in it. */
function removeText(tr, from, to) {
  const $from = tr.doc.resolve(from);
  let depth = $from.depth;
  if (from > $from.start(depth) || to < $from.end(depth)) {
    tr.delete(from, to);
    return;
  }
  while (depth > 1 && $from.node(depth - 1).childCount === 1 && !$from.node(depth - 1).type.spec.tableRole) depth -= 1;
  const parent = $from.node(depth - 1);
  if (parent.childCount > 1 && !$from.node(depth).type.spec.tableRole) tr.delete($from.before(depth), $from.after(depth));
  else tr.delete(from, to);
}

/** Accepts or rejects the given changes. Returns how many. */
export function settleChanges(editor, accept, changes = listChanges(editor.state.doc)) {
  if (!changes.length) return 0;
  const { tr } = editor.state;
  [...changes].reverse().forEach(({ from, to, type }) => {
    const keep = (type === 'insertion') === accept;
    if (keep) tr.removeMark(from, to, editor.schema.marks[type]);
    else removeText(tr, from, to);
  });
  editor.view.dispatch(untracked(tr));
  return changes.length;
}
