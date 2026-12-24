/**
 * build-engine.test.mjs — when the Rust engine is built, and what happens when
 * it cannot be. With a made-up project and made-up tools: nothing real is built.
 *
 *   node --test scripts/build-engine.test.mjs
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-engine.mjs');
const windows = process.platform === 'win32';

/** A project with an engine, on a computer that has only the given tools. */
function project(t, tools) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'documend engine '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const folder of ['scripts', 'engine/src', 'tools', 'home']) fs.mkdirSync(path.join(root, folder), { recursive: true });
  fs.copyFileSync(script, path.join(root, 'scripts', 'build-engine.mjs'));
  fs.writeFileSync(path.join(root, 'engine', 'Cargo.toml'), '[package]\n');
  fs.writeFileSync(path.join(root, 'engine', 'src', 'lib.rs'), '// one\n');
  // The made-up wasm-pack keeps count of its builds, and fails when there is a file called "broken".
  fs.writeFileSync(path.join(root, 'tools', 'tool.mjs'), `
    import fs from 'node:fs';
    if (process.argv.includes('--version')) process.exit(0);
    fs.appendFileSync('builds.txt', 'x');
    if (fs.existsSync('broken')) process.exit(1);
    fs.mkdirSync('src/engine/pkg', { recursive: true });
    fs.writeFileSync('src/engine/pkg/documend_engine.js', '');
  `);
  for (const tool of tools) {
    const file = path.join(root, 'tools', tool);
    if (windows) fs.writeFileSync(`${file}.cmd`, `@"${process.execPath}" "%~dp0tool.mjs" %*\r\n`);
    else fs.writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/tool.mjs" "$@"\n`, { mode: 0o755 });
  }
  const system = windows ? path.join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin';
  const PATH = [path.join(root, 'tools'), ...(tools.length ? [system] : [])].join(path.delimiter);
  const home = path.join(root, 'home');
  return {
    write: (name, text) => fs.writeFileSync(path.join(root, name), text),
    builds: () => (fs.existsSync(path.join(root, 'builds.txt')) ? fs.readFileSync(path.join(root, 'builds.txt'), 'utf8').length : 0),
    run(args = [], more = {}) {
      const { status, stdout } = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-engine.mjs'), ...args], {
        encoding: 'utf8', env: { PATH, HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, ...more },
      });
      return { status, said: stdout };
    },
  };
}

test('the engine is built when it is missing or its source has changed, and not again otherwise', (t) => {
  const made = project(t, ['cargo', 'wasm-pack']);
  assert.match(made.run().said, /Built\./);
  assert.deepEqual([made.run(), made.builds()], [{ status: 0, said: '' }, 1], 'nothing to do, nothing to say');
  assert.equal(made.run(['--required']).status, 0);
  assert.equal(made.builds(), 1);
  made.write('engine/src/lib.rs', '// two\n');
  assert.equal(made.run().status, 0);
  assert.equal(made.builds(), 2);
  made.write('engine/src/new.rs', '// three\n');
  made.run();
  assert.equal(made.builds(), 3, 'a new file counts too');
  made.write('engine/src/lib.rs', '// four\n');
  assert.equal(made.run([], { SKIP_RUST_ENGINE: '1' }).status, 0);
  assert.equal(made.builds(), 3, 'switched off');
});

test('without the Rust tools the app is still built, and the terminal says which checks it uses', (t) => {
  const none = project(t, []);
  const { status, said } = none.run();
  assert.equal(status, 0);
  assert.match(said, /needs Rust .* and wasm-pack/);
  assert.match(said, /JavaScript copy of the checks/);
  assert.equal(none.run(['--required']).status, 1, 'npm run build:engine and Vercel need it');

  const half = project(t, ['cargo']).run();
  assert.equal(half.status, 0);
  assert.match(half.said, /needs wasm-pack \(/);
});

test('an engine that does not build stops Vercel, but not the work on the app, and is tried again', (t) => {
  const made = project(t, ['cargo', 'wasm-pack']);
  made.run();
  made.write('broken', '');
  made.write('engine/src/lib.rs', '// a mistake\n');
  const { status, said } = made.run();
  assert.equal(status, 0);
  assert.match(said, /The build failed/);
  assert.match(said, /may be older than engine/);
  assert.equal(made.run(['--required']).status, 1);
  assert.equal(made.builds(), 3, 'each run tries again');
});
