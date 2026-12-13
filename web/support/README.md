# Shared example and test inputs

This directory contains neutral inputs shared by runners under `web/examples`
and tests under `web/test`. Both package manifests ship the inputs because the
examples are bundled. Nothing here is an exported engine API.

Use `web/test/support` for fixtures that only tests or their development
runners need. Tests that intentionally exercise an example's behavior can
import that example directly.

For example, the level-pack fixture owns the synthetic GLB and world inputs;
the CLI and authored-play host consume them without becoming test
dependencies. The assembly test owns its instance data; its import of the
example's preparation function is intentional.
