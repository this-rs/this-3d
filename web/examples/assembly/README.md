# Host-side reusable assembly witness

`prepareAssembly(source, definition, placements)` expands one trusted JSON
`this.assembly/1` description at an exact explicit ID and revision. A
placement names a namespace and supplies a root translation. The only other
override is the RGB colour of an existing local material slot; it does not
rewrite shared materials. Nodes and material IDs become `instance.local`,
parent references never cross instance boundaries, and root box/sphere
colliders are derived from the same visual primitive. Namespace results are
deterministic regardless of the ordering of placements.

The output is a detached, ordinary SceneV2/World document, admitted by opening
and disposing a real World before returning it. Missing revision, bad local
references, cycles and collisions with base-world IDs fail without publishing
anything. The host can keep its active world, render graph and journal intact.
Material overrides and renderer objects are isolated across instances.

This is a repository example. It neither changes the public schema nor
introduces a package export. Only one dependency, fixed root box/sphere
colliders and local visual hierarchy are supported. Membership, contents of
the source registry and version immutability remain host responsibilities.
No sockets, nested imports, joint graph, asset URLs, model code, live spawning,
checkpoint migration or dynamic replacement are implied.

From the checkout, after `npm ci --prefix web --ignore-scripts`:

```sh
node --test web/test/assembly-consumer.test.mjs
```

The test constructs real Three scene objects and runs committed read-only
Rapier queries for two instances. Browser rendering and frame rate are not
covered by this headless recipe.

## Authored attachment points (v2 opt-in)

`prepareAssemblyWithSockets(source, manifest, placements)` accepts
`this.assembly/2` and returns `{world, sockets}`. A socket has a local
`id`, a local `node`, and an `offset: [x,y,z]` in that node's axes.
Nodes may also carry a unit `quaternion: [x,y,z,w]`. Each output row is
`{id, node, position}`, with instance-qualified IDs and its assembled position
in metres. Input translations and nested rotations are applied before exposing
the points. This is placement-time metadata, not a live constraint, attachment
orientation, scale transform, or an extra World entity. A host should use the
node address and source offset to follow subsequent animation. The v1 entry
point is unchanged. No new package export.
