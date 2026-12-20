/**
 * insertWords.js — puts words into a line of text with the spaces they need.
 *
 * A space goes in front unless there is one already, and behind only when
 * another word follows: "clearly" + "[1]" + "." → "clearly [1]."
 */
export function insertWords(editor, at, text, marks = []) {
  const { parent, parentOffset } = editor.state.doc.resolve(at);
  const before = parent.textBetween(Math.max(0, parentOffset - 1), parentOffset);
  const after = parent.textBetween(parentOffset, Math.min(parent.content.size, parentOffset + 1));
  const space = { type: 'text', text: ' ' };
  editor.chain().focus().insertContentAt(at, [
    ...(/[^\s([“‘"']/.test(before) ? [space] : []),
    { type: 'text', text, marks },
    ...(/[\p{L}\p{N}([“‘]/u.test(after) ? [space] : []),
  ]).run();
}
