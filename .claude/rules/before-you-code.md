# Before you change any code in DocuMend

These rules apply to every task in this repository, whoever asks for it.
DocuMend already works: accounts, the editor, every writing check, encrypted
sync, sharing and offline use. The job of every change is to add something
without breaking any of that. If a rule here and a request conflict, stop and
ask the person before writing code.

---

## 1. Pre-checks (do these before editing anything)

1. **Clean tree.** Run `git status`. If there are uncommitted changes you did
   not make, stop and ask whose they are. Never discard them.
2. **Up to date.** Run `git pull origin main` while on `main`.
3. **Own branch.** Create a branch for the task, never work on `main`:
   `git checkout -b feature/<short-name>` (or `fix/<short-name>`).
4. **Baseline.** Run these and write the results down in the chat, so they can
   be compared afterwards:
   - `npm run build` (must pass)
   - `npm run lint` (record the warning count; it was 21 on 13 Dec 2026)
   - `npm run test:vault`, `npm run test:share`, `npm run test:nli`,
     `npm run test:refs`, `npm run test:atrest`, `npm run test:accounts`
   - `cargo test` inside `engine/`, if Rust is installed (133 tests passed on
     13 Dec 2026)
   - `npm run test:engine`, if `src/engine/pkg` exists (it only exists after
     `npx wasm-pack build engine --target web --out-dir ../src/engine/pkg`)
   If anything already fails before you start, report it and ask whether to
   fix it first. Do not mix that fix into the new feature.
5. **Read before planning.** Read the files you expect to change, the pages
   that use them, and the relevant doc in `docs/`. Search for every caller of a
   function before changing its signature.
6. **Plan first, code second.** Before editing, show a plan that lists: what
   will change, every file that will be touched, any new dependency, any
   database change, how it will be tested, and what could break. Wait for the
   person to approve the plan.

---

## 2. Things that must never break

### The privacy promise
- Document **text** never reaches the server in readable form. It leaves the
  browser only through encrypted sync (`src/sync/blobs.js`, sealed with the
  vault key from `src/storage/vault.js`) or the Share page
  (`src/storage/shareCrypto.js`, `src/share/p2p.js`, `src/share/sharedDocs.js`).
- `api/src/routes/documents.js` refuses any metadata request that carries
  content (`FORBIDDEN` list). Never weaken or remove that check.
- Any new feature that sends anything off the device (for example S8, the
  CrossRef lookup) must be **opt-in** with a switch in Settings, off by
  default, and must send only the smallest thing it needs (a DOI or a
  reference title), never the document text. Say exactly what is sent in Help.
- Never log, print or store document text, passphrases, recovery codes, keys or
  tokens. Never commit `.env`, `.env.local` or `api/.env`.

### Data that users already have
- **Browser database (Dexie, `src/storage/db.js`):** never edit an existing
  `db.version(n)`. To add a store or index, add a new
  `db.version(n + 1).stores({...})` below the last one (currently version 7)
  that repeats every store, and update `docs/data-model.md`.
- **Server database (Prisma):** never edit or delete anything in
  `api/prisma/migrations/`. Change `api/prisma/schema.prisma`, then create a new
  migration with `npx prisma migrate dev --name <what-changed>`. The database is
  shared by the whole team on Neon: say before running a migration, and never
  run `prisma migrate reset` or anything that drops data.
- Never rename or remove a field that existing records use. Add new fields
  as optional, with a sensible default.

### The engine
- Every writing check exists twice: in Rust (`engine/src/`) and in JavaScript
  (`src/engine/fallback.js`). A change to a check must be made in **both**, with
  a case added to `scripts/engine-parity-cases.mjs`, and a Rust unit test.
- Analysis runs in the worker (`src/engine/worker.js`). Never move it onto the
  main thread; typing must not stutter.

### Working features to smoke-test (section 4)
Sign up, log in, Google and email-link sign-in, forgot password, dashboard,
create document, create folder, import .docx/.txt/.md, editor typing and
auto-save, export (.docx, .txt, print to PDF), version history, review panel
findings and fixes, citation style and insert citation, Settings switches,
encrypted sync (set up, lock, unlock), Share (encrypted file, room-code P2P),
plan limit (11th document on Basic is refused), dark mode, privacy mode,
offline use.

---

## 3. How to write the change

- **Smallest change that does the job.** Do not refactor, rename, reformat or
  "clean up" code outside the task. Mention anything worth fixing instead.
- **No new dependency** without asking first, with the reason, its size, and
  whether a few lines of our own code would do.
- **Stack stays the same:** React 19 plain JSX (no TypeScript), Vite, plain CSS,
  Tiptap 3, Dexie, Fastify + Prisma. No router library, no state library, no
  UI kit, no Tailwind (`styles-utilities.css` is frozen).
- **Names:** components `PascalCase.jsx`, stylesheets `kebab-case.css`. A case
  mismatch builds on Windows and breaks on Linux, so check every import's case.
- **New page:** add the route in `src/App.jsx` **and** in `workspaceRoutes` in
  `src/components/workspace-nav.js`. Give its CSS a new class prefix and check
  that no other stylesheet uses it.
- **Honest screens:** if the change makes a feature work, or stop working,
  update all of these in the same branch: `src/pages/Help.jsx`,
  `src/pages/Features.jsx`, `src/plans/plans.js` (`available` flags), the
  README Status section, and the "Known open issues" list in `CLAUDE.md`.
  Never describe unbuilt work as finished.
- **Errors:** every network call needs a clear message for the user when it
  fails or the user is offline. Offline use must keep working.

---

## 4. Post-checks (before saying the task is done)

1. Run the same commands as the baseline. Build must pass, tests must pass,
   lint warnings must not go up. Report before and after side by side.
2. Run the app (`npm run dev`, and `npm run dev` inside `api/` if the change
   touches the server) and smoke-test the feature itself plus every item in the
   list in section 2 that the change could reach.
3. Show `git diff --stat` and walk through each changed file in a sentence.
   If any file changed that the plan did not list, explain why or undo it.
4. Only then commit, in small commits with clear messages. No
   `Co-Authored-By` trailer.

---

## 5. Git rules

- Never push straight to `main`. Push the branch and open a pull request.
  Merge with "Create a merge commit", not squash.
- Never force-push. Never use `git reset --hard` or `git clean` on work that is
  not yours.
- Never upload files through the GitHub website; it has silently reverted other
  people's work in this repo before.
- Pull before starting and before pushing. `src/App.jsx` conflicts often: keep
  every route from both sides.

---

## 6. Work that is left, in order

1. **S8:** check references against CrossRef and Semantic Scholar (opt-in,
   sends only DOI or title, results shown in the Review panel, works offline
   without it).
2. **S9:** sharing between accounts, comments, and a link a supervisor can open.
   Must stay end-to-end encrypted.
3. **S3 (rest):** encrypt documents inside IndexedDB, and the append-only
   `auditLog` store.
4. **S10:** Android app with Capacitor.
5. Images in the editor.
6. Split the 1.3 MB main bundle with dynamic `import()`.
7. Bring the 21 lint warnings down.
8. Payments, only if the project scope asks for it.

One item per branch and per pull request. Ask before starting the next one.
