# Recettes de modelage : vase, arbre, tête

Des piles complètes pour `mesh_edit` (studio) ou `model_edit` (atelier), chacune vérifiée par
test. Les formes rondes viennent de la SUBDIVISION LISSANTE : on modèle une cage grossière en
quads, puis `subdivide` l'arrondit. Les matériaux (`orbe`, `bois`, `but`) sont ceux du jeu de
départ : remplace-les par ceux de ton jeu.

## Un vase par révolution

Le profil `[rayon, y]` monte par l'extérieur et redescend par l'intérieur (la paroi a une
épaisseur) ; il part de l'axe et y revient : le volume est fermé. `crease` garde le dessous
plat et son arête nette ; deux niveaux de `subdivide` fondent les cassures du profil.

```json
{"id": "vase", "node": {"material": "orbe"}, "ops": [
  {"op": "lathe", "segments": 12, "profile": [
    [0, 0], [0.09, 0], [0.14, 0.1], [0.15, 0.2], [0.1, 0.32], [0.065, 0.4], [0.09, 0.46],
    [0.07, 0.46], [0.05, 0.4], [0.085, 0.32], [0.135, 0.2], [0.12, 0.1], [0.08, 0.02], [0, 0.02]]},
  {"op": "crease", "select": {"plane": {"point": [0, 0, 0], "normal": [0, 1, 0], "side": "on"}}},
  {"op": "subdivide", "levels": 2}
], "shading": "smooth"}
```

## Un arbre : un tronc et des branches balayés, un houppier bosselé

Chaque `sweep` suit un chemin et s'effile (`taper`). Les branches partent de l'intérieur du
tronc : rien ne flotte.

```json
{"id": "arbre-tronc", "node": {"material": "bois"}, "ops": [
  {"op": "sweep", "radius": 0.24, "sides": 8, "path": [[0, 0, 0], [0.06, 0.9, 0], [-0.05, 1.8, 0.06], [0, 2.7, 0]], "taper": 0.45},
  {"op": "sweep", "radius": 0.09, "sides": 6, "path": [[0, 1.5, 0], [0.5, 2.0, 0.1], [0.95, 2.7, 0.2]], "taper": 0.4},
  {"op": "sweep", "radius": 0.08, "sides": 6, "path": [[0, 1.9, 0], [-0.45, 2.4, -0.25], [-0.8, 3.0, -0.4]], "taper": 0.4},
  {"op": "noise", "amplitude": 0.03, "scale": 0.4, "seed": 5}
]}
```

Le houppier : trois boules subdivisées puis déformées par un bruit (une graine = un arbre).

```json
{"id": "arbre-houppier", "node": {"material": "but"}, "ops": [
  {"op": "box", "size": 1.9, "at": [0, 3.2, 0]},
  {"op": "box", "size": 1.3, "at": [0.95, 2.9, 0.25]},
  {"op": "box", "size": 1.2, "at": [-0.8, 3.1, -0.4]},
  {"op": "subdivide", "levels": 2},
  {"op": "noise", "amplitude": 0.16, "scale": 0.7, "octaves": 2, "seed": 11}
], "shading": "flat"}
```

## Une tête stylisée à partir d'un cube subdivisé

Le modelage « en boîte » : une boîte découpée 5 × 4 × 3 que `spherify` arrondit en œuf (elle
reste en quads), dont on tire les traits face par face, PUIS deux niveaux de subdivision qui
fondent le tout. `face: [x, y, z]` désigne la face la plus proche d'un point.

```json
{"id": "tete", "node": {"material": "bois"}, "ops": [
  {"op": "box", "size": [0.9, 1.1, 0.95], "segments": [5, 4, 3], "at": [0, 1.6, 0]},
  {"op": "spherify", "factor": 0.8},
  {"op": "taper", "axis": "y", "start": 0.8, "end": 1},
  {"op": "inset", "select": {"face": [0, 1.19, 0.4]}, "thickness": 0.035},
  {"op": "extrude", "select": "last", "distance": -0.04},
  {"op": "extrude", "select": {"face": [0, 1.47, 0.5]}, "distance": 0.11, "scale": 0.6},
  {"op": "transform", "select": "last", "translate": [0, -0.04, 0]},
  {"op": "inset", "select": {"any": [{"face": [0.19, 1.74, 0.6]}, {"face": [-0.19, 1.74, 0.6]}]}, "thickness": 0.035, "individual": true},
  {"op": "extrude", "select": "last", "distance": -0.05},
  {"op": "extrude", "select": {"any": [{"face": [0.6, 1.6, 0]}, {"face": [-0.6, 1.6, 0]}]}, "distance": 0.06, "scale": 0.7, "individual": true},
  {"op": "extrude", "select": {"face": [0, 0.9, 0]}, "distance": 0.25, "scale": 0.9},
  {"op": "subdivide", "levels": 2}
], "shading": "smooth"}
```

## Ce qu'elles montrent

- Peu de faces au départ : chaque niveau de `subdivide` les multiplie par quatre. Deux niveaux
  suffisent presque toujours ; tire les traits AVANT de subdiviser.
- `spherify` donne la boule en quads d'où partent têtes, corps et fruits.
- Une extrusion avec `scale` < 1 fait un nez, une oreille, un cou ; une incrustation puis une
  extrusion négative fait une orbite, une bouche.
- `crease` garde ce qui doit rester net sous la subdivision (un socle, une arête de lame).
- `noise` avec une graine casse la régularité d'une forme ronde sans jamais l'ouvrir.
- `shading` : `smooth` pour l'organique, `flat` pour le bas-poly assumé, `auto` (défaut) pour
  un objet qui a des arêtes et des rondeurs.
