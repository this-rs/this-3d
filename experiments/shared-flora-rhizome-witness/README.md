# Native shared Flora world — isolated proposed witness

Source pins:
- This-3D main e83de63117d3949bf02a92d9b9497b233a92ecab, tree b12ce08b33327348a4d446762a84ff4d979011fb. Merged certified Flora LOD #486. Actual stand(), grow(), Tree::browse(), Tree::model(DETAILS), Tree::portrait() used. No replacement mesh, generated image or duplicate renderer.
- This resolver 0b4055e74e9425b2e986f4c369c59912f26b5b73, exact same git URL/revision as Flora manifest. #687 used d242c83; its Obrain/WAL methodology is reused, not assumed proof of this different resolver tree.
- Obrain b238f84b78e7d89a45e7b9117ab142aa77b6847b, real substrate, Session transactions, CognitivePersona on_reward, exact version used by qualified #687.

One synthetic tree identity (stand slot, family, seed, site and pin; mutable
age and pruning excluded). The initial public physical geometry/state is
serialized in canonical bounded chunks: exact bit patterns for **all public
axis fields** (topology, life/gone flags, shoots, points, wood sections, light),
tree age/height and species declaration. Exact bytes and SHA checked against
fresh generator state after reopen. Axis private integration fields are not
exposed; no claim of full simulator continuation/collision/constitutive physics.

Two synthetic player IDs: A proposes +1 growth-year (native grow), B pruning
threshold derived from actual base branch terminals (native browse). Each
reads and verifies same persisted base, independently constructs the candidate
and native This proof, then appends distinct provenance+replay through its own
real Obrain writer session on the one world store. Unknown/foreign identity
and stale base cases refused before writing. The canonical merge applies
growth then browse, requires both actual effects, retains version 1 inactive
and all contribution proof receipts with REPLACES/INCORPORATES edges.
No hidden fallback if Flora geometry cannot support the chosen operations.

Two simulated device-reader threads open the same saved world, independently
regenerate the exact state and run near DETAIL[0] vs far DETAIL[3] plus actual
portrait. Mesh fingerprint/triangles must differ, while physical state before
and after LOD remains identical. The far stem-to-card radial deviation is
checked directly against the source vertices with the unchanged 0.10 m bound;
nonascending stem refused. This is a CPU geometry check, not a Metal/visual
quality/GPU/network or actual two-hardware-device qualification.

Each player has its own real isolated temporary Obrain private store; one own
synthetic memory and actual CognitivePersona feedback after reading it, weight
persisted. Only public participant ID and authored world contributions appear
in shared world. Reopen reader verifies private owner and its own weight,
query for other owner empty and no private-memory node in the world. This is
handle/storage isolation witness, NOT IAM adversarial authorization; no real
user data. Persona KNOWS weights never serve as access control.

No external DB path is accepted: all stores are tempdirs automatically cleaned.
No user database, assets, model weights, provider, or camera/microphone used.
Run once in isolated cloud/CI, bounded build jobs; no Mac heavy build:
    cargo generate-lockfile
    cargo test --release --locked
    cargo run --release --locked

Rustfmt edition 2024 checked; exact public source signatures reviewed.
Native compilation and runtime are **not yet executed**. No performance,
photorealism, completed shared-world proof or successful CI claimed until
real run succeeds. The isolated draft PR adds a dedicated CI workflow; no merge or production default change. The workflow retains exact checkout/tree, compiler, host, generated lock, native test and a second fresh-world demonstration. Canonical full witness JSON must agree across both executions. No images are generated or substituted.
