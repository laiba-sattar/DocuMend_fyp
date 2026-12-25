import { Unlock } from 'lucide-react';
import { requestUnlock } from '../storage/vaultSession';

const CHANGED_BY = { owner: 'The owner', you: 'You, in another tab or on another device,', someone: 'Someone else' };

/**
 * What someone has to know or decide about a document shared with them (S9),
 * above its text: `shared` comes from share/useSharedDocument.js, and the look
 * from the page that shows it.
 */
export default function SharedNotes({ shared, className }) {
  const { conflict, notice, remedy } = shared;
  return (
    <>
      {conflict && (
        <div className={className} role="alert">
          <p>
            {CHANGED_BY[conflict.changedBy]} changed this document while you were writing, so your
            last change is not saved.{' '}
            {conflict.changedBy === 'owner'
              ? 'If you keep yours, theirs stays in the owner’s Version history.'
              : `If you keep ${conflict.changedBy === 'you' ? 'this one, the other' : 'yours, theirs'} may be gone for good.`}
          </p>
          <button type="button" onClick={shared.reload}>Load {conflict.changedBy === 'you' ? 'the other' : 'theirs'}, drop my last change</button>
          <button type="button" onClick={shared.keepMine}>Keep {conflict.changedBy === 'you' ? 'this one' : 'mine'}</button>
        </div>
      )}
      {notice && (
        <div className={className} role="status">
          <p>{notice}</p>
          {remedy === 'unlock' && <button type="button" onClick={() => requestUnlock()}><Unlock size={14} /> Unlock</button>}
          {remedy === 'retry' && <button type="button" onClick={shared.reload}>Try again</button>}
        </div>
      )}
    </>
  );
}
