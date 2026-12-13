# Scene placement workbench

A small visual host for the installed SceneV2 editor, not a game editor or
runtime dependency. Click a shape in the Three.js canvas or select it with the
keyboard from the node menu. Set its parent-local X/Y/Z position in metres and
press Enter or **Apply position**. **Undo**, **Redo**, and the usual Ctrl/⌘ Z
shortcuts operate on the authored document rather than a live physics world.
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
unchanged second shape. These checks cover one fixture in Chromium, not native
devices, a general editor, or terrain editing.
