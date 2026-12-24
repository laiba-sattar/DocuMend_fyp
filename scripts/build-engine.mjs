/**
 * build-engine.mjs — builds the Rust engine (engine/) into src/engine/pkg, but
 * only when that folder is missing or engine/ has changed since it was built.
 *
 * `npm run dev` and `npm run build` run this first. Without the Rust tools, or
 * when the build fails, they go on: the app then uses the JavaScript copy of
 * the checks (src/engine/fallback.js), and the terminal says so.
 *
 *   npm run build:engine     the same, but it ends with an error without an engine
 *   SKIP_RUST_ENGINE=1       leaves everything as it is
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = path.join(root, 'src', 'engine', 'pkg');
const stamp = path.join(pkg, 'built-from.txt'); // what engine/ was when the package was built
const required = process.argv.includes('--required');
const say = (text) => console.log(`[engine] ${text}`);

/** One value for everything the engine is built from. */
function source() {
  const engine = path.join(root, 'engine');
  const files = fs.readdirSync(path.join(engine, 'src'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).sort();
  const hash = createHash('sha256');
  for (const file of [path.join(engine, 'Cargo.toml'), ...files]) hash.update(`${path.relative(engine, file)}\n`).update(fs.readFileSync(file));
  return hash.digest('hex');
}

const env = { ...process.env };
const pathName = Object.keys(env).find((name) => name.toLowerCase() === 'path') ?? 'PATH';
env[pathName] = [env[pathName], path.join(os.homedir(), '.cargo', 'bin')].filter(Boolean).join(path.delimiter);
// Through the shell, because wasm-pack is a .cmd file when it comes from npm on Windows.
const run = (command, stdio) => spawnSync(command, { cwd: root, env, shell: true, stdio }).status === 0;

/** Ends without a new engine, and says what the app uses now. */
function without(reason) {
  say(reason);
  if (required) process.exit(1);
  say(fs.existsSync(path.join(pkg, 'documend_engine.js'))
    ? 'The app uses the engine built earlier, which may be older than engine/.'
    : 'The app uses the JavaScript copy of the checks, which gives the same answers.');
  process.exit(0);
}

if (process.env.SKIP_RUST_ENGINE === '1') {
  say('SKIP_RUST_ENGINE=1: not built.');
  process.exit(0);
}

const now = source();
if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === now) {
  if (required) say('Up to date.');
  process.exit(0);
}

const missing = [['cargo', 'Rust (https://rustup.rs)'], ['wasm-pack', 'wasm-pack (cargo install wasm-pack)']]
  .filter(([tool]) => !run(`${tool} --version`, 'ignore')).map(([, name]) => name);
if (missing.length) without(`Not built. It needs ${missing.join(' and ')}.`);

say('Building the Rust engine. This takes about a minute…');
fs.rmSync(stamp, { force: true }); // a build that stops half way does not count
if (!run('wasm-pack build engine --target web --out-dir ../src/engine/pkg --release', 'inherit')) without('The build failed; the reason is above.');
fs.writeFileSync(stamp, now);
say('Built.');
