# Versions, and what each promises

The package `@this-rs/3d` and the crates of this repository bear one version, in
`package.json` and in each `Cargo.toml`. They are on no registry. Whoever uses them
takes a commit, or the file that was packed from it.

## What is promised

| | Where it is written | Until when |
| --- | --- | --- |
| **Names**: every entry, with the functions and the types that it declares | [public-surface.json](public-surface.json), from the declaration files | What goes, or is called otherwise, is in the [changelog](../CHANGELOG.md) before it goes. What an entry gives without declaring it is nobody's to use |
| **Formats**: `this.world/1` and the like, on what is written and read again | the same file, and the table of [checkpoints](checkpoint-producer.md#two-independent-compatibility-axes) | A document says its format; one that is not known is refused, and never read as well as may be. A format that changes gets another number |
| **Behaviour** | the page of each capability, and its line in [the matrix](capabilities.md): `stable`, `bounded` or `experimental` | `stable`: a change of what it does is told as a change of name is. `bounded`: within the limits of its page. `experimental`: not at all |
| **Bits** | [one-scene.md](one-scene.md), [native-world-conformance.md](native-world-conformance.md) | Measured from one build to another backend of the same build. From one version to the next the physics may take another path: the changelog says so |

While the version begins by 0, the second number goes up when something that was promised
goes, the third when nothing does.

## What can be read again

| Written by an earlier build | Read by this one |
| --- | --- |
| A scene, a world, a composition, a graph, a level pack | As long as the format has the same number |
| The journal of a run (`exportWorldJournal`) | Replayed from its first tick by `replayWorldJournal`. By the same build it is the same run, or an error. By another one the caller has to accept that the physics changed, and is told the first receipt that differs |
| The state that anyone can read (`world.visibleState()`) | Always: numbers in plain text. What the solver remembered of the last contacts is not in it |
| A checkpoint | By the same build, to the bit. By another one it is refused, unless it is [migrated on purpose](checkpoint-producer.md#stage-a-migration-deliberately), when its binary format is known |

## To take a version

```sh
# npm: the packed file, held by its digest in the lock of whoever takes it
npm install --save-exact ./this-rs-3d-0.1.0.tgz
# or a commit
npm install github:this-rs/this-3d#<commit>
```

```toml
# Cargo: a commit
this-3d-optics = { git = "https://github.com/this-rs/this-3d", rev = "<commit>" }
```

**A candidate.** `node scripts/check-candidate.mjs --out=candidate` packs what a commit has
in it and writes `candidate.json`: the version, the commit and its tree, the digest of the
npm file, the crates. Two projects made for the purpose then take that candidate and
nothing of this repository: one by the npm file, whose digest is in its lock and which one
letter changed is enough to refuse, and one by Cargo, at that commit. Both run
[the scene that goes everywhere](one-scene.md) and have to say the same numbers, to the bit.
CI does it for each pull request and keeps the candidate.

## To change something

1. Write the change in the changelog, under what is not released: what is new, what is
   otherwise, what is gone, by name.
2. `node scripts/check-surface.mjs --write`. It refuses while something is gone that the
   changelog does not name.
3. Whoever reviews reads both in the difference.
