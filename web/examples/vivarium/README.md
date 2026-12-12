# Le banc lumineux

Une balise mobile alimente un champ de deux traceurs, A et B. Les 18 poissons
sont des corps dynamiques qui répondent au gradient de A, aux voisins et aux
bords du bassin. Le drone peut déplacer la source avec une prise élastique.

Depuis la racine du dépôt, avec Node 22 ou plus récent, Rust stable et Python 3.

```sh
rustup target add wasm32-unknown-unknown
cd web
npm ci --ignore-scripts
npm run vivarium
```

Ouvrez [le vivarium](http://127.0.0.1:8030/examples/vivarium/) dans un navigateur
avec WebGL 2. Le chargement utilise uniquement les fichiers du serveur local.

- Saisissez la balise turquoise avec **Espace** ou **Saisir la balise**.
  Le drone blanc démarre à portée. Déplacez-le avec les flèches, ZQSD,
  WASD ou les boutons tactiles. Une seconde pression lâche la balise.
- Comparez le mouvement du banc et la carte au fond du bassin. Elle projette
  les concentrations sur la hauteur d’eau avec une échelle de couleur
  saturante. Les deux nombres indiquent les quantités totales en unités
  arbitraires. Masquer la carte conserve la simulation.
- En pause, chaque pression sur un bouton de déplacement ou de saisie avance
  d’un pas de 1/60 s. **Réinitialiser** revient à l’instant zéro en pause.

Le document [scenario.json](./scenario.json) fixe les paramètres du monde,
du champ et du banc. Le bilan attendu après *t* secondes simulées est
*A + B = 8 + 28t* tant que la source reste dans la grille. Pour mesurer l’effet
de l’attraction, lancez `node --test test/coupled-world.test.mjs` depuis `web/`.

La scène utilise une gravité nulle, des sphères pour les contacts des poissons,
une traînée linéaire sur la balise libre et une règle de déplacement collective.
Le battement des nageoires, les rochers et les particules sont décoratifs.
Ce modèle illustre un comportement collectif sans prédire celui d’une espèce réelle.
