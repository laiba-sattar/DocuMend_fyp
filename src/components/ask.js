/**
 * ask.js — the question before something that is hard to take back:
 *
 *   if (!await ask({ title: 'Delete folder?', text: '…', action: 'Delete' })) return;
 *
 * AskDialog.jsx shows it. Use this, never the browser's own confirm(), alert()
 * or prompt(): those cannot be styled, and the linter refuses them.
 */
let open = null; // the question on the screen
let count = 0;
const listeners = new Set();

const show = (question) => {
  open = question;
  listeners.forEach((callback) => callback());
};

export const openQuestion = () => open;
export const subscribeQuestion = (callback) => {
  listeners.add(callback);
  return () => listeners.delete(callback);
};

/**
 * Resolves to true or false. `text` is a paragraph or a list of them, `action`
 * the words on the button that goes ahead, and `word` something that has to be
 * typed first. `danger: false` is for what can be put right afterwards.
 */
export function ask({ title, text, action, word = '', danger = true }) {
  answer(open, false);
  return new Promise((resolve) => {
    count += 1;
    show({ id: count, title, text: [text].flat(), action, word, danger, resolve });
  });
}

/** Only the question on the screen can be answered, and only once. */
export function answer(question, sure) {
  if (!question || question !== open) return;
  show(null);
  question.resolve(sure);
}

/** The same question wherever a document can be deleted. */
export const askToDelete = (doc) => ask({
  title: 'Delete document?',
  text: [`“${doc.title}” and its saved versions will be deleted.`, 'This cannot be undone.'],
  action: 'Delete',
});
