#!/usr/bin/env bash
# The shell of the steps of a job whose witnesses are to say what became of them (`witness.mjs`): that of GitHub, `bash -e`, once
# Node and cargo know whom to tell. A step that is not run by a shell, such as the checkout, knows nothing of it.
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export WITNESSES="$(dirname "$here")/witnesses"
export NODE_OPTIONS="--import=$here/witness.mjs --test-reporter=spec --test-reporter-destination=stdout --test-reporter=$here/witness.mjs --test-reporter-destination=stdout"
export CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUNNER="node $here/witness-cargo.mjs"
exec bash -e "$1"
