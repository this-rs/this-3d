# Capabilities: what is there, on what, and what holds it up

One line for each thing that the engine offers. The lines are data
([capabilities.json](capabilities.json), `this.capabilities/1`); the tables below are
written from them. Each says where the capability is imported from, what goes in and what
comes out, on which backend it has been verified and by which test, which deliberate
defect that test has been seen to catch, who uses it from an installed package, and what
it does not do.

| | |
| --- | --- |
| ● verified | public, with a witness that CI runs on that backend |
| ◐ isolated | shown by a test or an example of its own, and by nobody who installed it |
| – absent | not there |
| ? untested | nobody looked |

**Node** has no picture and no Three. **Browser** is Chrome, with Firefox and WebKit where the
witness says so. **Rust** is a native process. **Leptos** is the same Rust in a page. Two
backends that are both verified agree within what the page of the capability says, and no
further: nothing here says that they are the same to the bit unless a line does.

`stable`: its format has a version, and one that is not known is refused. `bounded`: it does what is
written, within the limits that are written. `experimental`: it may change without a word.

```sh
node scripts/check-capabilities.mjs                  # every line holds
node scripts/check-capabilities.mjs --write          # and the tables are written again
node scripts/check-capabilities.mjs --installed DIR  # every entry opens where the package was installed, with the names that it declares
node scripts/check-capabilities.mjs --ran DIR FILE   # what the witnesses that were just run said of themselves
node scripts/check-capabilities.mjs --held FILE…     # every witness of the matrix was run on this tree, and held
```

A level is written by hand, and held twice. The first check reads: the witness is a test that
its file declares, or a line that a script says at its end, and somebody runs that file. It
does not say that it was run. So each test, script and crate tells what became of it when it
is (`scripts/witness.mjs`), one that was skipped was not run, and once a commit of `main` has
gone through all who run witnesses the workflow *Every witness of the matrix, on one tree*
passes if each of the 190 has held on that very tree, and on no other.

A line is refused when its witness is not in the tree or nobody runs it, when nothing has
ever made it fail ([controlled defects](controlled-defects.md)), when a level is claimed without a witness, or when a
public entry of the package belongs to no line. It says nothing of how good a capability
is, nor of what another engine has. Whether they hold up together is for
[one scene, everywhere](one-scene.md).

<!-- lines -->

### Runtime, world and rendering (#15)

| Capability | Takes → gives | Node | Browser | Rust | Leptos | Measured | Limits |
| --- | --- | :-: | :-: | :-: | :-: | --- | --- |
| [**clock**](fixed-step-host.md)<br>`./motion` `.` `this-3d`<br>stable | elapsed seconds and what was left over → whole ticks of a sixtieth, at most five, and poses between two of them | ● | ● | ● | ? | Rust and JavaScript give the same steps and the same poses | five ticks a frame: what is beyond is let go, not caught up |
| [**world-step**](world-architecture.md)<br>`./world` `./world-document` `this-3d-native-world`<br>stable, `this.world/1` | a this.world/1 document, then the commands of each tick → a receipt for each tick, poses, events and refusals | ● | ● | ● | – | the same run twice is the same to the bit; Rust runs the same scenes to the bit where the page says so | 60 Hz, 256 bodies written in a document, a thousand with those that are born |
| [**checkpoint-replay**](checkpoint-producer.md)<br>`./world`<br>bounded, `this.world.snapshot/2` | a world at any tick, or the journal of its receipts → a checkpoint that resumes it, or the same run again from its first tick | ● | ● | – | – | resumes to the last bit; 100 kB for 24 bodies, 285 for 96 | restored by the same build only; another one is refused before anything is read |
| [**entities**](entities.md)<br>`./entities` `./world`<br>bounded, `this.entity/1` | parts of a document, and births or removals for a tick → where each part is, and batches that are taken whole or refused whole | ● | ? | ● | – | a batch whose last member is refused leaves tick, journal and checkpoint as they were | no generic component: a part is a node, a body or an actor |
| [**compositions**](compositions.md)<br>`./compositions`<br>bounded, `this.composition/1` | a closed set of versioned manifests → an ordinary world document | ● | ? | – | – | two instances of one part, one parameter apart, play in an installed consumer | done before the world is made: nothing here changes one that runs |
| [**world-editing**](world-tools.md)<br>`./world-editor`<br>bounded | commands on a document → a preview, a commit or the smallest set of commands that is wrong | ● | ● | – | – | edits undone and redone are the same documents | whole documents are kept in the history |
| [**world-inspection**](world-tools.md)<br>`./world-inspect` `./world-profile`<br>bounded | a world that runs → what it holds, the first tick where two runs part, and what each part costs against a budget | ● | ● | – | – | reading a world changes none of its receipts | a page is told the time of its graphics processor in Chrome only |
| [**modules**](world-modules.md)<br>`./modules` `./module-sandbox` `./module-sandbox/node`<br>bounded | pure tick functions of the host or of a stranger, and what they were granted → bounded commands, or the module put back as it was | ● | ● | – | – | a module that throws, stalls or answers too much is taken out and the world goes on | the memory of a cell in a page is not bounded; under Node it is |
| [**decisions**](world-decision-witness.md)<br>`./decisions`<br>bounded | what an actor sees and an answer that comes late → timed intents, or a refusal when the answer is out of date | ● | ? | – | – | a wait of two seconds gives the receipts of a run without it | one plan for an actor at a time |
| [**experiments**](world-architecture.md)<br>`./lab`<br>bounded, `this.world.experiment/1`, `this.world.trial/1` | a world, seeds and two observers → paired trials that replay | ● | ? | – | – | a trial replays tick for tick | one actor for a trial |
| [**scene-simulation**](world-body-kinematics.md)<br>`./simulation` `./physics`<br>bounded | bodies for the nodes of a scene that is drawn → their poses on its nodes | ● | ? | – | – | poses agree with those of the world | the older path: a world document is the way to have actors, receipts and replay |
| [**spatial-queries**](world-query-families.md)<br>`./world` `this-3d-native-world`<br>bounded | rays, overlaps and sweeps of balls, boxes and capsules, by family of targets → what is met first, or everything that is met, with a bound | ● | ● | ● | – | Rust answers the same without a tree, to the bit on the shared fixtures | an actor is met as its capsule and the limbs that the host tells |
| [**actors**](actor-locomotion.md)<br>`./world` `this-3d-native-world`<br>bounded | intents: where to go, and to jump → a walk over steps, slopes and moving floors, and the ground that bears it | ● | ● | ● | – | Rust and the web walk the same to the bit | an actor is not swept against what comes at it faster than 30 m/s |
| [**navigation-grid**](world-navigation.md)<br>`./navigation`<br>bounded | a grid that the host declares, and the bodies of a world → a route that a capsule can walk, checked again before each stage | ● | ● | – | – | a corridor that is blocked, then opened, is walked round and then through | ground must be a body; web and Node only |
| [**navigation-mesh**](world-navmesh.md)<br>`./navmesh`<br>bounded, `this.navmesh/1` | the shapes of a world document and the size of a walker → the ground it can stand on and the shortest way over it, links that are executed included | ● | ● | – | – | the length of the route is that of the geometry | 20,000 cells; no cost by area, no crowd |
| [**grip**](world-grip.md)<br>`./grip`<br>bounded | an actor, a body it may carry and a hand → the body carried by a bounded force, or let go | ● | ? | – | – | an object that is out of reach, too heavy or gone is refused | one body for a grip |
| [**far-origin**](world-origin.md)<br>`./world` `this-3d-native-world`<br>bounded | a frame that is moved while the world runs → the same world, near its new origin | ● | ● | ● | – | 3.1 km over 392 tiles, the frame moved twelve times: the same place at every tick, to the bit | one frame for a world: a thousand metres from it a body has the precision of that distance |
| [**residency**](cell-publication.md)<br>`./cell-residency` `./cell-publication` `./cell-tiles` `./cell-loader` `./cell-loader/node` `./cell-three` `this-3d-native-world` `this-3d-world`<br>bounded | where the travellers are, and a source of cells → cells asked for, cancelled, published whole at a tick, and dropped | ● | ● | ● | – | a gateway is crossed as the document says it, whatever the order of arrival; Rust reads the same files | who outruns the files falls; one height for a place |
| [**terrain-authoring**](terrain-authoring.md)<br>`./terrain` `this-3d-world`<br>bounded | a recipe of relief, brushes, chunks → tiles with heights and normals, and levels of view that meet | ● | ● | ● | ● | two neighbours agree on their seam at every level | authoring: the collider of a world is not edited by it |
| [**staged-replacement**](staged-replacement.md)<br>`./staged-replacement`<br>bounded | a candidate that is made aside → the new one in one go, or the old one left whole | ● | ● | – | – | a candidate that fails leaves the pixels of the one before | the host says when both may exist |
| [**sessions**](world-session.md)<br>`./session` `./prediction` `this-3d-session` `this-3d-world`<br>bounded, `this.net-trace/1` | messages of players, late, lost, twice or out of order → one run for the authority, a foreseen one for each player, corrected | ● | ● | ● | – | after the last loss, every client has the world of the authority | the host carries the bytes and knows who is who |
| [**characters**](incarnation.md)<br>`./embodiment` `./incarnation` `./narrative`<br>bounded | who a character is, what it lived, and the body that it has → what it may recall and do, whatever body it has next | ● | ? | – | – | what a character learnt in one body is known in the next, and nothing that it did not see | one process that is trusted; no model is run by the engine |
| [**scene-document**](scene-primitives.md)<br>`./scene-schema` `./scene-primitives` `./scene-editor` `this-3d-optics`<br>stable | a scene, version 2 → the same scene, admitted, or where it is wrong; or edited, undone and redone | ● | ● | ● | ● | Rust and JavaScript admit and refuse the same cases | a field that is not known is refused |
| [**out-of-sight**](out-of-sight.md)<br>`./three`<br>bounded | a scene that is drawn, and an eye → what is in sight told to the graphics processor, and the rest left out without a hole in the picture, in its shadows or in what a pointer finds | ● | ● | – | – | 36 pictures the same as with nothing left out, for 19 to 21 meshes of 86, figures that their bones took away and corners that a long node drew out among them | by sight alone: what stands behind a wall is told; a batch is in sight or not as a whole |
| [**scene-drawing**](same-picture.md)<br>`./scene-v2` `./scene` `./three` `this-3d-leptos`<br>stable | a scene, version 2, and a canvas → its picture by Three, objects by their ID, what is under a pointer | ● | ● | ● | ● | within a byte of the Rust tracer, scene by scene, in three browsers; its page lists what is not | by the materials of Three a metal mirrors no neighbour, and a clear body hides another |
| [**ray-tracing**](hybrid-optics.md)<br>`./optics` `./optics/gpu` `./optics/three` `this-3d-optics` `this-3d-leptos`<br>stable | the same scene → its picture by rays, in Rust, on the processor or the graphics processor | ● | ● | ● | ● | one picture whatever draws it, within a byte | one lamp casts shadows; nothing that is diffuse lights its neighbour |
| [**clear-light**](clear-bodies.md)<br>`./clear-bodies` `./caustics` `this-3d-optics`<br>bounded | glass and liquids of a scene → what is seen through them, and the light that they gather | ● | ● | ● | – | within a few bytes of the tracer | one clear body is not seen through another, unless rays are traced |
| [**scene-effects**](scene-effects.md)<br>`./scene-effects` `./scene-effects-sim` `this-3d-optics`<br>bounded | up to 64 effects of a scene, and the time → smoke, sparks, rain and trails, the same at the same time | ● | ● | ● | ● | the same grains in Rust and in JavaScript | they are seen and touch nothing |
| [**cinematics**](cinematics.md)<br>`./cinematic` `./cinematic/three` `this-3d-cinematic`<br>bounded | shots, cuts and actions on a timeline → camera and actions of any time, forwards or backwards | ● | ● | ● | ? | positions the same in Rust and in JavaScript to the bit, rotations to 3e-16 | plain data: nothing is run |
| [**poses**](pose-graph.md)<br>`./pose-blend` `./pose-graph` `./pose-three` `this-3d-pose`<br>bounded | clips by ticks, states and what makes them change → one pose, whole, and a state that is plain data | ● | ● | ● | – | Rust and JavaScript part by 9e-15 at the most; four numbers out of five are the same to the bit | scales multiply axis by axis |
| [**inverse-kinematics**](inverse-kinematics.md)<br>`./inverse-kinematics` `this-3d-kinematics`<br>bounded | a chain of bones and a target → angles that reach it, or come as near as they can | ● | ? | ● | – | Rust and JavaScript part by 9e-16 at the most | no twist limit, one bend |
| [**inputs**](input-sequencing.md)<br>`./input-actions`<br>bounded | keys, sticks and pads as the host reads them → the actions of a tick | ● | ● | – | – | one press is one press, however long the frame | no real pad has been tried yet |
| [**sound**](spatial-audio-cues.md)<br>`./spatial-audio` `./audio-output`<br>bounded | who listens, and where the sounds are → how loud on each side, and the nodes that play them | ● | ● | – | – | what comes out of three browsers has the levels that were asked | left and right: before and behind sound alike |
| [**interface-anchors**](ui-anchors.md)<br>`./ui-anchors` `./ui-mirror`<br>bounded, `this.ui-anchors/1` | points of the world and what they say → where they are on the page, which one has the focus, and elements that a screen reader reads | ● | ● | – | – | the reader says the names in the order of the page, in three browsers | one screen reader, on Linux |

### Physics and fluids (#14)

| Capability | Takes → gives | Node | Browser | Rust | Leptos | Measured | Limits |
| --- | --- | :-: | :-: | :-: | :-: | --- | --- |
| [**rigid-bodies**](rigid-mechanics.md)<br>`./world` `./physics` `this-3d-native-world`<br>bounded | balls, boxes, capsules, cylinders, hulls and compounds, with mass, friction and rebound → motion, sleep and contacts | ● | ● | ● | – | fall, slide, rebound, stacks and rolling against their closed forms | 400 m/s; rolling resistance and spinning friction are not measured |
| [**joints-motors**](world-hinge-motor.md)<br>`./world` `this-3d-native-world`<br>bounded | balls, hinges and slides with stops and motors → bounded motion, and the torque and the work of a motor | ● | ? | ● | – | a loaded hinge holds the angle of its closed form | a slide has no motor on the web |
| [**contacts-sensors**](world-contacts.md)<br>`./world`<br>bounded | the step that a world has just taken → who touches whom, with the impulse of each contact, and who comes in and out of a zone | ● | ? | ◐ | – | the impulses told are the momentum lost | the last step only, 4,096 rows; Rust tells zones and no contact |
| [**surfaces-ground**](world-surfaces.md)<br>`./world` `this-3d-native-world`<br>bounded | meshes and heights as ground, terrain, and tiles that come while it runs → what bears, stops and is met by the queries | ● | ● | ● | – | a ball rolls over the seam of two tiles as over one | a surface does not move or bend |
| [**loads**](prescribed-fluid.md)<br>`./world` `./prescribed-fluid` `this-3d-native-world`<br>bounded | forces and torques of the host, or a fluid at rest or in motion around a ball → the load that was applied, in the receipt, and the motion that follows | ● | ? | ● | – | a ball that weighs half of its water stays half under, within 2 mm in a second | a reduced model: the fluid feels nothing |
| [**shallow-water**](shallow-water-2d.md)<br>`./shallow-water` `./shallow-water-2d`<br>bounded | a depth, a flow, a bed and walls → the flow a time later, with the volume and the momentum that were kept | ● | ● | – | – | volume kept to 1e-10 m³; waves, dry beds and shocks against their closed forms, and their order | depth-averaged: no wave breaks, nothing overturns |
| [**viscous-channel**](viscous-channel-1d.md)<br>`./viscous-channel`<br>bounded | a gap, a viscosity and a push → the profile of the flow | ● | ? | – | – | the parabola of Poiseuille to 7e-8 m/s; second order | between two plates that do not move, one component |
| [**incompressible-flow**](sphere-drag-validation.md)<br>`this-3d`<br>bounded | a grid, walls and a viscosity, in three dimensions → velocity and pressure, and what is left of the divergence | – | – | ● | – | drag of a ball against the measures of the literature, with its error | Rust alone: a reference, not a solver for a frame |
| [**water-body-exchange**](spatial-water-exchange-2d.md)<br>`./reciprocal-drag` `./spatial-water-exchange` `./hydrostatic-plate`<br>bounded | one body of a world and one basin or parcel → equal and opposite momentum, or a plate that the water bears and that moves it | ● | ? | – | – | what one loses the other gains, to the last digit that a float has | one body, one law at a time: the general way is the network |
| [**springs-cloth**](spring-lattice.md)<br>`./spring-lattice` `./lattice-skin` `./lattice-three` `this-3d-lattice`<br>bounded, `this.spring-lattice/1` | ropes, sheets and nets of points and links → their motion, where they break, and a surface to draw | ● | ● | ● | ● | catenary, waves, buckling and impact against their closed forms; Rust gives the same bits | an explicit step: a cloth stretches more than cotton does |
| [**coupling**](coupling-network.md)<br>`./coupling-port` `./coupling-network` `./coupling-sides` `./water-sides` `./lattice-world` `./liquid-sides` `./coupled-world` `this-3d-lattice` `this-3d-liquid`<br>bounded, `this.coupling-network/1`, `this.coupling-port/1`, `this.coupled/1` | up to sixteen solvers and the laws between them → one step of all of them, or none, and the books of what passed | ● | ● | ● | – | every exchange is counted twice and agrees; a law that is turned round is caught by the energy | sides are staggered, or iterated; a world cannot go back |
| [**films-porous**](film.md)<br>`./thin-film` `./film` `./porous-medium` `./porous-coupon` `./film-scene` `this-3d-liquid`<br>bounded, `this.porous-coupon/1` | a slope, a liquid, holes and a body that drinks → thickness, drops, what fell, and what was drunk | ● | ● | ● | ● | volume kept to 1e-17 m³; drops, fronts and imbibition against their closed forms; Rust gives the same bits | slow and thin: no inertia |
| [**grains**](granular.md)<br>`./granular` `./soft-ground` `./ground-skin`<br>bounded, `this.granular-layer/1` | a bed, grains that rest at an angle, and the bodies of a world on them → how deep they lie and what still slides; what bears each body, the mark that it leaves; a surface to draw | ● | ● | – | – | a dam that breaks 0.3 % from its exact solution, heaps at their angle, a rest that does not move a bit; balls let fall as deep as in the laboratory within 20 %, a wheel within 13 % of Bekker; no volume lost | one height above each point, dry, of one kind; actors are not borne; a tall column that falls apart spreads a third too far |
| [**free-surface**](free-surface.md)<br>`./free-surface`<br>bounded, `this.free-surface/1` | a tank, a liquid, a gas and what is dropped in it → the surface as it overturns, tears and closes | ● | ● | – | – | a dam that breaks, a bubble that rises and a wave that dies against the literature | a cell is the smallest drop; no contact angle, no turbulence |
| [**structures-materials**](axial-material-validation.md)<br>`this-3d`<br>bounded | bars, beams and yarns, with their laws → loads, displacements and where they give way | – | – | ● | – | against the tables of the textbooks it names | Rust alone, offline: nothing of it is a tick of a world |
| [**schools**](school.md)<br>`./school`<br>bounded | members, neighbours and a signal → a push for each member | ● | ? | – | – | a school turns towards the signal and does not run into itself | a push, not a decision |

### Assets (#6)

| Capability | Takes → gives | Node | Browser | Rust | Leptos | Measured | Limits |
| --- | --- | :-: | :-: | :-: | :-: | --- | --- |
| [**asset-catalog**](asset-catalog.md)<br>`./assets` `./assets/three` `this-3d-optics`<br>bounded | GLB files that a host approves, with their licence, provenance and digest → what each is, how large, what it takes, what touches others for it and what stands for it, by its ID alone | ● | ● | ● | ● | a file one byte apart, too large or that asks for the network is refused before anything is made; its size and its clips as Three finds them, and a solid of its own | no address, no path; a file that names another is refused |
| [**asset-animation**](pose-graph.md)<br>`./asset-animation`<br>bounded | the clips of an asset and the tick → the pose of that tick, played, stopped, slowed, looped or crossed | ● | ● | – | – | the same tick gives the same pose, whatever was drawn between | a clip moves no collider |
| [**asset-lod**](mesh-authoring.md)<br>`./asset-lod`<br>bounded | the same thing more or less fine, and a distance → the one to show, without flicker | ● | ● | – | – | 144 triangles, 8, then 144, and the same receipts | a view changes; the body and its receipts do not |
| [**asset-revisions**](asset-revisions.md)<br>`./asset-revisions` `this-3d-optics`<br>bounded | a revision that is approved while a scene runs → the scene with it at the next tick, or with the one before | ● | ● | ● | ● | the world sees nothing of it, and undone it is the picture of before | bodies that stay; one with bones is refused |
| [**mesh-editing**](detailed-figure.md)<br>`./mesh-authoring` `./sculpt` `this-3d-mesh-edit`<br>bounded | a mesh, strokes, cuts, folds and creases → another mesh, its levels and its parts as assets, undone and redone | ● | ● | ● | – | 2,006 triangles cooked to 200,832 while their world runs, and the same digests in Rust and on a page | figures without bones |
| [**glb-conversion**](glb-import.md)<br>`./glb-import` `./glb-expand`<br>bounded, `this.glb-import/1`, `this.glb-expand/1` | a file drawn in another unit or axis, or written small → a plain one, in metres and with Y up, or a refusal that says why | ● | ● | – | – | a compressed file and its plain one draw the same picture | offline: the host says what a file was drawn in |
| [**level-packs**](level-pack.md)<br>`./level-pack` `./level-pack/load`<br>bounded, `this.level-pack/1` | worlds and the assets that they name → one file, or its shared textures beside it, and only what changed cooked again | ● | ● | – | – | a pack that was changed, or that claims more than it holds, is refused | cooked under Node, read anywhere |

<!-- end -->
