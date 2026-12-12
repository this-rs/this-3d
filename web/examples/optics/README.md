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
npm ci --prefix web --ignore-scripts
npm --prefix web run optics
```

Ouvrez [la comparaison locale](http://127.0.0.1:8031/examples/optics/).
Après une mise à jour, relancez la commande pour recompiler le WASM.

Pour transporter la démo, lancez `npm --prefix web run optics:offline` puis
ouvrez `web/build/Optique.html` dans un navigateur moderne avec WebGL 2.
Ce fichier embarque les scripts, les deux workers, Three.js, le WASM, les styles
et le JSON. Il fonctionne sans serveur et sans connexion. Si le navigateur
bloque les workers locaux, les deux instances WASM peuvent aussi calculer sur
le fil principal. Dans ce cas, les commandes attendent la fin du calcul.

## Trois modes

| Vue de gauche | Calcul | Comparaison avec la vue Rust |
| --- | --- | --- |
| Parité stricte | Capture des objets Three.js, calcul dans une instance Rust/WASM dédiée et présentation WebGL 2 | Objectif de zéro pixel différent. Chaque vue a son propre calcul et son propre historique. |
| Rayons GPU | Shader GLSL indépendant, intersections et réfraction aux deux interfaces | Une précision différente peut déplacer des silhouettes ou des reflets. L’écart réel reste visible. |
| Rastérisation | Matériau physique Three.js haute qualité et ombres filtrées | Le fond est échantillonné à partir d’une épaisseur estimée. Un indice élevé peut masquer des bandes entières. |

Dans les modes GPU et rastérisé, la scène de gauche peut suivre les commandes
pendant le calcul de la référence. Le compteur attend la même image des deux
côtés et ignore les requêtes obsolètes.

La droite trace le document JSON en Rust/WASM et affiche le résultat
par Canvas 2D. Le compteur relit les deux tampons d’image à leur résolution de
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
