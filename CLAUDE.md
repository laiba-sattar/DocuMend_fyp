# DocuMend — project notes

Privacy-first document editor: marketing site + workspace app. University FYP.
Vite 8 + React 19, plain JSX (no TypeScript), oxlint.

## Running it

Node lives at `C:\Program Files\nodejs\` and is **not on PATH**. Every command
needs the prefix:

```powershell
$env:Path = "C:\Program Files\nodejs;" + $env:Path
npm run dev -- --port 5180 --host
```

`--host` matters: without it Vite binds IPv6-only and the phone/LAN preview
fails. Port 5180 rather than the default 5173, because another DocuMend
project on this machine also serves on 5173 — if a page looks stale or wrong,
check which app is answering (`/src/main.jsx` is this one, `/src/main.tsx` is
the old one). The API only accepts requests from the addresses in
`CORS_ORIGIN` in `api/.env` (`http://localhost:5173` by default), so on 5180
add `http://localhost:5180` there (comma-separated), or sign-in fails.

## Routing

There is no router library. `src/router.js` is ~30 lines:

- `navigate(path)` — `pushState` plus a synthetic `PopStateEvent`, because
  `pushState` does not fire `popstate` on its own.
- `usePathname()` — subscribes to `popstate` so route changes re-render.

`src/App.jsx` is the route table. Adding a page means **three** edits:

1. a line in `App.jsx`'s `Router()`, and the page itself as
   `laterPage(() => import('./pages/…'))`, never a plain import
2. an entry in `workspaceRoutes` in `src/components/workspace-nav.js`
3. its browser-tab name in `PAGE_TITLES` in `App.jsx` (never a document's own
   title, because Privacy mode could not hide it there)

Skip step 2 and the sidebar link silently falls back to a toast instead of
navigating. Pages reached from a dashboard tile rather than the sidebar
(`/upload`, `/create-folder`, `/create-document`) stay out of that map.

Only the front page is part of the first file. `laterPage.jsx` loads every other
page when it is opened, and `loadTheRest()` fetches them all while the browser is
idle, so that they also open offline or after a new version went live. A plain
import of the editor, an importer or Firebase from `App.jsx`, a shared component
or the Dashboard puts it back in the first file: a test in `app.test.mjs`
watches for that.

The router has no params. To pass a value between pages, put it in the query
string and read it with `URLSearchParams` — the create screens take their
name that way, which also lets them survive a refresh.

## CSS architecture

Three layers, in this order:

1. `src/index.css` — design tokens, reset, font imports. Global.
2. `src/styles-utilities.css` — **a vendored, pre-compiled Tailwind subset.**
   Not a live Tailwind build. A utility class that is not already in this file
   does nothing at all — it fails silently, with no build error. Ported
   prototypes lose their layout this way; write real CSS instead.
3. One stylesheet per page, imported by its own component **and** listed in
   `src/styles.js`. That list puts all styles in one file in a fixed order, so
   it does not matter which page is opened first. Add a new one at the end.

Page styles are class-prefixed so they cannot collide: `landing-`, `signup-`,
`login-`, `docs-`, `dash-`, `editor-`, `history-`, `features-`, `upload-`,
`folder-`, `newdoc-`, `share-`, `people-`, `shared-`, `pricing-`, `reset-`, `ask-`. Pick a new prefix for a new page
and check it against the others first — `.page-heading`, `.sidebar` and
`.notice` have all collided across files before.

Before anything is deleted, ask with `ask()` (`src/components/ask.js`), never
with the browser's `confirm()`, `alert()` or `prompt()`; the linter refuses
those. A new dialog takes its colours from the `--dash-` palette, so it follows
dark mode. Add it to `DIALOGS` in `scripts/screens.test.mjs`, which checks that.

A `<select>` is styled in `workspace-chrome.css`: the open list takes its
background, border, corners and font from its own box, so give those to the
`select` itself, not to a wrapper. When it holds names people wrote, put a
`<ListName>` before the options, which ends a long one in "…".

The workspace palette is declared on `.dash-shell`, deliberately not on
`:root`, so it cannot leak into the marketing pages. Dark mode is `.dash-dark`
on that same shell — never on `<html>`. The flag itself comes from
`components/ThemeContext.jsx` (the provider) and `components/theme.js` (the
`useTheme()` hook): pages call `useTheme()` rather than holding their own
`darkMode` state, and the choice persists to `localStorage`.

**No page-level card frames.** Version history and the editor both used to
wrap their content in a bordered, rounded, shadowed panel. Inside the
workspace chrome that reads as a panel within a panel, and a `max-width` on
the outer box leaves dead gutters. Pages run edge to edge; a centred
`max-width` belongs on the text itself (`.history-content`, `.editor-paper`),
not on the whole page.

## Palette

Canonical values live in `:root` in `index.css`:

| Token | HSL | Hex |
|---|---|---|
| `--accent` | `39 72% 47%` | `#d8a53c` gold |
| `--foreground` | `160 29% 13%` | `#172d26` forest |
| `--background` | `42 31% 92%` | `#f3eee3` cream |

Plus sage `#7caa91`, coral `#c86f52`, gold hover `#b67d18`.

## Naming conventions

- Components `PascalCase.jsx`, stylesheets `kebab-case.css`. **No exceptions
  remain** -- `pricing`, `settings`, `storage`, `version` and `LogIn.css` were
  renamed on 2 Sep 2026, so a lowercase component file is now simply wrong
  rather than "one of the old ones".
- `src/pages/Editor.jsx` in particular: the import in `App.jsx` had been
  flipped to `./pages/editor` and back six times, because a lowercase import
  resolves on Windows and macOS and fails only on Linux. It is `Editor`. If it
  is lowercase again, someone uploaded a file through the GitHub web UI
  instead of pulling first.
- Two files whose names differ only in case cannot coexist here — Windows and
  macOS hold one file, git tracks two. `Features.css` and `features.css` both
  ended up tracked once, from a GitHub web upload. `git rm --cached` the wrong
  one; never plain `git rm`, which may delete the file you meant to keep.

## The editor

`src/pages/Editor.jsx` runs on **Tiptap 3**. The page creates one editor
with `useEditor` and swaps documents into it with `setContent`, then resets
the undo history so Ctrl+Z cannot reach the previous document.

- Extensions: `src/editor/extensions.js`. StarterKit 3 already contains Link
  and Underline -- adding them again registers them twice.
- Toolbar buttons still call `runCommand('bold')` etc.; `runCommand` maps
  those names to Tiptap commands. Buttons keep `onMouseDown` +
  `preventDefault` so the editor keeps its selection.
- Pressed-button state comes from `useEditorState` (Tiptap 3 no longer
  re-renders the page on every keystroke).
- On-screen marks (find matches, and the engine's findings) are ProseMirror
  decorations from `src/editor/highlights.js` -- they are never saved into
  the document. `src/engine/useEngine.js` calls
  `editor.commands.setHighlights('issues', ranges)`.
- Import (.docx via mammoth, .txt, .md via `markdown.js`; a PDF is refused on
  purpose, save it as .docx first) is `src/editor/importers.js`; export is
  `src/editor/exporters.js` (PDF via the print dialog), with the Word file
  built in `docxFile.js` and the text in `plainText.js`. The Word libraries
  load on demand. **A new node or mark must be added to both**, or it is
  missing from exported files.
- `images.js`: a picture is a `data:` address inside the HTML, made smaller on
  the way in. A picture from the web is never kept: loading it would tell that
  site the document was opened.
- `anchors.js`: bookmarks, cross-references and the list of contents. A jump
  (`data-jump`) holds the `data-anchor` of a paragraph or heading.
- `trackChanges.js` rewrites each change a person makes while tracking is on.
  Code that changes the document for another reason (contents, accepting,
  loading) wraps its transaction in `untracked(tr)`, or it is marked as typing.
- Text marked as deleted, and the list of contents, are not the writer's words:
  `src/engine/textmap.js` and `wordsInHtml()` both leave them out.
- The language model's files are fetched by `src/engine/nliDownload.js`, one
  download for the whole app, never by a page. The engine is told to use them
  only when all of them are there (`MODEL_FILES` in `nliModelCache.js`).
- Words put into a sentence by a button (citation, link, mention) go through
  `insertWords()`, which adds the spaces they need.
- `npm run test:editor` covers the files, tracked changes and contents.
- Documents are stored as HTML (`editor.getHTML()`), which Version history
  reads directly.

## Data

Documents are stored in the browser (IndexedDB via Dexie) through
`src/storage/` -- pages never touch the database directly. See
`docs/data-model.md`.

The API in `api/` (Fastify + Prisma, Postgres on Neon) holds accounts and
document metadata only -- a title, a type, a date, a word count -- and
refuses any request that carries document content. Document text reaches it
only through encrypted sync (`src/sync/blobs.js`, sealed with the vault key
from `src/storage/vault.js`) and sharing between accounts (below), as data the
server cannot read. Both are kept in the database. The API never saves a file,
so it can change host: the live one moved from Render to Azure App Service
(`.github/workflows/api-azure.yml`) in December 2026.

**Text is encrypted in the browser too (S3)**, for accounts with a sync
password. A row in `db.vaults` means "protected here". `documents.content` and
`versions.content` are then `''`, and the text is in `sealed`
(`src/storage/textSeal.js`). So:

- Never read or write `content` on `db.documents` / `db.versions` directly.
  Read with `getDocument` / `getVersionText`, write with `createDocument` /
  `updateDocument` / `createVersion`. For "does it have text", use
  `textLength(record)`; for "does it exist", `hasDocument(id)`.
- Those calls may open the password dialog (`UnlockDialog`) and may fail with
  `vault_locked`. Show `messageFor(error, fallback)`. Background work passes
  `ask: false`.
- If the account is protected and the key is missing, ask or fail. Never fall
  back to writing plain text.
- One browser may hold the documents of several accounts. `ownerId` says whose a
  document or folder is, and `src/storage/owner.js` answers for the account
  signed in now. **Everything that lists, counts, sends, seals or erases goes
  through `mineOf()`**; a bare `db.documents.toArray()` shows one person the
  other's work, and sealing it locks the other one out.
- `logEvent()` (`src/storage/auditLog.js`) takes a document id and a word like
  `docx`, never text or a title.
- `npm run test:atrest` covers sealing, the migration being cut off at every
  write, and the log's hash chain.

**Sharing between accounts (S9)** is `src/share/sharedDocs.js` (what
happens when) and `src/share/accountKeys.js` (the encryption). So:

- Text from another account is untrusted. It goes through `sanitizeHtml()`
  (`src/storage/html.js`), an allow-list of what the editor writes. **A new
  editor extension that writes a new tag, attribute or style must be added
  there**, or it disappears from shared documents.
- `sanitizeHtml()` must leave clean HTML the same to the letter. The owner's
  devices compare texts, and one moved attribute looks like a change by
  somebody else.
- An open editor holds its document (`holdOpen()` in `src/storage/openLock.js`),
  so a change from somebody else, or from another device of the same account,
  never replaces text on screen; the editor shows a note instead.
- Two tabs of one browser: `src/storage/tabs.js` tells the other tabs which
  document was just stored (its id only). A tab with nothing unsaved then shows
  the newer text; otherwise its next save keeps the other text as a version.
- `src/letGo.js` is imported first in `main.jsx`, before anything opens a
  database. Chrome keeps a page that was left for the Back button, and a kept
  page can hold a half-made database, which the next page then waits for (more
  than 50 seconds when measured). The message sent there makes Chrome drop it.
- Work done on a timer reads the key with `peekVaultKey()`. `getVaultKey()`
  counts as someone using the tab and would keep it unlocked for ever.
- A document shared *with* this account is never written to IndexedDB.
  `useSharedDocument.js` reads it from the server and saves it there: in the
  editor (`/editor?shared=…`) for someone who may change it, on `/shared?id=…`
  for someone who may only view it. In `Editor.jsx` such a document has no
  `selectedId` and no `currentRecord`, so a new feature that needs a stored
  document has to be left out while `sharedId` is set. Its references are never
  looked up online (`online: false`): that switch is the reader's, not the
  owner's.
- A comment is never a mark in the text: `src/share/comments.js` seals its words
  and the words it is about, `commentPlaces.js` finds them again, and
  `useComments.js` draws them. Whoever replaces a document's key must send every
  comment sealed again, and the key locked for every link, in the same request
  (`replaceKey()`).
- A link (`src/share/linkKeys.js`) opens a document without an account at
  `/read`. Its secret stands after the `#` and must never be sent, logged, put
  in a query string or stored unsealed. The server gets a token made from it
  and keeps only the token's hash. That page stores nothing in the browser.
- `npm run test:accounts` covers the keys, the comments and the clean-up rules.

## Safety

Found by trying to break it (24 Dec 2026). `npm run test:security` keeps it so.

- `api/src/lib/limits.js` counts tries per visitor: wrong passwords, new
  accounts, room codes. The visitor is `addressOf(request)`: on Azure the *last*
  entry of `X-Forwarded-For`; whatever stands before it, anybody can make up.
- An access token names its session (`sid`), and `requireUser` looks it up, so
  signing out works at once. Every way of signing in ends in `beginSession()`.
- Signing up does not prove an address. The first time Google or an emailed link
  does, the password and the sessions from before are removed
  (`routes/firebase.js`), or somebody could wait in an account made with your
  address.
- A new password needs the old one, unless the token says the address was proved
  a moment ago (`proved`, in no token after that one).
- One account holds 1000 documents and 200 MB of encrypted copies. A new list or
  a new kind of stored data needs an end like these.
- `src/security/contentPolicy.js` says what the pages may load and talk to, and
  goes into `index.html` when the site is built. **Something new that is loaded
  from, or sent to, another address must be added there**, or it works in
  `npm run dev` and fails on the live site. Workers are not covered by it.

## The installed app (PWA)

`vite.config.js` holds the manifest and what is kept for use without a
connection; `src/components/install.js` the Install app button;
`PwaStatus.jsx` the notes. The service worker exists only in a build: test with
`npm run test:pwa`, or `npm run build` and `npm run preview`.

- Never change `id` in the manifest: installed apps are known by it.
- A new version waits for Reload, which first lets every page save, as logging
  out does (`everythingSaved()` asks through `beforeunload`). A page that can
  hold unsaved text therefore needs a `beforeunload` that starts saving.
- `public/screenshots/` is only for the browser's install question, and is not
  kept for offline use.

## Git

- Commits are made by whoever is working (Laiba, Umair or Mahnoor). **Never
  add a `Co-Authored-By:` trailer.**
- Always fetch before pushing. `App.jsx` conflicts nearly every time; the
  resolution is always to keep every route from both sides.
- **Never force-push** — Mahnoor's commits sit on top of shared history.
- Her changes sometimes arrive as whole-file uploads rather than merges, which
  silently reverts work in files she did not intend to touch (`version.css`
  lost its readability fix this way). After pulling, spot-check any file you
  recently changed. Recovering is a `git cherry-pick -n <sha>` of the original
  commit, not a redo — check first that the reverted file matches the fix's
  parent, and it will replay cleanly.
- Windows' filesystem is case-insensitive, so a rename that only changes case
  is not recorded by `git add`. Use two steps:
  `git mv a.jsx Tmp.jsx && git mv Tmp.jsx A.jsx`. Getting this wrong produces
  a tree that builds on Windows and fails on Linux and macOS.
- `git mv` auto-stages. When splitting work into several commits, stage each
  file explicitly and verify with `git show HEAD:<path>` that each commit's
  imports resolve against its own tree.

## Tests

`npm test` runs everything except the engine, in about 13 minutes.
`scripts/test-kit/` drives the installed Chrome or Edge against a real build and
the real API code over a database in memory, so no test touches Neon or the live
site. A test marked `todo` is a known bug: it fails without stopping the run.
Take the `todo` out in the branch that fixes it. All cases, also those done by
hand, are in `docs/test-cases.md`.

`.github/workflows/tests.yml` runs all of it on every pull request and on
`main`, on Linux. It also applies every migration to an empty PostgreSQL and
compares the result with `schema.prisma`, and fails on any lint warning. Where a
warning has to stay, say why on the line above it: `oxlint-disable-next-line
rule -- reason`. A new
`scripts/*.test.mjs` is picked up by itself; one that needs a browser has to be
added to the `browser` job and left out of the `code` job. `page.standIn()` plays
the part of another site (Firebase, CrossRef), so no test ever reaches a real one.

## Known open issues

Verified 21 Dec 2026. Fixed items are removed rather than annotated, so
anything listed here is still live.

- **S8 online reference check, low:** Semantic Scholar's keyless tier answers
  most requests with 429, and that 429 has no CORS header, so title lookups
  usually end at CrossRef ("Semantic Scholar did not answer" in the panel). A
  key would have to sit behind a small route on our API, never in the
  frontend. `VITE_CROSSREF_MAILTO` is empty until the team picks an address.
- **Closing the tab within a second of typing, low:** a save that starts while
  the page is closing is usually cut off, so `Editor.jsx` saves 1 second after
  typing stops and asks ("Leave site?") while anything is unsaved. Phones may
  close the page without asking, and then the last second can still be lost.
- **S9, two editors at once, low:** when two people who may edit (neither of
  them the owner) save over each other and one chooses "Keep mine", the other
  text is gone unless the owner's DocuMend had already fetched it. The page
  says so before they choose. The owner's own text is always kept in Version
  history.
- **Comments and the text around them, by design:** a comment finds its place by
  its own words and 40 characters from either side. When both are rewritten it
  stays in the list as "This text has changed". A comment on more than 300
  characters marks the first 300.
- **Two tabs saving at the same instant, low:** when two tabs of one browser
  store the same document within a few milliseconds of each other, the later one
  wins and the other text is not kept as a version. A person typing in one tab
  at a time never meets this.
- **Two accounts in one browser, low:** a document made before 21 Dec 2026 says
  no account (`ownerId`). If it never reached the server, it goes to the first
  account that signs in after that. An empty folder from before 24 Dec 2026 is
  shown to every account. A text that another account had sealed by mistake
  before that day is given back when that account unlocks, but not when its
  owner has set a sync password since.
- **Track changes, by design:** only words are tracked. Formatting, pictures,
  tables and splitting or joining paragraphs change straight away.
