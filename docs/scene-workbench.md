# Scene placement workbench

A small visual host for the installed SceneV2 editor, not a game editor or
runtime dependency. Click a shape in the Three.js canvas or select it with the
keyboard from the node menu. Set its parent-local X/Y/Z position in metres and
press Enter or **Apply position**. **Undo**, **Redo**, and the usual Ctrl/⌘ Z
shortcuts operate on the authored document rather than a live physics world.
Add a box or sphere, optionally beneath the current selection. The demo
allocates unused IDs and does not reuse them during the session. Remove a box
or sphere only when no remaining node references it as parent; children are
never deleted implicitly. Add/remove use the same undo/redo.
**Export JSON** shows a validated snapshot for copying; it does not save,
upload or download automatically.

From the repository, using Node 24:

```sh
npm ci --prefix web --ignore-scripts
node web/scripts/scene-workbench.mjs --serve
```

Open the printed loopback address. Stop the local server with Ctrl+C. The
runner installs a local package tarball in a disposable directory and bundles
only the browser workbench from it. Dependency installation may use the npm
registry. The viewer itself requests no outside resources, and has no APIs for
writing files or editing an arbitrary remote scene.

For the reproducible Chromium check, install the Playwright Chromium browser
or set `CHROME_PATH` to an existing executable, then:

```sh
node web/scripts/scene-workbench.mjs --test
```

At 1,024 and 390 CSS pixels the check clicks a visible shape, submits the
coordinate with Enter, rejects an out-of-range value, undoes by keyboard,
redoes by click, and exports each state. It validates each snapshot through the
installed schema and reads actual composited WebGL pixels, including the
unchanged second shape. The same test creates visible primitives at both
widths, builds a parent/child pair, confirms that parent refusal keeps both
pixels and JSON, explicitly removes both, then verifies undo/redo of the
deletion in pixels and exported data. These checks cover one fixture in Chromium, not native
devices, a general editor, or terrain editing.
