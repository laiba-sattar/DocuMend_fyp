#!/usr/bin/env bash
# Builds the Rust engine (engine/) to WebAssembly in src/engine/pkg, the folder
# the analysis worker loads it from. Without that folder the app still works,
# on the JavaScript copy of the checks (src/engine/fallback.js).
#
# Vercel runs this before `npm run build` (see vercel.json). Its build machines
# have no Rust, so there it first installs a minimal Rust toolchain and the
# wasm-pack binary, which adds a few minutes to each deploy. On a computer that
# already has both, it only builds: `npm run build:engine` does the same.
#
# To deploy without the Rust engine (for example if this step ever breaks),
# set SKIP_RUST_ENGINE=1 in the host's environment variables.
set -euo pipefail

WASM_PACK_VERSION="0.15.0"

if [ "${SKIP_RUST_ENGINE:-}" = "1" ]; then
  echo "SKIP_RUST_ENGINE=1: building without the Rust engine; the JavaScript checks are used."
  exit 0
fi

cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"

if ! command -v cargo >/dev/null 2>&1; then
  if [ "$(uname -s)" != "Linux" ]; then
    echo "Rust is not installed. Install it from https://rustup.rs, then run this again." >&2
    exit 1
  fi
  echo "Installing Rust (minimal profile)..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
    | sh -s -- -y --profile minimal --default-toolchain stable --no-modify-path
fi
if command -v rustup >/dev/null 2>&1; then
  rustup target add wasm32-unknown-unknown
fi

if ! command -v wasm-pack >/dev/null 2>&1; then
  echo "Installing wasm-pack ${WASM_PACK_VERSION}..."
  tools="$(mktemp -d)"
  curl --proto '=https' --tlsv1.2 -sSfL \
    "https://github.com/rustwasm/wasm-pack/releases/download/v${WASM_PACK_VERSION}/wasm-pack-v${WASM_PACK_VERSION}-x86_64-unknown-linux-musl.tar.gz" \
    | tar -xz -C "$tools" --strip-components=1
  export PATH="$tools:$PATH"
fi

wasm-pack build engine --target web --out-dir ../src/engine/pkg --release
