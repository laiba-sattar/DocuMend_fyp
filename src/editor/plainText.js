/**
 * plainText.js — the document as plain text, from Tiptap JSON (editor.getJSON()).
 *
 * Bullets, numbers and ticks are written out, table cells are separated by
 * tabs, and text that is marked as deleted (track changes) is left out: a .txt
 * file cannot show it as deleted, so it would read as if it still belonged.
 */
const isDeleted = (node) => (node.marks ?? []).some((mark) => mark.type === 'deletion');

function inline(node) {
  return (node.content ?? []).map((child) => {
    if (child.type === 'hardBreak') return '\n';
    if (child.type !== 'text' || isDeleted(child)) return '';
    return child.text;
  }).join('');
}

/** The first line starts with `first`, the others are moved in by as much. */
const hang = (text, first) => first + text.split('\n').join(`\n${' '.repeat(first.length)}`);

function list(node) {
  const start = Number(node.attrs?.start) || 1;
  return (node.content ?? []).map((item, index) => {
    const mark = node.type === 'orderedList' ? `${start + index}. `
      : node.type === 'taskList' ? (item.attrs?.checked ? '[x] ' : '[ ] ') : '- ';
    return hang((item.content ?? []).map(block).filter((text) => text !== null).join('\n'), mark);
  }).join('\n');
}

/** One block as text, or null when it has none. */
function block(node) {
  switch (node.type) {
    case 'paragraph':
    case 'heading':
    case 'codeBlock':
      return inline(node);
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return list(node);
    case 'blockquote':
      return blocksOf(node).split('\n').map((text) => `> ${text}`.trimEnd()).join('\n');
    case 'table':
      return (node.content ?? []).map((row) => (row.content ?? [])
        .map((cell) => blocksOf(cell, '\n').replace(/\s*\n\s*/g, ' ').trim()).join('\t')).join('\n');
    case 'image':
      return node.attrs?.alt ? `[Picture: ${node.attrs.alt}]` : '[Picture]';
    case 'tableOfContents':
      return (node.content ?? []).map((child) => ' '.repeat((child.attrs?.indent || 0) * 2) + inline(child)).join('\n');
    case 'horizontalRule':
      return null;
    default:
      return node.content ? blocksOf(node) : null;
  }
}

const blocksOf = (node, between = '\n\n') => (node.content ?? []).map(block).filter((text) => text !== null).join(between);

export function toPlainText(json) {
  return blocksOf(json ?? {}).trim();
}
