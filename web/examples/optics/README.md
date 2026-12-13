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
| Rayons GPU | Three.js envoie les paramètres du shader WebGL 2 | Leptos utilise RustGpu, qui prépare les paramètres et pilote WebGL 2 en Rust avec le même shader |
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
each pair for exact RGBA agreement, the displayed right image, and nontrivial
movement between poses. Both measurement and verification keep the normal
page's live readbacks. No additional readback or pixel hashing is timed.

The application currently processes Leptos first on each frame and its Rust
driver may redraw only a scissored region while Three.js draws the full surface.
This is a fixed-order diagnostic of the real application, not an isolated
framework or GPU throughput benchmark. The runner explicitly uses SwiftShader
software WebGL with no asynchronous GPU-time measurement; it makes no hardware,
CPU-vs-GPU, raster-vs-ray or generalized performance claim. Raw samples are printed.
