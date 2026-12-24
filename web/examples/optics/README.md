# Optique · comparer les pixels

La [scène SceneV2](./scene.json) contient une mire colorée derrière une sphère de verre.
Cliquez sur **Essai à 2,11** pour placer la sphère à 0,09 m sur X avec un indice
de 2,11 et un historique de 65 %. Glissez sur les images pour déplacer le verre.
**Sphère à +0,80 m** conserve le mode sélectionné et restaure le second essai
(indice 1,52, transmission, historique coupé, 600 × 400 et quatre échantillons).
Les colonnes 1–3, 4–15 et 16+ classent chaque pixel différent par son plus grand
écart de canal. Le premier objet rencontré par le rayon central Rust détermine
si le pixel se trouve sur la forme ou en dehors. Les deux décompositions
comptent tous les écarts, y compris les différences d’un seul niveau.

## Lancer

Depuis la racine du dépôt avec Node 22+, Rust stable et Python 3.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm ci --prefix web --ignore-scripts
npm --prefix web run optics
```

Ouvrez [la comparaison locale](http://127.0.0.1:8031/examples/optics/).
Après une mise à jour, relancez la commande pour recompiler les modules Rust et Leptos.
Le CLI wasm-bindgen doit correspondre à la version indiquée ci-dessus.

Pour transporter la démo, lancez `npm --prefix web run optics:offline` puis
ouvrez `web/build/Optique.html` dans un navigateur moderne avec WebGL 2.
Ce fichier embarque les scripts, les deux workers, Three.js, le WASM, les styles
et le JSON. Il fonctionne sans serveur et sans connexion. Si le navigateur
bloque les workers locaux, les deux instances WASM peuvent aussi calculer sur
le fil principal. Dans ce cas, les commandes attendent la fin du calcul.

## Trois modes

Par défaut, le sélecteur modifie **les deux vues** et compare deux calculs
indépendants de la même méthode, sans transfert d’image entre eux.

| Mode | À gauche | À droite |
| --- | --- | --- |
| Parité stricte | Capture des objets Three.js, puis traceur Rust et présentation WebGL 2 | Document JSON et traceur Rust dans une autre instance WASM |
| Rayons GPU | La page écrit le document pour le shader WebGL 2, dont la loi est celle du traceur | Leptos utilise RustGpu, qui écrit le document et pilote WebGL 2 en Rust avec le même shader |
| Rastérisation | Matériau physique du graphe Three.js | Leptos monte son propre rendu Three.js avec le même matériau, le même éclairage et une autre carte d’ombres |

**Comparer au CPU Rust** remplace seulement la vue de droite par la référence
CPU. Cette option sert à quantifier les erreurs de chaque approximation.
La précision GPU peut changer certains pixels. Le verre rastérisé estime
l’épaisseur traversée et échantillonne une image de fond, ce qui peut déformer
fortement les bandes. Deux rendus rastérisés identiques peuvent donc donner
une réfraction très différente du traceur.

L’image de droite provient de son propre tampon, présenté dans un Canvas 2D.
Les vues appariées utilisent le premier impact du rayon central pour calculer
les zones et la profondeur, sans recalculer la couleur sur CPU. Les données de
mouvement et l’historique restent spécifiques au traceur CPU.
Le compteur relit les deux tampons d’image à leur résolution de
calcul, avant le redimensionnement CSS. Une différence de 1 sur un seul canal RGBA
suffit à compter le pixel. Aucun seuil ne masque les erreurs. Aucune image de
référence ne remplace les pixels du GPU. Si une vue échoue, la comparaison
devient indisponible.

## Expériences

- **Géométrie** — Comparez la sphère, le cylindre et la lame inclinée à 32°.
  Le cylindre concentre les bandes suivant un seul axe. La lame produit un
  déplacement latéral. Une garde de 1 mm évite les faces confondues avec le sol.
- **Échantillonnage** — Le calcul rapide utilise un rayon central par pixel.
  Les réglages Fin et Détail moyennent quatre échantillons en lumière linéaire
  pour les deux traceurs. Le mode rastérisé dépend du MSAA du navigateur.
- **Écart entre rendus** — Les pixels orange représentent le maximum de l’écart
  des canaux, amplifié 16 fois. Le compteur utilise les valeurs originales.
- **Profondeur** — Le dégradé suit la première surface sur l’axe de la caméra,
  du clair à 3 m au sombre à 9 m. Le verre reste la première surface.
- **Mouvement** — Le vecteur pointe vers la position précédente du même point
  de la surface. Le turquoise indique la gauche et l’orange la droite.
- **Écart temporel** — En mode strict, coupez la transmission, réglez
  l’historique à 95 % et déplacez la forme. L’orange amplifie 96 fois les écarts
  avec l’image brute. Les métaux, le verre et les contours à couverture mixte
  sont exclus du mélange. Un changement de vue diagnostique conserve les données.
  Les modes GPU et rastérisé comparent les images sans filtre temporel.

Les [interfaces réutilisables](../../../docs/hybrid-optics.md) et
[l’adaptateur Leptos](../../../crates/leptos/README.md) fonctionnent en dehors de la démo.

## Measure the live paired GPU controls

After building both WASM modules, run
`node web/scripts/optics-live-pair.cjs` (set `CHROME_PATH` if needed).
It uses the live **Rayons GPU** view, with **Comparer au CPU Rust** off.
Playwright issues trusted Home/End events to the same horizontal lens control
for both views: an off-axis sphere at −0.80 and +0.80 m, IOR 1.52, 600 × 400,
4× sampling, no temporal history. The script confirms both WebGL fragment
programs use the identical GLSL body. Three.js hosts the left shader;
the right display comes from the live Leptos Rust WebGL renderer's readback.

The eight measured moves (four each direction after warm-up) report separately:
- summed wall time inside the WebGL draw API calls (submission, not the whole UI),
- blocking wall time inside each live `readPixels` call (may include queued GPU
  work; not an isolated shader or transfer time),
- draw count and the sum of submitted framebuffer/scissor rectangle areas.

Durations are summarized as median and maximum. The paired statistic is the
median of the eight same-edit Leptos-minus-Three differences on each duration,
not the difference of two medians. Keep the samples and fixed ordering visible.

Untimed moves capture fresh GPU bytes for each view and independently check
each pair for RGBA agreement (but for one pixel in ten thousand: each host tells
the shader where things are by its own arithmetic), the displayed right image, and nontrivial
movement between poses. Both measurement and verification keep the normal
page's live readbacks. No additional readback or pixel hashing is timed.

The application currently processes Leptos first on each frame and its Rust
driver may redraw only a scissored region while Three.js draws the full surface.
This is a fixed-order diagnostic of the real application, not an isolated
framework or GPU throughput benchmark. The runner explicitly uses SwiftShader
software WebGL with no asynchronous GPU-time measurement; it makes no hardware,
CPU-vs-GPU, raster-vs-ray or generalized performance claim. Raw samples are printed.

### Same method versus realism: surface oracle

From `web/`, with both WASM builds from `npm run optics` already present:

```sh
CHROME_PATH=/path/to/chromium node scripts/optics-surface-oracle.cjs build/surface-oracle
```

This drives the ordinary optics page with the keyboard to move the sphere to
+0.80 m. The second page changes just the authored near plane to 4.8 m. Both
use the same perspective camera (34° vertical FOV), scene, 336 × 224 image
grid, IOR 1.52, transmission on and no temporal history. The live ray pass
uses one centre ray; the live raster pass retains its usual multisampling
(the actual sample count is printed). This is **not** a matched antialias
benchmark. Both optical colour paths ultimately transfer linear RGB to sRGB,
with no additional exposure or tone mapping: the ray shader clamps and
encodes its own result, while Three uses its default no-tone-mapping, sRGB
output. Materials, background, shadows, BRDF and transmission are not the
same: Three samples a rendered image with an approximate path length; the
analytic ray shader traces interfaces and secondary rays. Identical transfer
does not make their lighting equations equivalent.

The script first tests **Three versus Leptos within each live method**, using
the unmodified production colour framebuffers. It then measures GPU rays
versus raster, with Rust CPU rays as a separate colour control. To tell which
pixels were already different *before shading*, a separate 1× WebGL pass
renders the same high-detail Three geometry, transforms, camera, front-face
policy and clipping, but writes IDs and camera-forward depths instead of
materials. The reference is Rust's analytic centre-ray ID and depth
(not a captured GPU depth buffer). ID/depth are diagnostic, not hidden
modifications of either live colour path.

Depth is compared only on matching nonzero IDs, with a 15 mm test threshold
for this fixture, not a generalized error bound. Pixels within one pixel
(Chebyshev distance) of an ID discontinuity in either input form the edge
band; all other pixels are counted as lens or other interior. Optional raw
masks are top-down, 336 × 224 × 4 bytes, no header or alpha premultiplication:
R=ID mismatch (0/255), G=matching-ID depth gap above 15 mm (0/255),
B=maximum absolute RGBA byte gap in live colour, fourth byte=region label
(192=edge, 224=lens interior, 255=other interior). Colour gaps are retained
in all regions and are not subtracted away when interpreting coverage.
Changing only diagnostic FOV by +4° must break the depth gate; a two-sided
diagnostic isolates the effect of back-face culling at the near plane.

With Chromium 158 and SwiftShader, the two hosts agreed byte-for-byte within
each method on both scenes. GPU rays versus raster disagreed at 75,203 of
75,264 pixels normally, despite no interior ID disagreement and maximum
matching-ID depth error of 4.28 mm on the lens interior. GPU versus Rust CPU
rays differed at 1 pixel (2 under clipping), by at most 1/255. Cutting
through the sphere revealed 12,600 lens-interior ID mismatches in the
front-face diagnostic. Allowing both sides recovered all lens-interior IDs
but left 7 same-ID lens depth errors above 15 mm and also changed some other
surface IDs. This is evidence of a visibility-policy difference, **not** a
reason to silently render the live raster pass double-sided. Neither method
is validated against measured optical data here. This probe records no timing
and makes no performance, browser portability, or hardware GPU claim.

### Closed sphere at the near plane

For the experiment's transmissive sphere only, the raster view now shows the
exit surface if the near plane cuts the glass volume. The signed distance uses
the camera's forward axis, not eye-to-centre distance. The bounding radius
along the plane normal is `r ||Aᵀn||`, with object-to-world linear transform
`A`. Other objects keep their authored side setting, even if they reuse the
same underlying SceneV2 material. Away from the cut, with transmission
disabled, or with the sphere entirely outside the near plane, the old raster
image remains unchanged in the regression fixtures.

The browser oracle forces the old front-only policy in separate page contexts.
It proves a visible change under clipping while the default, opaque and
entirely clipped cases remain byte-identical to their respective controls.
The independent test also solves `(az − 0.8)² + (z − 5)² = 1` at selected
pixel centres in a canonical camera, checks miss, visible entry and visible
exit, and compares camera-forward depth. The ID/depth pass still reports the
remaining near-cut depth differences; the analytic sphere and tessellated
surface can clip different faces where their entry points straddle the plane.

This is a visibility correction, not a glass-to-air shading model. Three flips
the normal on a double-sided back face, but the stock screen-space
transmission shader still uses `1 / ior`. True exit-side refraction and
total internal reflection would require a distinct optical model. The ray
and raster colour frames should not be expected to agree.

### Browser evidence boundaries

- `web/scripts/optics.cjs` checks the real UI, independently reads displayed
  frames, and exercises the offline page. The CPU reference uses the Rust
  tracer compiled to WASM.
- `web/scripts/optics-live-pair.cjs` checks live Three.js and Rust/Leptos GPU
  submissions, byte parity for their shared shader, and separately measures
  browser draw/readback costs.
- `web/scripts/optics-surface-oracle.cjs` checks raster-versus-ray behavior at
  selected surfaces, including an independently overridden control. These
  methods are not expected to agree at every pixel.

Those three probes share only the synthetic-origin route fixture under
`web/scripts/support/`. It serves known local assets and does not provide
images, metrics, or expectations to any probe.
