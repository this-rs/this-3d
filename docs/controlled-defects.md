# Controlled defects

A witness test is only worth something if it fails when the thing it guards
is broken. `scripts/controlled-defects.json` records deliberate defects, one
line of source each, together with the tests that must notice:

```json
{"id": "geo-capsule-half-height-three", "issue": 168,
 "why": "Three is given the capsule's half height as the length of its cylindrical part",
 "file": "web/src/scene-v2.js", "find": "…", "replace": "…",
 "tests": ["test/scene-primitives.test.mjs"],
 "fails": ["Three draws every primitive at the contract extents, pivot, axes, normals and UV range"]}
```

```sh
node scripts/check-controlled-defects.mjs               # all of them
node scripts/check-controlled-defects.mjs --issue 168   # one lot
node scripts/check-controlled-defects.mjs --id geo-capsule-half-height-three
```

For each entry the script checks that `find` occurs exactly once in `file`,
runs the listed tests untouched (they must pass), writes the defect, runs
them again and requires every name in `fails` to be among the failed tests.
The file is restored whatever happens. The script exits non-zero when a
defect survives or when an entry no longer matches the source, so a
refactoring that moves the guarded line has to move the entry with it.

CI runs the whole list, each of six machines its part of it (`--part 1/6`): one after the
other they take an hour and a half. A witness goes to one part with all of its defects, for it
is run once untouched.

## What this is not

- Not mutation testing of the code base: the list is hand-picked, one defect
  per property a closing criterion names. A defect that is not listed says
  nothing about the tests.
- A witness is either node tests run from `web/` (`tests`, with the names
  that must fail) or one command run from `web/` (`command`, with text that
  must appear in its output), which is how a browser script is used. A
  Rust test is not expressible here yet.
- The entries match source text literally. They are brittle by design.
