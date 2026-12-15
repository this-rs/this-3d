# Recettes de modelage : maison, table, épée

Des piles complètes pour `mesh_edit` (studio) ou `model_edit` (atelier), chacune vérifiée par
test : elles passent telles quelles. Les matériaux (`pierre`, `bois`, `acier`, `danger`) sont
ceux du jeu de départ : remplace-les par ceux de ton jeu. Change les dimensions, garde l'ordre.
Une pièce par matière : un nœud ne porte qu'un matériau.

## Une maison : murs épais percés, toit à deux pans, cheminée

Les murs : une boîte sans dessus ni dessous, épaissie, puis percée. Chaque outil DÉPASSE de la
paroi (1 m de profondeur pour un mur de 0,25) et la porte descend sous le sol.

```json
{"id": "maison-murs", "node": {"material": "pierre"}, "ops": [
  {"op": "box", "size": [6, 2.6, 4], "at": [0, 1.3, 0]},
  {"op": "delete", "select": {"any": [{"normal": {"direction": [0, 1, 0]}}, {"normal": {"direction": [0, -1, 0]}}]}},
  {"op": "solidify", "thickness": 0.25},
  {"op": "boolean", "mode": "difference", "tool": [{"op": "box", "size": [1, 2.4, 1], "at": [0, 0.9, 2]}]},
  {"op": "boolean", "mode": "difference", "tool": [
    {"op": "box", "size": [1, 1, 1], "at": [-1.9, 1.5, 2]},
    {"op": "box", "size": [1, 1, 1], "at": [1.9, 1.5, 2]},
    {"op": "box", "size": [1, 1, 1.2], "at": [3, 1.5, 0]}]}
]}
```

Le toit : un pignon triangulaire épaissi le long du faîte, qui déborde des murs.

```json
{"id": "maison-toit", "node": {"material": "danger"}, "ops": [
  {"op": "prism", "points": [[-3.5, 0], [3.5, 0], [0, 1.9]], "depth": 4.8, "at": [0, 2.6, 0]}
]}
```

La cheminée : une boîte dont le dessus est incrusté puis enfoncé (un conduit).

```json
{"id": "maison-cheminee", "node": {"material": "pierre"}, "ops": [
  {"op": "box", "size": [0.7, 1.7, 0.7], "at": [1.7, 3.5, -0.9]},
  {"op": "inset", "select": {"normal": {"direction": [0, 1, 0]}}, "thickness": 0.12},
  {"op": "extrude", "select": "last", "distance": -0.6}
]}
```

## Une table : un pied effilé, reflété deux fois ; un plateau aux arêtes adoucies

Le pied est modelé une fois, puis `mirror` le reproduit de l'autre côté de x, puis de z.
`island` + `sharp` ne retient que les arêtes vives du plateau.

```json
{"id": "table", "node": {"material": "bois"}, "ops": [
  {"op": "box", "size": [0.08, 0.72, 0.08], "at": [0.7, 0.36, 0.36]},
  {"op": "taper", "axis": "y", "start": 0.6, "end": 1},
  {"op": "mirror", "axis": "x"},
  {"op": "mirror", "axis": "z"},
  {"op": "box", "size": [1.6, 0.08, 0.9], "at": [0, 0.76, 0]},
  {"op": "bevel", "select": {"island": [0, 0.76, 0], "sharp": 30}, "width": 0.015, "segments": 2}
]}
```

## Une épée : une lame balayée qui s'effile, une garde biseautée, une poignée, un pommeau

La lame est un profil en losange balayé de bas en haut ; `scale` le réduit à un point au bout
(0 : la pointe). Le profil d'un chemin vertical a son x le long de x et son y le long de z.

```json
{"id": "epee-lame", "node": {"material": "acier"}, "ops": [
  {"op": "sweep", "profile": [[-0.04, 0], [0, 0.009], [0.04, 0], [0, -0.009]],
   "path": [[0, 0.2, 0], [0, 0.85, 0], [0, 1.05, 0], [0, 1.16, 0]], "scale": [1, 0.85, 0.55, 0]}
]}
```

```json
{"id": "epee-garde", "node": {"material": "bois"}, "ops": [
  {"op": "box", "size": [0.3, 0.04, 0.07], "at": [0, 0.19, 0]},
  {"op": "bevel", "select": "all", "width": 0.01},
  {"op": "cylinder", "radius": 0.018, "height": 0.17, "segments": 10, "at": [0, 0.095, 0]},
  {"op": "sphere", "radius": 0.032, "segments": 12, "rings": 6, "at": [0, 0, 0]}
]}
```

## Ce qu'elles montrent

- Un volume d'abord (une forme), les détails ensuite (extrusions, incrustations, booléens).
- `select: "last"` enchaîne : la face qu'on vient de produire est celle qu'on travaille.
- Un booléen par famille de trous, l'outil qui dépasse toujours ; plusieurs boîtes disjointes
  dans un même `tool` percent d'un coup.
- La symétrie se modèle une fois (`mirror`), la répétition aussi (`array`).
- `dry_run: true` joue la pile sans écrire : le bilan dit ce que chaque opération a retenu.
