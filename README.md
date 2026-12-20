# DocuMend

A privacy-first document editor — marketing site and signed-in workspace in one
React app. Documents are analysed on the device, and their text only leaves it
encrypted (sync across devices, and the Share page).

University final-year project.

---

## Tech stack

| | |
|---|---|
| **React 19** | plain JSX — no TypeScript anywhere in `src/` |
| **Vite 8** | dev server and production build, with vite-plugin-pwa (installable, works offline) |
| **Plain CSS** | one stylesheet per page, no CSS framework |
| **lucide-react** | icons |
| **Tiptap 3** | the rich-text editor |
| **Dexie** | browser database (IndexedDB) — documents, folders, versions, the sync queues |
| **Rust → WebAssembly** | the writing checks (`engine/`), run in a Web Worker; a JavaScript copy (`src/engine/fallback.js`) runs if WebAssembly cannot load |
| **transformers.js** | the optional on-device language model for contradictions (off by default) |
| **mammoth · docx** | import .docx, export .docx (loaded only when used) |
| **Firebase Auth** | Google sign-in and email links |
| **qrcode** | QR codes on the Share page |
| **Fastify + Prisma** | the API in `api/`: accounts, document metadata and encrypted sync, on Postgres (Neon) |
| **oxlint** | linting |

No router library, no state library, no UI kit. Routing is under 30 lines in
[`src/router.js`](src/router.js); shared state is React context.

> An earlier version of this project was built on Replit with TypeScript,
> Tailwind and shadcn/ui. None of that remains — the stack above is the whole
> dependency story.

---

## Running it

Requires **Node 20+**.

```bash
npm install
npm run dev
```

Then open **http://localhost:5173**.

### All commands

| Command | What it does |
|---|---|
| `npm run dev` | start the dev server with hot reload |
| `npm run build` | production build into `dist/` |
| `npm run preview` | serve the built `dist/` locally |
| `npm run lint` | run oxlint over the project |
| `npm run test:editor` | test Word, text and Markdown files, track changes, contents |

### Viewing it on a phone

```bash
npm run dev -- --host
```

Vite then prints a **Network** address (e.g. `http://192.168.1.20:5173`) — open
that on a phone connected to the same Wi-Fi. Without `--host` it binds locally
only and the phone cannot reach it. That address comes from your router, so it
changes when you reconnect; if the page stops loading, re-read the address Vite
prints.

### On Windows, if `npm` is not found

Node may be installed but missing from `PATH`. In PowerShell:

```powershell
$env:Path = "C:\Program Files\nodejs;" + $env:Path
npm run dev
```

### If a page looks stale or wrong

Another project may already hold the port, in which case Vite quietly moves to
the next one — check the address it actually printed, not the one you expected.

---

## Project structure

```
api/                         the server: Fastify + Prisma (see api/README.md)
engine/                      the writing checks in Rust, compiled to WebAssembly
scripts/                     tests run with node (engine parity, vault, share, accounts, nli, refs, at rest)
src/
├── App.jsx                  route table
├── main.jsx                 entry point
├── router.js                navigate() + usePathname()
├── index.css                design tokens, reset, fonts
├── styles-utilities.css     vendored utility classes (see note below)
├── api/                     client.js, the one way the app talks to the API
├── auth/                    email-link sign-in
├── components/
│   ├── BrandMark.jsx        the logo, used everywhere
│   ├── WorkspaceChrome.jsx  sidebar, header, drawer, modal
│   ├── workspace-nav.js     sidebar navigation data
│   ├── ThemeContext.jsx     dark mode, persisted to localStorage (hook: theme.js)
│   ├── AuthContext.jsx      the signed-in user and their plan
│   ├── EncryptedSyncCard.jsx  Settings → Account → Sync across devices
│   ├── ActivityCard.jsx     Settings → Account → Recent activity
│   ├── UnlockDialog.jsx     asks for the sync password when text is locked
│   ├── SharePeople.jsx      Share page → Share with a DocuMend account
│   ├── SharedWithMe.jsx     My documents → Shared with me
│   ├── ReceiveSharesCard.jsx  Settings → Account → Receive shared documents
│   ├── ErrorBoundary.jsx
│   └── Reveal.jsx           scroll-in animation
├── dev/                     sample documents for development
├── editor/                  Tiptap extensions (pictures, contents, track changes), import,
│                            export, highlights
├── engine/                  the analysis worker, its JavaScript fallback, the check list
├── plans/                   the plans, and the limits they enforce
├── settings/                stored preferences
├── share/                   browser-to-browser sharing (WebRTC), sharing between accounts
├── storage/                 IndexedDB (Dexie), the vault key, encryption at rest, the
│                            activity log, share encryption
├── sync/                    document-list and encrypted document sync
└── pages/                   one component + one stylesheet each
```

**Conventions:** components are `PascalCase.jsx`, stylesheets are
`kebab-case.css`, and every page's CSS classes carry a page-specific prefix
(`dash-`, `editor-`, `folder-`) so no two stylesheets can collide.

**`styles-utilities.css` is a frozen, pre-compiled Tailwind subset** — not a
live Tailwind build. A utility class that is not already in that file does
nothing at all, with no build error. Write real CSS instead.

---

## Pages

**Public** — landing page, sign up, log in, password reset, pricing.

**Workspace** — dashboard, my documents, editor, version history, features,
settings, storage, share, a document shared by another account, help, plus setup
screens for creating a document and a folder.

Every page shares the same sidebar and header from `WorkspaceChrome`, and
follows the dark-mode setting from `ThemeContext`.

---

## Status

Working: accounts on the API in `api/` (email and password, Google, email
link, password reset); the editor with pictures, tables, links, a list of
contents, track changes, import and export; all 26 writing
checks, run on the device; version history; encrypted sync across devices;
encrypted sharing by room code or file, and with other accounts; an optional online check of
references (S8, below); plan limits; and offline use as an installable app.
Documents, folders, versions and settings are stored in the browser
(IndexedDB); the text only leaves it encrypted.

With a sync password set, the text of documents and versions is also encrypted
inside the browser (S3). Titles, folder names, dates, word counts and version
names stay readable. Without a sync password the text is stored as it is.

A document can be shared with other DocuMend accounts, to view or to edit
(S9, first part). It is encrypted with a key of its own, which is locked for
each person, so the server stores it without being able to read it. Both people
need a sync password, and nobody can be found by email until they turn on
"Receive shared documents" in Settings.

Not built yet: comments and the supervisor link (the rest of S9), the Android app
(S10) and payments. See [docs/remaining-work.md](docs/remaining-work.md).

References can be checked online (S8): with "Check references online" turned
on in Settings (it is off by default), each entry's DOI, or its title and first
author's surname, is looked up on CrossRef, then doi.org or Semantic Scholar.
Nothing else is sent, and nothing goes through DocuMend's server.

Project conventions, architecture notes and known open issues are kept in
[CLAUDE.md](CLAUDE.md).
