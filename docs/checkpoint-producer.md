# Opaque physics checkpoint compatibility

A physics checkpoint contains Rapier's opaque binary state and stable engine
object mappings. It is not a portable scene, an event journal, a migration
format, or an untrusted import format. Use a matching authored scene/options
and compatible producer for continuation. For an incompatible producer,
create a fresh World and replay a validated visible command log if the host
accepts the resulting behavior. An old binary is never silently restamped,
normalized, or decoded as current.

| Envelope | Current version | Older version |
| --- | --- | --- |
| Direct `PhysicsWorld.checkpoint` | `metagochi.physics/2` with `producer` | Rejected before opaque bytes |
| `World.checkpoint` | `this.world.snapshot/2` with the inner physics checkpoint | Rejected |
| Reciprocal drag and spatial water exchange | `this-3d.reciprocal-drag/2` and `this-3d.spatial-water-exchange/2` | Rejected, including a foreign inner World spliced into a current envelope |
| [Coupled world](coupled-world.md) | `this.coupled.snapshot/1` with inner World checkpoint, field values and field WASM digest | Rejected |
| Desktop lab saved state | `this.3d.lab.checkpoint/3` with the inner physics checkpoint | Rejected before converting JSON byte arrays |

The ordinary `this.world/1` document and desktop lab command journal formats
are unchanged. World snapshots also require the same authored source and any
referenced asset digests. Equality of apparent geometry, a solver version
string, or a scene ID alone does not establish opaque checkpoint compatibility.

## Source producer fingerprint

Run `node scripts/checkpoint-producer.mjs` after changing covered inputs; the
main Web CI verifies the generated module is current and checks generation in a
temporary copy. The format is `this-3d.web-checkpoint-producer/1:sha256:<hex>`.
Generation hashes a deterministic JSON manifest containing:

- the fingerprint schema identifier;
- the exact `@dimforge/rapier3d-compat` version, verified against root and Web
  package pins and their Web lock entry, and the Web lock's SHA-512 integrity;
- the sorted relative names and per-file SHA-256 digests of regular JS
  (`.js`, `.mjs`, `.cjs`) and WASM files recursively under `web/src/`,
  including fluid/nested World owners, excluding the generated module itself.
  JS CRLF and LF are normalized; WASM files, if present, are hashed byte-for-byte.

After Rapier initialization, Web PhysicsWorld compares Rapier's loaded version
with the generated expected version. On restore, format and producer are
checked before access to checkpoint bytes, and the constructor checks them
again before calling Rapier. Composite and lab owners validate the inner
producer before processing saved fluid arrays or converting encoded bytes.

The fingerprint is deliberately conservative: a comment or unrelated
visual/helper change under the covered directory can invalidate saves even
if it makes no physics difference. Regeneration is a local Node command
(no dependencies, timestamps, checkout path or network) and a small generated
diff. The generated module is a shared file: on integration or a merge conflict,
resolve the actual sources and dependency lock first, then regenerate on the
combined tree and re-run the checks; do not keep a stale ours/theirs digest.
Future runtime dependencies, source trees or module kinds outside the
coverage need explicit generator review. Tests, docs, declarations, host
callbacks, desktop app code, generated bundles, generated motion WASM outside
`web/src/` and runtime environment details are not fingerprinted. The recorded
lock integrity and runtime version are not a hash of the actually loaded
JavaScript/WASM artifact or an attestation; even a matching producer does not
make forged, modified, corrupt or externally supplied checkpoint bytes safe.

## Provenance of generated files

The repository marks the generated producer module and root npm manifest with
`linguist-generated=true` in `.gitattributes`. Regenerate them with
`node scripts/checkpoint-producer.mjs` and `node scripts/sync-package.mjs`
respectively. `web/package.json` is the input, not a generated output.
A short hand-written entry point such as `web/src/index.js` is not generated.

This metadata is for tooling and reviewers. It neither changes the checkpoint
producer nor removes either file from the runtime dependencies. An indexer
can use the metadata for an opt-in view of hand-written source without
erasing the structural dependency edges.
