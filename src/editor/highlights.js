/**
 * highlights.js — coloured marks drawn over the text without changing it.
 *
 * Highlights are ProseMirror "decorations": they are painted on screen but
 * are never saved into the document. Each set belongs to a named group, so
 * the find bar ("find"), the analysis engine ("issues") and the comments on a
 * shared document ("comments") can each replace their own marks without
 * touching the others'.
 *
 *   editor.commands.setHighlights('find', [{ from, to, className }])
 *   editor.commands.setHighlights('issues', [{ from, to, className: 'editor-heatmap-mark heatmap-contradiction', id: 'issue-1' }])
 *   editor.commands.clearHighlights('find')
 *
 * Marks follow the text as the user types (their positions are mapped
 * through every edit). Clicking a mark that has an `id` calls the
 * `onHighlightClick(id, group)` option. Hovering one calls
 * `onHighlightHover(id, group, rect)` — `rect` is the hovered word's own
 * bounding box, in viewport coordinates, for positioning a popover next to
 * it; hovering away from every mark calls it with `null`.
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export const highlightsKey = new PluginKey('documendHighlights');

function combine(doc, groups) {
  return DecorationSet.create(doc, Object.values(groups).flatMap((set) => set.find()));
}

export const DocumentHighlights = Extension.create({
  name: 'documendHighlights',

  addOptions() {
    return { onHighlightClick: null, onHighlightHover: null };
  },

  addCommands() {
    return {
      setHighlights: (group, ranges) => ({ tr, dispatch }) => {
        if (dispatch) tr.setMeta(highlightsKey, { group, ranges });
        return true;
      },
      clearHighlights: (group) => ({ tr, dispatch }) => {
        if (dispatch) tr.setMeta(highlightsKey, { group, ranges: [] });
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const extension = this;
    return [
      new Plugin({
        key: highlightsKey,
        state: {
          init: (_config, state) => ({ groups: {}, all: DecorationSet.create(state.doc, []) }),
          apply(tr, value) {
            const meta = tr.getMeta(highlightsKey);
            if (!meta && !tr.docChanged) return value;

            let groups = value.groups;
            if (tr.docChanged) {
              groups = Object.fromEntries(
                Object.entries(groups).map(([name, set]) => [name, set.map(tr.mapping, tr.doc)]),
              );
            }
            if (meta) {
              const size = tr.doc.content.size;
              const decorations = meta.ranges
                .filter((range) => range.from >= 0 && range.to <= size && range.to > range.from)
                .map((range) => Decoration.inline(
                  range.from,
                  range.to,
                  {
                    class: range.className || 'editor-find-match',
                    ...(range.id ? { 'data-highlight-id': range.id } : {}),
                  },
                  { id: range.id ?? null, group: meta.group },
                ));
              groups = { ...groups, [meta.group]: DecorationSet.create(tr.doc, decorations) };
            }
            return { groups, all: combine(tr.doc, groups) };
          },
        },
        props: {
          decorations(state) {
            return highlightsKey.getState(state).all;
          },
          handleClick(view, pos) {
            const onClick = extension.options.onHighlightClick;
            if (!onClick) return false;
            const hit = highlightsKey.getState(view.state).all.find(pos, pos).find((d) => d.spec.id);
            if (hit) onClick(hit.spec.id, hit.spec.group);
            return false; // still let the cursor move there
          },
          handleDOMEvents: {
            mousemove(view, event) {
              const onHover = extension.options.onHighlightHover;
              if (!onHover) return false;
              const marked = event.target.closest?.('[data-highlight-id]');
              if (!marked) {
                onHover(null);
                return false;
              }
              const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
              // Two groups can mark the same word, so each of them is told.
              const hits = pos ? highlightsKey.getState(view.state).all.find(pos.pos, pos.pos).filter((d) => d.spec.id) : [];
              hits.forEach(({ spec }) => onHover(spec.id, spec.group, marked.getBoundingClientRect()));
              if (!hits.length) onHover(null);
              return false;
            },
            mouseleave(_view) {
              extension.options.onHighlightHover?.(null);
              return false;
            },
          },
        },
      }),
    ];
  },
});

/**
 * Every case-insensitive match of `query` inside the document's text, as
 * { from, to }. A paragraph is searched as a whole, so a word is found even
 * when only a part of it is bold.
 */
export function findRanges(doc, query) {
  if (!query) return [];
  const needle = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const ranges = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // One character for each position, also where a line break sits, so an index is
    // a position. Text marked as deleted (track changes) is not there any more.
    let text = '';
    node.forEach((child) => {
      const gone = !child.isText || child.marks.some((mark) => mark.type.name === 'deletion');
      text += gone ? '\uFFFC'.repeat(child.nodeSize) : child.text;
    });
    for (const match of text.matchAll(needle)) {
      const from = pos + 1 + match.index;
      ranges.push({ from, to: from + match[0].length });
    }
    return false;
  });
  return ranges;
}

/** Replaces every match of `query` with `replacement` in one undoable step. Returns how many were replaced. */
export function replaceAll(editor, query, replacement) {
  const ranges = findRanges(editor.state.doc, query);
  if (!ranges.length) return 0;
  const { tr } = editor.state;
  [...ranges].reverse().forEach((range) => replaceRange(tr, range, replacement));
  editor.view.dispatch(tr);
  return ranges.length;
}

function replaceRange(tr, { from, to }, replacement) {
  if (replacement) tr.insertText(replacement, from, to);
  else tr.delete(from, to);
}

/** Replaces one match. */
export function replaceMatch(editor, range, replacement) {
  const { tr } = editor.state;
  replaceRange(tr, range, replacement);
  editor.view.dispatch(tr);
}
