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
| `checks` | `[]` | no longer asked for; older documents may hold names of checks, which nothing reads |
| `tint` | `"sage"` | card colour |
| `format` | `"DOCX"` | label on the card |
| `content` | `"<p>…</p>"` | HTML from the Tiptap editor (`editor.getHTML()`); `""` when the text is in `sealed` (version 6) |
| `wordCount` | `0` | |
| `status` | `"draft"` | `draft` / `done` |
| `syncStatus` | `"local"` | `local` / `queued` / `synced` (S9) |
| `ownerId` | `"cm4…"` | the account that made it (since 21 Dec 2026). No other account in this browser sees, sends, seals or erases it (`src/storage/owner.js`). Older records have none until an account that has them in its list, or is the first to send them, signs in; `"another-account"` when the server only says it is not this one's. Not indexed |
| `issueCount` | `0` | set by the engine (S6) |
| `createdAt`, `updatedAt` | `1789000000000` | |

#### What the HTML may hold

`sanitizeHtml()` in `src/storage/html.js` is the full list. Besides ordinary
headings, lists, tables and formatting:

| HTML | Meaning |
|---|---|
| `<img src="data:image/…" alt data-width>` | a picture, stored inside the document; width in percent of the page |
| `data-anchor`, `data-bookmark` on a paragraph or heading | a place something can jump to, and its bookmark name |
| `<a data-jump="…">` | a cross-reference to the `data-anchor` with that value |
| `<div data-toc>` | the list of contents |
| `<ins data-change>`, `<del data-change>` with `data-by`, `data-at` | a tracked insertion or deletion, who made it and when |

Older documents have none of these and need no migration.

### `folders`
Indexed: `id` (key), `parentId`, `name`

| Field | Example | Notes |
|---|---|---|
| `id` | `"9ab1…"` | primary key; `"root"` is never stored |
| `name` | `"Legal drafts"` | |
| `color` | `"gold"` | saffron, sage, coral, lavender, sky, gold |
| `parentId` | `"root"` | |
| `ownerId` | `"cm4…"` | the account that made it (since 24 Dec 2026). An older folder goes to the account that has something in it; an empty one is shown to everybody |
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

Since 21 Dec 2026 each `remoteDocs` row also has `blobVersion`: which version of
the encrypted copy the server holds, or `null` when it holds none. When it is
higher than `version` in `blobMeta`, another device saved newer text
(`newerElsewhere()` in `src/sync/blobs.js`). It is not indexed, so it needed no
new Dexie version.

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

## Version 7 (S9, documents shared between accounts)

Repeats every store and adds one. A document shared *with* this account is not
stored in this browser at all; it is read from the server each time.

### `shares`
Indexed: `docId` (key)

One row per document this account shares. Written only by
`src/share/sharedDocs.js`.

| Field | Notes |
|---|---|
| `docId`, `userId` | the document, and the account that shares it |
| `shareId` | its id on the server |
| `ownerKey`, `keyVersion`, `rekeyNeeded` | the document's key, sealed with the vault key; its number; whether it must be replaced because someone was removed |
| `revision` | the server's revision the text here is based on; `null` when not known yet |
| `hash`, `receivedHash` | SHA-256 of the title and text both sides had then; the second only when that text came from somebody else |
| `remoteRevision`, `remoteBy` | the newest revision on the server, and who made it (`null`: this account) |
| `pending` | when the text here last changed and was not sent yet, or `0` |
| `problem` | why the last text could not be sent, or `null` |
| `comments`, `commentRevision` | how many comments it has, and the server's number that goes up with each change to them |
| `links` | `[{ id, secret, name, expiresAt }]`: the links that open it without an account; `secret` is sealed with the vault key and `name` with the link's own key. Missing on rows written before 24 Dec 2026: read it as none |
| `people` | `[{ id, email, permission, publicKey, code, keyChanged }]`; `code` is the safety code seen when the document was shared |

### On the server (Prisma)

| Table | Holds |
|---|---|
| `UserKey` | an account's public key, its private key sealed with the vault key, and `discoverable` (Settings → Receive shared documents) |
| `SharedDocument` | title and text, sealed with the document's own key; `ownerKey`; `keyVersion`, `revision`, `commentRevision` |
| `ShareGrant` | one person's access: `VIEW` or `EDIT`, and the document's key locked with their public key |
| `ShareLink` | a link that opens the document without an account: a hash of the token its reader sends, the document's key and the reader's name locked with the link's secret, that secret sealed with the owner's vault key, `expiresAt` |
| `SharedComment` | one comment or reply: its words and the words it is about, sealed with the document's key; who wrote it (`authorId`, or `linkId` for someone with a link; both are empty once that link is deleted), when, `parentId`, `resolvedAt`, `keyVersion` |

The server can see who shares with whom, the permission, dates and sizes, and
who commented on which document and when. It cannot read titles, text,
comments or the names of links.

A comment is not a mark in the text, so someone who may only view can write one.
It carries the words it is about and 40 characters from either side
(`src/share/comments.js`). When the document gets a new key, the owner's browser
seals every comment again in the same request. A share that has comments is only
deleted when its owner asks for that, or deletes the document.

A link looks like `/read#` and 32 hexadecimal digits, a random secret
(`src/share/linkKeys.js`). Two things are made from it with HKDF: a key, which
opens the document's key, and a token, which the reader's browser sends and the
server compares with its hash. The secret itself is never sent. A wrong, an
expired and a deleted link all get the same answer. Whoever has the link can
read and comment, but not change the text. When a link or a person is removed,
the document gets a new key, and the owner's browser locks it for every link
that is left.

What the encryption does and does not promise (`src/share/accountKeys.js`):

- A copied or leaked database is unreadable without somebody's sync password.
- The owner is protected from a server that lies: their own copy of the key and
  the pair of keys are tied to the vault key, and other people's keys can be
  compared with the safety code.
- A reader has no such check of the *owner*. A dishonest server could show them
  a document it made up, and read what they type into it. Signed documents
  would close that, and are not built.

## Planned (add as the next `db.version(n)`, never by editing an earlier one)

| Store | Section | Holds |
|---|---|---|
| `analysis` | S6 | issues found per document: type, character range, confidence, status |
| `citations` | S8 | built as `referenceCache` in version 5 (above) |
| `auditLog` | S3 | built in version 6 (above) |
| `syncQueue` | S9 | document id, checksum, retry count, status |
| `keys` | S3 | built as `vaults` in version 6 (above) |
