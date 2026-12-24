# DocuMend API

Accounts, plans and document **metadata**. The document text never reaches this
server in a form it can read: encrypted sync and shared documents (S9) arrive
already encrypted, and the keys stay with the people.

Fastify 5 · Prisma · Postgres · JWT.

## Setup (once)

```bash
cd api
npm install
```

1. **Get a database.** Easiest is [neon.tech](https://neon.tech) — free, nothing
   to install: sign up → *New project* → copy the connection string.
2. `copy .env.example .env` (Windows) and paste the connection string into
   `DATABASE_URL`.
3. Put a long random value in `JWT_SECRET`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```
4. Create the tables:
   ```bash
   npx prisma migrate dev --name init
   ```

## Running

```bash
npm run dev      # http://localhost:4000, restarts on save
npm run studio   # a browser view of the database
```

Check it is alive:

```bash
curl http://localhost:4000/health
```

Deploying it to Render: see "Deploying" in the main README, and `render.yaml`.

## Routes

| Method | Route | Needs a token | What it does |
| --- | --- | --- | --- |
| GET | `/health` | no | server + database are up |
| POST | `/auth/signup` | no | `{ email, name, password }` → user + tokens |
| POST | `/auth/login` | no | `{ email, password }` → user + tokens |
| POST | `/auth/refresh` | no | `{ refreshToken }` → a new access token |
| POST | `/auth/logout` | no | `{ refreshToken }` → that device is signed out |
| GET | `/auth/me` | yes | the signed-in user |
| GET | `/documents` | yes | metadata for this account |
| PUT | `/documents/:id` | yes | add/update metadata |
| DELETE | `/documents/:id` | yes | mark deleted, remove its encrypted copy, and end its share |
| GET, PUT | `/vault` | yes | the account's wrapped vault keys, for encrypted sync |
| GET, PUT, DELETE | `/documents/:id/blob` | yes | one document's encrypted copy, kept in the database; a save names the version it replaces |
| GET, POST, PATCH | `/sharing/key` | yes | this account's key pair (the private half sealed), and whether others may find it |
| POST | `/sharing/lookup` | yes | `{ email }` → that person's public key, if they receive documents; 30 in 10 minutes |
| POST | `/shares` | yes | share a document with a first person |
| GET | `/shares/mine`, `/shares/with-me` | yes | what this account shares, and what others share with it |
| GET, PUT, DELETE | `/shares/:id` | yes | read, save, or stop sharing (owner only) |
| GET | `/shares/:id/status` | yes | role and revision, without the text |
| POST | `/shares/:id/rekey` | yes | replace the document's key after someone was removed (owner only) |
| PUT | `/shares/:id/people` | yes | add a person (owner only) |
| PATCH, DELETE | `/shares/:id/people/:personId` | yes | change or end their access; people may remove themselves |

Send the access token as `Authorization: Bearer <token>`.

## The two tokens

- **access token** — JWT, 15 minutes, sent with every request. It names its
  session, so it stops working the moment that session ends.
- **refresh token** — random string, 30 days, stored as a SHA-256 hash in the
  `Session` table. It can be revoked, which is what signing out does.

## Passwords

`scrypt` from Node's own crypto module, with a random 16-byte salt per user.
No native packages to compile, and the password itself is never stored.

## Limits

Counted per visitor, in memory (`src/lib/limits.js`): 10 wrong passwords for one
account and 100 in all in 15 minutes, 60 new accounts an hour, 30 wrong room
codes in 10 minutes, 20 open rooms. The answer is **429 slow_down** with
`retry-after`. One account holds 1000 documents (**403 too_many**) and 200 MB of
encrypted copies (**413 storage_full**).

## What this server refuses

`PUT /documents/:id` rejects any body containing `content`, `html`, `text`,
`body` or `plainText` with **400 content_not_allowed**. A privacy promise that
is only in the documentation is not a promise; this one is in the code.

The sharing routes go further: a body may hold only the fields listed in
`src/routes/shares.js`, each in its encrypted shape, so any other field is
refused the same way. Two people saving at once cannot overwrite each other: a
save names the revision it replaces, and only one of them wins.
