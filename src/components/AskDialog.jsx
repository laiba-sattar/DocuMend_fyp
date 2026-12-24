import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CircleHelp, TriangleAlert } from 'lucide-react';
import { useTheme } from './theme';
import { answer, openQuestion, subscribeQuestion } from './ask';
import './workspace-chrome.css';
import './ask-dialog.css';

/** Shows what ask() asks. Mounted once, in App. */
export default function AskDialog() {
  const question = useSyncExternalStore(subscribeQuestion, openQuestion);
  return question ? <Dialog key={question.id} question={question} /> : null;
}

/**
 * A real <dialog>: the browser keeps the focus inside, puts it back afterwards,
 * and lays it over any other dialog. Cancel comes first, so it has the focus
 * and Enter alone deletes nothing.
 */
function Dialog({ question }) {
  const { title, text, action, word, danger } = question;
  const { darkMode } = useTheme();
  const [typed, setTyped] = useState('');
  const dialogRef = useRef(null);
  const cancel = () => answer(question, false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const onLeave = () => answer(question, false); // another page: the question is no longer about this one
    dialog.showModal();
    window.addEventListener('popstate', onLeave);
    return () => {
      window.removeEventListener('popstate', onLeave);
      dialog.close();
    };
  }, [question]);

  const Icon = danger ? TriangleAlert : CircleHelp;
  return (
    // The workspace colours are declared on .dash-shell, and this sits outside the page's own.
    <div className={`dash-shell ask-shell ${darkMode ? 'dash-dark' : ''}`}>
      <dialog
        ref={dialogRef}
        className="ask-dialog"
        role="alertdialog"
        aria-labelledby="ask-title"
        aria-describedby="ask-text"
        onCancel={(event) => { event.preventDefault(); cancel(); }}
        onClose={(event) => { if (!event.currentTarget.open) cancel(); }}
        onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }} // not for the dialog underneath
      >
        <form className="dash-modal" onSubmit={(event) => { event.preventDefault(); answer(question, true); }}>
          <span className={`ask-icon ${danger ? 'is-danger' : ''}`} aria-hidden="true"><Icon size={20} /></span>
          <h2 id="ask-title" className="dash-modal-title dash-serif">{title}</h2>
          <div id="ask-text">
            {text.map((paragraph) => <p key={paragraph} className="dash-modal-text">{paragraph}</p>)}
          </div>
          {word && (
            <>
              <label className="dash-modal-label" htmlFor="ask-word">Type {word} to confirm</label>
              <input id="ask-word" className="dash-modal-input" autoComplete="off" value={typed} onChange={(event) => setTyped(event.target.value)} />
            </>
          )}
          <div className="dash-modal-actions">
            <button type="button" className="dash-btn-quiet" onClick={cancel}>Cancel</button>
            <button type="submit" className={`dash-btn-primary ${danger ? 'ask-danger' : ''}`} disabled={typed !== word}>{action}</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
