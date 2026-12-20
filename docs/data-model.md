# DocuMend data model (browser storage)

Everything a user writes is stored in the browser's IndexedDB, in one database
called `documend`, through [Dexie](https://dexie.org). Pages never talk to the
database directly — they call the functions in `src/storage/`.

Timestamps are milliseconds since 1970 (`Date.now()`). Ids are random UUIDs.

## Version 1 (now)

### `documents`
Indexed: `id` (key), `folderId`, `category`, `updatedAt`

| Field | Example | Notes |
|---|---|---|
| `id` | `"3f2c…"` | primary key |
| `title` | `"FYP Phase 2 Report"` | |
| `type` | `"Thesis"` | from the Create document screen: Thesis, Research paper, Legal, Report, Other |
| `category` | `"Academic"` | derived from `type`; used by the My documents filter chips |
| `folderId` | `"root"` | `"root"` or a `folders.id` |
| `checks` | `["grammar","contradiction"]` | analyses picked at setup |
| `tint` | `"sage"` | card colour |
| `format` | `"DOCX"` | label on the card |
| `content` | `"<p>…</p>"` | HTML from the Tiptap editor (`editor.getHTML()`); `""` when the text is in `sealed` (version 6) |
| `wordCount` | `0` | |
| `status` | `"draft"` | `draft` / `done` |
| `syncStatus` | `"local"` | `local` / `queued` / `synced` (S9) |
| `issueCount` | `0` | set by the engine (S6) |
| `createdAt`, `updatedAt` | `1789000000000` | |

### `folders`
Indexed: `id` (key), `parentId`, `name`

| Field | Example | Notes |
|---|---|---|
| `id` | `"9ab1…"` | primary key; `"root"` is never stored |
| `name` | `"Legal drafts"` | |
| `color` | `"gold"` | saffron, sage, coral, lavender, sky, gold |
| `parentId` | `"root"` | |
| `createdAt` | | |

### `versions`
Indexed: `id` (key), `docId`, `createdAt`

| Field | Example | Notes |
|---|---|---|
| `id` | | primary key |
| `docId` | | the document it belongs to |
| `kind` | `"auto"` | `auto` (timer) or `manual` (named snapshot) |
| `label`, `note` | `"Before supervisor review"` | manual snapshots only |
| `content` | | full copy of the document at that moment; `""` when the text is in `sealed` (version 6) |
| `wordCount` | | |
| `createdAt` | | |

### `settings`
Indexed: `key` (key). One row per setting, e.g. `{ key: "hybridMode", value: "offline" }`.

## Version 5 (S8, checking references online)

Versions 2 to 4 added `syncQueue`, `remoteDocs`, `shareKeys`, `blobQueue` and
`blobMeta`; see the comments in `src/storage/db.js`. Version 5 repeats all of
them and adds one store.

### `referenceCache`
Indexed: `key` (key), `checkedAt`

What came back when a reference was looked up online, so the same reference is
never asked about twice. Written only while "Check references online" is on in
Settings, and emptied when it is turned off.

| Field | Example | Notes |
|---|---|---|
| `key` | `"9c1f…"` | SHA-256 (hex) of what was asked: `doi:10.1038/nature14539`, or `title:<title words>\|<surname>` |
| `outcome` | `"found"` | `found` or `not-found` |
| `record` | `{ doi, title, authors, years, source }` | the published record (public metadata); `null` when not found |
| `sources` | `["crossref", "doi.org"]` | which services answered |
| `checkedAt` | `1789000000000` | a `found` answer is kept 90 days, `not-found` 7 days |

A service that did not answer (offline, rate limit) is never cached, so the
next check asks again.

## Version 6 (S3, text encrypted in the browser)

Repeats every store and adds two. Two optional fields are added to `documents`
and `versions`; a record has either plain `content` or these:

| Field | Example | Notes |
|---|---|---|
| `sealed` | `{ v: 1, keyId, iv, ciphertext }` | the text, AES-256-GCM under the account's vault key; `content` is then `""` |
| `sealed.keyId` | `"3c6b…"` | 16 hex digits of a SHA-256 of the key; tells "another account's text" from "damaged" |
| `contentLength` | `5120` | length of the text, so sizes and "is it empty" need no password |

Titles, folder names, dates, word counts and version labels and notes stay
readable, because the library shows them while the text is locked.

### `vaults`
Indexed: `userId` (key)

| Field | Notes |
|---|---|
| `userId` | the account |
| `record` | the same locked key the server keeps: useless without the sync password or the backup code |

A row means this account's text is encrypted in this browser. No row (no sync
password) means text is stored plain, as before version 6.

### `auditLog`
Indexed: `seq` (auto-increment key)

| Field | Example | Notes |
|---|---|---|
| `seq` | `12` | order of writing |
| `at` | `1789000000000` | |
| `userId` | | whose entry it is; Settings shows only the signed-in account's |
| `event` | `"export"` | one of `EVENTS` in `src/storage/auditLog.js` |
| `docId`, `detail` | `"3f2c…"`, `"docx"` | never text, never a title |
| `prev`, `hash` | | SHA-256 chain: each entry hashes the one before it |

### Encrypting what was already there

There is no Dexie upgrade step, because the text can only be sealed once the
password has been entered. After every unlock, `sealStoredText()` goes through
the records that are still plain, one at a time: encrypt, open the result and
compare it with the original, then replace the record only if its text has not
changed in the meantime. `updatedAt` is not touched. If the tab closes halfway,
each record is either still plain or fully sealed, and the next unlock carries
on. `scripts/at-rest.test.mjs` stops the migration after every possible number
of writes and checks that all the text is still there.

## Planned (add as the next `db.version(n)`, never by editing an earlier one)

| Store | Section | Holds |
|---|---|---|
| `analysis` | S6 | issues found per document: type, character range, confidence, status |
| `citations` | S8 | built as `referenceCache` in version 5 (above) |
| `auditLog` | S3 | built in version 6 (above) |
| `syncQueue` | S9 | document id, checksum, retry count, status |
| `keys` | S3 | built as `vaults` in version 6 (above) |
