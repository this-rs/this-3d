#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

if [ "$(uname -s)" != Darwin ]; then
    printf '%s\n' 'Ce lanceur est prévu pour macOS.' >&2
    exit 1
fi

if [ ! -x node_modules/.bin/vite ]; then
    npm ci --no-audit --no-fund
fi

nice -n 10 npm run build
nice -n 10 cargo build --locked -j 4 --manifest-path src-tauri/Cargo.toml --target-dir src-tauri/target
exec src-tauri/target/debug/this-3d-lab
