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
| `npm run build:engine` | build the Rust engine into `src/engine/pkg`, if it is missing or `engine/` has changed |
| `npm run preview` | serve the built `dist/` locally |
| `npm run lint` | run oxlint over the project |
| `npm test` | run every test (about 13 minutes; needs Chrome or Edge) |
| `npm run test:api` | test the server over a database in memory |
| `npm run test:security` | attack that server: guessed passwords, forged tokens, odd requests, full storage |
| `npm run test:app` | test the pages and the editor in a real browser |
| `npm run test:screens` | go through every screen and button, also on a phone, in light and dark |
| `npm run test:sharing` | test sync, sharing and offline use with two browsers |
| `npm run test:pwa` | test the installed app: installing, no connection, a new version |
| `npm run test:logic` | test plans, citations and the list of checks |
| `npm run test:editor` | test Word, text and Markdown files, track changes, contents |

`npm run dev` and `npm run build` do what `npm run build:engine` does before they
start. That needs [Rust](https://rustup.rs) and wasm-pack (`cargo install
wasm-pack`). Without them the terminal says so, and the app uses the JavaScript
copy of the checks, which gives the same answers.

Every test, by hand and automated, is listed in `docs/test-cases.md`.

GitHub runs them all on every pull request (`.github/workflows/tests.yml`), on
Linux, together with the Rust engine and the database migrations. Merge only
when every check is green. When a browser test fails there, the run's page has
pictures of the screen under Artifacts.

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

## Deploying

The website runs on **Vercel**, the API on **Azure App Service**, and the
database in its own **Neon** project, so the live site is kept apart from
everyone's local testing. Vercel and Neon are free; Azure is paid for by an
Azure for Students credit. Their settings are in the repo (`vercel.json`,
`.vercelignore`, `scripts/build-engine.sh`, `.github/workflows/api-azure.yml`);
the values and secrets are not, and go into each host's dashboard.

Do the steps in this order: each one needs an address from the one before.

1. **Database (Neon).** In the Neon console, make a **New project** named
   `documend-live`. Not a branch of the team's project: a branch starts as a
   copy, so everyone's test accounts would be on the live site. Open it →
   **Connect**, turn **Connection pooling** off, and copy the connection
   string. One always-on server does not need the pooler, and
   `prisma migrate deploy` wants a direct connection. Make no tables by hand:
   the API makes them when it first starts.
2. **API (Azure App Service).** On an Azure for Students subscription (a
   university email, no card). It allows only the regions listed under
   **Policy → Assignments → Allowed resource deployment regions**; on ours,
   Germany West Central had no quota for a B1 plan, so the API is in
   **Austria East**. With the Azure CLI, after `az login`:

   ```powershell
   az group create -n documend -l germanywestcentral
   az appservice plan create -g documend -n documend-plan-austriaeast --is-linux --sku B1 -l austriaeast
   az webapp create -g documend -p documend-plan-austriaeast -n documend-api --runtime "NODE:22-lts" --basic-auth Disabled --https-only true --domain-name-scope TenantReuse
   az webapp config set -g documend -n documend-api --always-on true --web-sockets-enabled true --startup-file "npx prisma migrate deploy && node src/server.js" --ftps-state Disabled --min-tls-version 1.2
   az webapp config appsettings set -g documend -n documend-api --settings CORS_ORIGIN=https://documend-fyp.vercel.app FIREBASE_PROJECT_ID=<as in api/.env> SCM_DO_BUILD_DURING_DEPLOYMENT=true
   ```

   - **No health check.** Leave **Monitoring → Health check** off: `/health` asks
     the database, and Azure would call it every minute, so Neon could never
     sleep and its free 100 compute hours would run out before the month does.
   - **Secrets:** the app → **Settings → Environment variables**:
     `DATABASE_URL` (the string from step 1) and `JWT_SECRET` (long random
     text, made as in `api/.env.example`). Type them there, never into a
     command line or a file.
   - B1 rather than Free, because Free has no **Always on** and sleeps. Web
     sockets are on because Share's room code needs them.

   Deploys come from `.github/workflows/api-azure.yml`, with no password:
   - a user-assigned managed identity (`documend-github-deploy`);
   - a federated credential on it: issuer
     `https://token.actions.githubusercontent.com`, subject
     `repo:<owner>@<owner id>/<repo>@<repo id>:ref:refs/heads/main`. GitHub
     sends the two ids with the names, and a subject without them is refused;
     both are in `https://api.github.com/repos/<owner>/<repo>`;
   - **Website Contributor** on the app only;
   - its client id, the tenant id and the subscription id in GitHub →
     **Settings → Secrets and variables → Actions → Variables** as
     `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID`.

   **Actions → API on Azure → Run workflow** sends the first deploy; after
   that, every merge into `main` that changes `api/` does. Open
   `https://<the app's default domain>/health`: it should answer
   `{"ok":true,…}`.
3. **Website (Vercel).** vercel.com → **Add New** → **Project** → import this
   repository. The build settings come from `vercel.json`. Add these
   environment variables before the first deploy:
   - `VITE_API_URL`: the app's address from step 2 (`https://` and its
     default domain), no slash at the end.
   - `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
     `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`: the same values as
     your `.env.local`.

   The build installs Rust and builds the engine first, so it takes a few
   minutes. `VITE_` values are read when the site is built: after changing
   one, redeploy.
4. **Connect them.**
   - Azure → the app → **Environment variables**: set `CORS_ORIGIN` to the
     exact Vercel address. Several addresses are separated by commas.
   - Firebase console → **Authentication** → **Settings** → **Authorized
     domains** → **Add domain**: the Vercel domain, without `https://`.
     Without it, Google sign-in and email links fail on the live site.
5. **Check**, on the live address: sign up; log in with email, Google and an
   email link; create a document; encrypted sync; Share between two browsers.

Good to know:

- The API runs on B1 with **Always on**, so it does not sleep. B1 costs about
  $13 a month of the student credit; when the credit runs out, Azure stops the
  app rather than charging anything.
- The database is still in Neon's Oregon region, so each query from Austria
  takes longer than it did from Render. Moving it to Neon's Frankfurt region
  needs only a new `DATABASE_URL`.
- Nothing is kept on the API's disk: encrypted sync copies and shared
  documents are in the database. Never make the API save a file, so the API
  can move host again.
- Vercel redeploys on every push to `main`; the API on every push that
  changes `api/`. A new migration in `api/prisma/migrations` is applied to
  the live database the next time the API starts.
- `render.yaml` is from when the API ran on Render (until December 2026).
  Delete it once that service is switched off.
- Vercel's preview deployments (for branches and pull requests) get addresses
  of their own, which CORS and Firebase do not allow: sign-in and sync only
  work on the main address.
- If the Rust build ever breaks a deploy, set `SKIP_RUST_ENGINE=1` in Vercel's
  environment variables and redeploy. The site then uses the JavaScript copy
  of the checks, which gives the same answers (`npm run test:engine`).
- Never write a production value into a file in the repo.

---

## Project structure

```
api/                         the server: Fastify + Prisma (see api/README.md)
engine/                      the writing checks in Rust, compiled to WebAssembly
scripts/                     tests run with node; test-kit/ holds the browser and server they use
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
│   ├── AuthContext.jsx      the signed-in user and their plan (hook: useAuth.js)
│   ├── EncryptedSyncCard.jsx  Settings → Account → Sync across devices
│   ├── ActivityCard.jsx     Settings → Account → Recent activity
│   ├── UnlockDialog.jsx     asks for the sync password when text is locked
│   ├── AskDialog.jsx        the question before deleting; ask.js opens it
│   ├── SharePeople.jsx      Share page → Share with a DocuMend account
│   ├── SharedWithMe.jsx     My documents → Shared with me
│   ├── ReceiveSharesCard.jsx  Settings → Account → Receive shared documents
│   ├── laterPage.jsx        loads a page's file when the page is opened, the rest when idle
│   ├── install.js           the Install app button: when, and how
│   ├── PwaStatus.jsx        the notes about no connection and a new version
│   ├── ErrorBoundary.jsx
│   └── Reveal.jsx           scroll-in animation
├── dev/                     sample documents for development
├── editor/                  Tiptap extensions (pictures, contents, track changes), import,
│                            export, highlights
├── engine/                  the analysis worker, its JavaScript fallback, the check list
├── plans/                   the plans, and the limits they enforce
├── security/                what the pages may load and talk to (Content-Security-Policy)
├── settings/                stored preferences
├── share/                   browser-to-browser sharing (WebRTC), sharing between accounts
├── storage/                 IndexedDB (Dexie), the vault key, encryption at rest, the
│                            activity log, share encryption
├── sync/                    document-list and encrypted document sync
├── styles.js                every stylesheet, in one fixed order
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
references (S8, below); plan limits; and an app that can be installed (PWA):
its own window and icon, every page without a connection, "Open with DocuMend"
for files on a computer, and a note when a new version is ready.
Documents, folders, versions and settings are stored in the browser
(IndexedDB); the text only leaves it encrypted.

With a sync password set, the text of documents and versions is also encrypted
inside the browser (S3). Titles, folder names, dates, word counts and version
names stay readable. Without a sync password the text is stored as it is.

A document can be shared with other DocuMend accounts, to view or to edit
(S9); someone who may edit it gets it in the editor. It is encrypted with a key of its own, which is locked for
each person, so the server stores it without being able to read it. Both people
need a sync password, and nobody can be found by email until they turn on
"Receive shared documents" in Settings. Everyone who can read a shared document
can comment on it; comments are encrypted with the same key. For someone
without an account, such as a supervisor, there is a link that opens the
document to read and comment, for 7, 30 or 90 days. What opens it stands after
the `#` of the link, which a browser never sends to the server.

Not built yet: the Android app (S10) and payments. See [docs/remaining-work.md](docs/remaining-work.md).

References can be checked online (S8): with "Check references online" turned
on in Settings (it is off by default), each entry's DOI, or its title and first
author's surname, is looked up on CrossRef, then doi.org or Semantic Scholar.
Nothing else is sent, and nothing goes through DocuMend's server.

Project conventions, architecture notes and known open issues are kept in
[CLAUDE.md](CLAUDE.md).
