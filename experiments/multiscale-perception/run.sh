#!/bin/sh
# Build the bounded fixture outside the application workspace. Only public code.
set -eu
if [ "$#" -ne 2 ]; then
  echo "Usage: sh run.sh /path/to/this-public-checkout /path/to/output-directory" >&2
  exit 2
fi
this_repo=$(cd "$1" && pwd)
mkdir -p "$2"
out=$(cd "$2" && pwd)
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)
rev=5c0be16368eefbdc3a93372a1c806121bfb79d2e
test "$(git -C "$this_repo" rev-parse HEAD)" = "$rev"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT HUP INT TERM
mkdir "$work/src"
cp "$here/Cargo.toml" "$here/Cargo.lock" "$work/"
cp "$here/src/main.rs" "$work/src/"
git -C "$repo" archive HEAD crates/kinematics | tar xf - -C "$work"
git -C "$this_repo" archive "$rev" crates/this-inert-generator | tar xf - -C "$work"
# The optional application Harness path cannot exist in this isolated directory.
# Remove that manifest-only, disabled dependency; all Rust source is unchanged.
# No production manifest or crate is edited.
awk '!/^this-harness =/ { if (/^harness = /) print "harness = []"; else print }' \
 "$work/crates/this-inert-generator/Cargo.toml" > "$work/isolated.toml"
mv "$work/isolated.toml" "$work/crates/this-inert-generator/Cargo.toml"
{
  echo "this_3d_head=$(git -C "$repo" rev-parse HEAD)"
  echo "this_3d_kinematics_tree=$(git -C "$repo" rev-parse HEAD:crates/kinematics)"
  echo "this_head=$rev"
  echo "this_generator_tree=$(git -C "$this_repo" rev-parse "$rev:crates/this-inert-generator")"
  rustc --version
  cargo --version
} > "$out/source.txt"
cd "$work"
cargo test --locked > "$out/test.log" 2>&1 || { cat "$out/test.log"; exit 1; }
cargo run --locked --quiet > "$out/witness.json"
cat "$out/test.log"
