# DocuMend: work left to finish the project

Written 16 Dec 2026, after PR #1 was merged into `main`. Every task here
follows `.claude/rules/before-you-code.md`: pre-checks, a plan approved before
any code, post-checks, one task per branch and per pull request.

The editor was finished on `feature/editor-complete` (20 Dec 2026): pictures,
table tools, links, bookmarks, a list of contents, cross-references, track
changes and the privacy scan. Comments came with 4b below.

Order: 0, 1, 2, 3, 4, 5, 6. Quality tasks (7) can be done between them.

---

## 0. Land the clean-up (do first)

**Branch:** `docs/cleanup`

- Apply `documend-step2-text-fixes.patch` (Help, Features, plans, Upload
  screen, README, CLAUDE.md now match what is built).
- Add `.claude/rules/before-you-code.md` and this file as
  `docs/remaining-work.md`.
- In `CLAUDE.md`, change "Commits are authored by Umairisgr6 alone" to: commits
  are made by whoever is working (Laiba, Umair or Mahnoor). Keep the rule
  against `Co-Authored-By` trailers.

**Done when:** build passes, lint has not gone up, the PR is merged.

---

## 1. S8: check references online

**Branch:** `feature/s8-reference-lookup`

**Goal:** for each entry in a document's reference list, confirm that the
source exists and that its details are right, using CrossRef (DOIs, titles)
and Semantic Scholar (title search as a second source).

**What exists:** the engine already finds the reference list, checks DOI and
ISBN format and citation style (`engine/src/` and `src/engine/fallback.js`),
and the Review panel shows engine findings.

**Scope:**
- A Settings switch "Check references online", **off by default**, saved with
  the other preferences in `src/settings/preferences.js`.
- When on: send only a DOI, or the reference's title (plus first author and
  year if needed). Never the document text, never anything else.
- Findings in the Review panel, in the same style as engine findings:
  "not found", "year/title/authors differ from the published record",
  "DOI missing, here it is" with a one-click fix.
- Cache results in a new Dexie store (add `db.version(5)` repeating every store;
  update `docs/data-model.md`) so the same reference is not looked up twice.
- Respect rate limits; use CrossRef's polite pool (`mailto` parameter).
- Offline or switched off: the editor and every other check work exactly as
  now, with a quiet "online check unavailable" note.
- In the plan, confirm whether both APIs allow calls from the browser (CORS).
  If one does not, propose the smallest fix and say what our server would see.
- Help page: a "What is sent when you check references online" answer.
  Features page and `plans.js`: mark it as working.

**Done when:** a document with one real DOI, one wrong year and one made-up
reference shows the right three findings; nothing is sent with the switch off
(check the browser's Network tab); offline use still works.

---

## 2. Deployment (so the project runs somewhere other than a laptop)

**Branch:** `chore/deploy`

**Goal:** a public address for the frontend and one for the API, for the demo
and for the examiners.

**What exists:** frontend is a Vite static build with a PWA; API is Fastify +
Prisma; the database is already on Neon. API settings come from `api/.env`
(`DATABASE_URL`, `JWT_SECRET`, `PORT`, `CORS_ORIGIN`, `FIREBASE_PROJECT_ID`);
frontend settings from `.env.local` (`VITE_API_URL`, `VITE_FIREBASE_*`).

**Scope:**
- Propose free hosts in the plan (for example Vercel or Netlify for the
  frontend, Render or Railway for the API) and wait for approval.
- Single-page app fallback, so `/editor` and other addresses load on refresh.
- `CORS_ORIGIN` set to the deployed frontend address. Production `JWT_SECRET`
  different from the local one. No secret ever committed.
- `npx prisma migrate deploy` as part of the API's start or release step.
- A list of what a person must do by hand: add the new domain to Firebase
  "Authorized domains", set env vars on each host.
- README: a "Deploying" section.

**Done when:** sign up, log in (email, Google, email link), create a document,
encrypted sync and Share all work on the deployed addresses.

---

## 3. S3 (rest): encrypt documents inside the browser, and the audit log

**Branch:** `feature/s3-at-rest`

**Status (20 Dec 2026):** built and tested on this branch, for accounts with a
sync password. How it works: `docs/data-model.md`, version 6.

**Goal:** document text and version history are encrypted in IndexedDB, not
only when they leave the device.

**What exists:** `src/storage/vault.js` (PBKDF2 + AES-GCM, passphrase and
recovery code) already protects synced copies.

**Scope:**
- Plan first how this works for someone who never set up encrypted sync, and
  what the app shows while the vault is locked.
- Encrypt `content` of documents and versions with the vault key; leave the
  fields the library needs (title, dates, word count) readable.
- Migrate existing plaintext documents safely: nothing may be lost if the tab
  closes halfway. Describe how this is tested.
- The `auditLog` store (planned in `docs/data-model.md`): append-only record of
  sign-ins, exports, shares and sync, with no document text in it.
- Update Help ("Is my document encrypted?") and `CLAUDE.md`.

**Done when:** after setup, IndexedDB (browser DevTools) shows no readable
document text; every item in the smoke-test list still works; a version
restored from history opens correctly.

---

## 4. S9: sharing between accounts, comments, supervisor link

**Branch:** `feature/s9-sharing`

**Goal:** send a document to another DocuMend account, comment on it, and give a
supervisor a link that opens in a browser. All of it end-to-end encrypted.

**Built** (4a on 20 Dec, 4b and 4c on 24 Dec 2026): see `src/share/`,
`api/src/routes/shares.js` and `shareLinks.js`, and version 7 in
`docs/data-model.md`.

**What exists:** per-device RSA-OAEP keys (`shareKeys` store,
`src/storage/shareCrypto.js`), encrypted file sharing and room-code P2P on the
Share page, encrypted blobs on the server.

**Scope (plan it in parts, one PR each):**
- 4a. (Built.) Account-to-account share: the document key is wrapped for the
  recipient's public key; the server stores only ciphertext and wrapped keys.
  View or edit permission. Revoking access.
- 4b. (Built.) Comments on a range of text, encrypted the same way, shown in the
  review panel and beside the shared document, with replies and resolve.
- 4c. (Built.) Supervisor link: read-and-comment link where the key sits after
  `#` in the URL, so the server never receives it. Expiry date.
- New Prisma models through a new migration only.

**Done when:** two accounts on two browsers can share, comment and revoke; the
server database contains no readable text or comments; the supervisor link
works signed out and stops working after revoke or expiry.

---

## 5. S10: Android app with Capacitor

**Branch:** `feature/s10-android`

**Scope:**
- Wrap the built PWA with Capacitor; app name, icons and splash from
  `public/icons`.
- Check in the plan that the Rust engine (WASM), the NLI model and IndexedDB
  work inside Android's WebView, and how Google sign-in and email-link sign-in
  return to the app.
- A debug APK build and the steps to build it, in the README.

**Done when:** the APK installs on a phone; sign in, create, edit, check,
export and offline use all work.

---

## 6. Payments (only if the proposal or SRS promised it)

Ask before starting. If it is in scope: plan the provider, sandbox/test mode
only, and how `src/plans/limits.js` and the API learn about a paid plan.

---

## 7. Quality (any time, each its own small PR)

- **7a. Rust engine in every build:** (Built 24 Dec 2026,
  `scripts/build-engine.mjs`.) `npm run dev` and `npm run build` build it when it
  is missing or `engine/` has changed. Without the Rust tools they say so and use
  the JavaScript copy of the checks. It is not committed: 4.5 MB for each change,
  and it could fall behind its source.
- **7b. Split the bundle:** (Built 24 Dec 2026.) Every page has a file of its own
  (`src/components/laterPage.jsx`). JavaScript for the front page: 1,461 kB
  before (433 kB compressed), now 452 kB (135 kB compressed).
- **7c. Lint:** (Built 24 Dec 2026.) No warnings, and GitHub fails on a new one.
  19 of the 21 are fixed. Two stay on purpose, with the reason above the line: the
  editor opens the newest document from an effect (`Editor.jsx`), and an engine
  that cannot start is reported from one (`useEngine.js`).
- **7d. CI:** (Built 24 Dec 2026, `.github/workflows/tests.yml`.) Build, lint,
  the npm tests, `cargo test`, the engine comparison and the migrations run on
  every pull request.
- **7f. Tests for everything, and safety:** (Built 24 Dec 2026.) What was still
  tried by hand is automated where a browser on one computer can do it
  (`scripts/screens.test.mjs`), the server is attacked by
  `scripts/security.test.mjs`, and what they found is fixed: see the list in
  `docs/test-cases.md`.
- **7g. An app that can be installed (PWA):** (Built 24 Dec 2026.) Install app in
  the sidebar, shortcuts, "Open with DocuMend", every page without a connection,
  and an update that loses nothing (`scripts/pwa.test.mjs`).
- **7e. `npm audit`:** (Built 24 Dec 2026.) Everything that could be reached is
  fixed, without a major-version jump. Before: 21 for the site and 11 for the
  API. Left: 13 and 7, none of which DocuMend's own use of the package reaches:

  | Package | Why it stays |
  |---|---|
  | `@fastify/jwt`, `fast-jwt` | the ten problems need a public key, an empty secret, a cache, patterns or a time tolerance, or a token signed with our own secret. The API has one secret of 24 characters or more and none of the others. Fixed in `@fastify/jwt` 10 |
  | `zod` | a list that is far too long fills the memory. The API counts the entries first (`list()` in `shares.js`). Use it for every new list. Fixed in `zod` 4 |
  | `prisma`, `@prisma/config`, `effect`, `deepmerge-ts` | only the command line tool, which reads our own settings |
  | `firebase`, two `@firebase/firestore` packages, `@grpc/grpc-js` | part of Firestore, which is not used and not in the built site. Fixed in `firebase` 13 |
  | `@xenova/transformers`, `onnxruntime-web`, `onnx-proto`, `protobufjs`, `sharp` | the language model, off by default. `sharp` is not in the built site, and `protobufjs` belongs to a way of running a model that is not used. No newer version: its successor is `@huggingface/transformers` |
  | `vite-plugin-pwa`, `workbox-build`, `glob`, `minimatch` | only while building, on our own file names |

  Never run `npm audit fix --force` without asking.
