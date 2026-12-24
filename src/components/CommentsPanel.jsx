import { useEffect, useRef, useState } from 'react';
import { Check, MessageSquarePlus, MessageSquareText, Reply, RotateCcw, Trash2 } from 'lucide-react';
import { MAX_COMMENT } from '../share/comments.js';
import { shareMessage } from '../share/sharedDocs';
import { ask } from './ask';
import './comments-panel.css';

const when = (date) => new Date(date).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** A box to write in. Keeps the words when they could not be sent. */
function Composer({ label, button, onSend, onCancel }) {
  const [id] = useState(() => crypto.randomUUID()); // one for every try, so a comment sent twice is kept once
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const send = async (event) => {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    setProblem('');
    try {
      await onSend(id, text);
      onCancel(); // sent, so there is nothing left to write
    } catch (error) {
      setProblem(shareMessage(error, 'The comment could not be sent. Try again.'));
      setBusy(false);
    }
  };

  return (
    <form className="comment-form" onSubmit={send}>
      <textarea
        aria-label={label}
        placeholder={label}
        dir="auto"
        rows={3}
        maxLength={MAX_COMMENT}
        value={text}
        onChange={(event) => setText(event.target.value)}
        autoFocus
      />
      {problem && <p className="comment-problem" role="alert">{problem}</p>}
      <div className="comment-actions">
        <button type="submit" className="comment-send" disabled={busy || !text.trim()}>{busy ? 'Sending…' : button}</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function Words({ comment }) {
  const { author } = comment;
  return (
    <>
      <p className="comment-by">
        <strong title={author.email}>{author.isYou ? 'You' : comment.by && author.viaLink ? comment.by : author.name}</strong>
        {author.isOwner && <span className="comment-owner">Owner</span>}
        {author.viaLink && !author.isYou && <span className="comment-owner">Link</span>}
        <time dateTime={comment.createdAt}>{when(comment.createdAt)}</time>
      </p>
      <p className="comment-text" dir="auto">{comment.text ?? <em>This comment could not be opened.</em>}</p>
    </>
  );
}

function Thread({ thread, comments, isOwner }) {
  const [replying, setReplying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const card = useRef(null);
  const isCurrent = comments.selected === thread.id;
  const isLost = !thread.resolvedAt && thread.quote && !comments.places.has(thread.id);

  useEffect(() => { if (isCurrent) card.current.scrollIntoView({ block: 'nearest' }); }, [isCurrent]);

  const run = async (action, fallback) => {
    setBusy(true);
    setProblem('');
    try {
      await action();
    } catch (error) {
      setProblem(shareMessage(error, fallback));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (comment) => {
    const text = `${comment.replies?.length ? 'The comment and its replies' : 'The comment'} will be deleted. This cannot be undone.`;
    if (await ask({ title: 'Delete comment?', text, action: 'Delete' })) run(() => comments.remove(comment.id), 'It could not be deleted. Try again.');
  };
  const deleteButton = (comment) => (isOwner || comment.author.isYou) && (
    <button type="button" onClick={() => remove(comment)} disabled={busy}><Trash2 size={13} /> Delete</button>
  );

  return (
    <li ref={card} className={`comment-card ${isCurrent ? 'is-current' : ''}`}>
      {thread.quote
        ? <button type="button" className="comment-quote" dir="auto" onClick={() => comments.show(thread.id)}>{thread.quote}</button>
        : <p className="comment-about">Whole document</p>}
      {isLost && <p className="comment-about">This text has changed.</p>}
      <Words comment={thread} />

      {thread.replies.length > 0 && (
        <ul className="comment-replies">
          {thread.replies.map((reply) => (
            <li key={reply.id}>
              <Words comment={reply} />
              <div className="comment-actions">{deleteButton(reply)}</div>
            </li>
          ))}
        </ul>
      )}

      {problem && <p className="comment-problem" role="alert">{problem}</p>}
      {replying ? (
        <Composer
          label="Write a reply"
          button="Reply"
          onSend={(commentId, text) => comments.add({ commentId, parentId: thread.id, text })}
          onCancel={() => setReplying(false)}
        />
      ) : (
        <div className="comment-actions">
          {!thread.resolvedAt && <button type="button" onClick={() => setReplying(true)} disabled={busy}><Reply size={13} /> Reply</button>}
          <button type="button" onClick={() => run(() => comments.resolve(thread.id, !thread.resolvedAt), 'That could not be changed. Try again.')} disabled={busy}>
            {thread.resolvedAt ? <><RotateCcw size={13} /> Reopen</> : <><Check size={13} /> Resolve</>}
          </button>
          {deleteButton(thread)}
        </div>
      )}
    </li>
  );
}

/**
 * The comments on a shared document (S9): the "Comments" tab of the owner's
 * review panel, and the side of the reader's page. `comments` comes from
 * share/useComments.js, which also draws them in the text.
 */
export default function CommentsPanel({ comments, isOwner = false }) {
  const { threads, places, draft, problem } = comments;
  const [showResolved, setShowResolved] = useState(false);

  // In the order of the text; those without a place in it come last.
  const placeOf = ({ id }) => places.get(id)?.from ?? Infinity;
  const open = (threads ?? []).filter((thread) => !thread.resolvedAt)
    .sort((a, b) => (placeOf(a) === placeOf(b) ? 0 : placeOf(a) - placeOf(b)));
  const resolved = (threads ?? []).filter((thread) => thread.resolvedAt);
  const list = (items) => (
    <ul className="comment-list">
      {items.map((thread) => <Thread key={thread.id} thread={thread} comments={comments} isOwner={isOwner} />)}
    </ul>
  );

  return (
    <div className="comments-panel">
      {draft ? (
        <div className="comment-card is-current">
          {draft.quote ? <p className="comment-quote" dir="auto">{draft.quote}</p> : <p className="comment-about">Whole document</p>}
          <Composer
            key={draft.id}
            label="Write a comment"
            button="Comment"
            onSend={(commentId, text) => comments.add({ commentId, text, place: draft })}
            onCancel={comments.cancelDraft}
          />
        </div>
      ) : (
        <button type="button" className="comment-new" onMouseDown={(event) => event.preventDefault()} onClick={comments.startDraft}>
          <MessageSquarePlus size={15} /> Add comment
        </button>
      )}

      {problem && (
        <p className="comment-problem" role="alert">
          {problem} <button type="button" onClick={comments.reload}>Try again</button>
        </p>
      )}
      {!threads && !problem && <p className="comment-about" role="status">Loading comments…</p>}
      {threads && !open.length && !draft && (
        <p className="comment-empty"><MessageSquareText size={18} /> {resolved.length ? 'No open comments' : 'No comments yet'}</p>
      )}
      {list(open)}

      {resolved.length > 0 && (
        <>
          <button type="button" className="comment-more" aria-expanded={showResolved} onClick={() => setShowResolved((value) => !value)}>
            {showResolved ? 'Hide resolved' : `Show resolved (${resolved.length})`}
          </button>
          {showResolved && list(resolved)}
        </>
      )}
    </div>
  );
}
