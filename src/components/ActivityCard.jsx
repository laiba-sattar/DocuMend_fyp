import { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { EVENTS, listEvents, logIsIntact } from '../storage/auditLog';
import { listDocuments } from '../storage/documents';
import { formatModified } from '../storage/format';

const SHOWN = 12;

/** Settings → Account: the activity log kept in this browser (storage/auditLog.js). */
export default function ActivityCard() {
  const events = useLiveQuery(() => listEvents(SHOWN), []);
  const documents = useLiveQuery(listDocuments, []) ?? [];
  const titles = new Map(documents.map((doc) => [doc.id, doc.title]));

  // null until it has been checked, then whether every entry is as it was written.
  const [intact, setIntact] = useState(null);
  useEffect(() => {
    let alive = true;
    logIsIntact().then((value) => { if (alive) setIntact(value); }).catch(() => {});
    return () => { alive = false; };
  }, [events]);

  return (
    <div className="set-v2-card-glass set-v2-mb-24">
      <div className="set-v2-diag-head">
        <div className="set-v2-diag-title-wrap">
          <History size={18} className="set-v2-accent-icon" />
          <div>
            <h4>Recent activity in this browser</h4>
            <p>
              Sign-ins, exports, shares and sync. The list stays here, is never sent anywhere and holds
              none of your text. Entries are only ever added, and each one is chained to the last, so an
              edited entry shows.
            </p>
          </div>
        </div>
      </div>

      {intact === false && (
        <p className="set-v2-field-note" role="alert">An entry in this list was changed or removed after it was written.</p>
      )}
      {events?.length === 0 && <p className="set-v2-field-note">Nothing yet.</p>}
      {events?.length > 0 && (
        <ul className="set-v2-activity">
          {events.map((entry) => (
            <li key={entry.seq}>
              <span>
                {EVENTS[entry.event] ?? entry.event}
                {entry.docId && ` · ${titles.get(entry.docId) ?? 'a document no longer here'}`}
                {entry.detail && ` · ${entry.detail}`}
              </span>
              <time dateTime={new Date(entry.at).toISOString()}>{formatModified(entry.at)}</time>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
