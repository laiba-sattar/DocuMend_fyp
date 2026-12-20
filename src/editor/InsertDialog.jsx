/**
 * InsertDialog — the small dialogs behind the editor's Insert and References
 * tabs: link, bookmark, cross-reference, mention and a picture's description.
 *
 * Like FileDialog it only collects values and reuses the workspace modal's
 * classes; the editor decides what to do with them.
 */
import { useEffect, useState } from 'react';
import { Bookmark, Heading, Trash2, X } from 'lucide-react';
import { allowedUrl } from '../storage/html';

const COPY = {
  link: { tab: 'Insert', title: 'Link', action: 'Save link' },
  bookmark: { tab: 'Insert', title: 'Bookmark', action: 'Save bookmark' },
  reference: { tab: 'References', title: 'Cross-reference', action: 'Insert' },
  mention: { tab: 'Insert', title: 'Mention a person', action: 'Insert' },
  picture: { tab: 'Picture', title: 'Describe the picture', action: 'Save' },
};

/** What was typed, as an address that works. Null when it cannot be one. */
function toAddress(value) {
  const typed = value.trim();
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(typed)) return `mailto:${typed}`;
  const address = /^([a-z][a-z\d+.-]*:|\/|#)/i.test(typed) && !/^[^/?#:]+:\d/.test(typed) ? typed : `https://${typed}`;
  return /\s/.test(typed) || !allowedUrl(address) || /^https?:\/*$/i.test(address) ? null : address;
}

/**
 * `start` holds what the dialog opens with:
 *   link       { href, needsText }   bookmark  { name, places }
 *   reference  { places }            picture   { alt }
 *   mention    {}
 */
function InsertDialog({ kind, start, onClose, onSubmit, onGo, onRemove }) {
  const [value, setValue] = useState(start.href ?? start.name ?? start.alt ?? '');
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [chosen, setChosen] = useState(0);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = COPY[kind];
  const places = start.places ?? [];
  const canSubmit = kind === 'picture' || (kind === 'reference' ? places.length > 0 : value.trim().length > 0);

  const submit = (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    if (kind === 'reference') {
      onSubmit({ place: places[chosen] });
      return;
    }
    if (kind === 'link') {
      const href = toAddress(value);
      if (href) onSubmit({ href, text: text.trim() });
      else setProblem('That is not a web address. Write it like example.com or name@example.com.');
      return;
    }
    onSubmit({ value: value.trim() });
  };

  const field = (label, props) => (
    <>
      <label className="dash-modal-label" htmlFor="insert-dialog-value">{label}</label>
      <input
        id="insert-dialog-value"
        autoFocus
        autoComplete="off"
        value={value}
        onChange={(event) => { setValue(event.target.value); setProblem(''); }}
        className="dash-modal-input"
        {...props}
      />
    </>
  );

  return (
    <div className="dash-modal-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <div className="dash-modal" role="dialog" aria-modal="true" aria-labelledby="insert-dialog-title">
        <div className="dash-modal-head">
          <div>
            <p className="dash-modal-kicker">{copy.tab}</p>
            <h2 id="insert-dialog-title" className="dash-modal-title dash-serif">{copy.title}</h2>
          </div>
          <button type="button" onClick={onClose} className="dash-modal-close" aria-label="Close dialog"><X size={17} /></button>
        </div>

        <form onSubmit={submit}>
          {kind === 'link' && (
            <>
              {field('Address', { placeholder: 'example.com', inputMode: 'url' })}
              {start.needsText && (
                <>
                  <label className="dash-modal-label" htmlFor="insert-dialog-text">Text to show (optional)</label>
                  <input id="insert-dialog-text" value={text} onChange={(event) => setText(event.target.value)} className="dash-modal-input" />
                </>
              )}
              {problem && <p className="editor-dialog-problem" role="alert">{problem}</p>}
            </>
          )}

          {kind === 'mention' && (
            <>
              {field('Name', { placeholder: 'e.g. Dr Khan', maxLength: 80 })}
              <p className="dash-modal-text">Writes the name into the text. DocuMend does not send that person a message.</p>
            </>
          )}

          {kind === 'picture' && (
            <>
              {field('Description', { placeholder: 'e.g. Bar chart of survey answers by year' })}
              <p className="dash-modal-text">Read aloud to people who cannot see the picture, and kept in the Word file.</p>
            </>
          )}

          {kind === 'bookmark' && (
            <>
              {field('Name for this paragraph', { placeholder: 'e.g. Sample size', maxLength: 80 })}
              {places.length > 0 && (
                <>
                  <p className="dash-modal-label">In this document</p>
                  <ul className="editor-place-list">
                    {places.map((place) => (
                      <li key={place.pos} className="editor-place">
                        <button type="button" className="editor-place-go" onClick={() => onGo(place)} title="Go to this bookmark"><Bookmark size={13} /><span>{place.label}</span></button>
                        <button type="button" onClick={() => onRemove(place)} aria-label={`Remove bookmark ${place.label}`} title="Remove"><Trash2 size={13} /></button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}

          {kind === 'reference' && (places.length ? (
            <>
              <p className="dash-modal-label">Refer to</p>
              <div className="editor-place-list" role="radiogroup" aria-label="Refer to">
                {places.map((place, index) => (
                  <label key={`${place.kind}-${place.pos}`} className={`editor-place ${chosen === index ? 'is-chosen' : ''}`}>
                    <input type="radio" name="insert-dialog-place" autoFocus={index === 0} checked={chosen === index} onChange={() => setChosen(index)} />
                    {place.kind === 'heading' ? <Heading size={13} /> : <Bookmark size={13} />}
                    <span style={{ paddingLeft: (place.level - 1) * 12 }}>{place.label}</span>
                  </label>
                ))}
              </div>
              <p className="dash-modal-text">Writes its name where the cursor is. Click it later to jump there.</p>
            </>
          ) : (
            <p className="dash-modal-text">There is nothing to refer to yet. Give a section a heading from the Styles gallery, or add a bookmark on the Insert tab.</p>
          ))}

          <div className="dash-modal-actions">
            {kind === 'link' && start.href && (
              <button type="button" onClick={() => onSubmit({ href: null })} className="dash-btn-quiet">Remove link</button>
            )}
            <button type="button" onClick={onClose} className="dash-btn-quiet">Cancel</button>
            <button type="submit" className="dash-btn-primary" disabled={!canSubmit}>{copy.action}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default InsertDialog;
