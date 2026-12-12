# Une sphère, deux rendus

Le même [document SceneV2](./scene.json) alimente deux images de 336 × 224 pixels.
Les deux vues partagent la caméra, l’éclairage et la géométrie.
Le rendu Three.js utilise WebGL 2. Le tracé de rayons Rust tourne dans le
navigateur via WebAssembly et dépose ses pixels dans un canevas 2D indépendant.

## Lancer

Depuis la racine du dépôt, avec Node 22 ou plus récent, Rust stable et Python 3.

```sh
rustup target add wasm32-unknown-unknown
cd web
npm ci --ignore-scripts
npm run optics
```

Ouvrez [la comparaison locale](http://127.0.0.1:8031/examples/optics/).
La commande compile le moteur Rust puis sert les fichiers locaux. Pour
compiler le module seul, lancez `bash wasm/build.sh --optics` depuis la racine.

## Expériences

1. **Réfraction.** Ramenez l’indice à 1 puis rétablissez 1,52. Cherchez
   les bandes rouges à travers la sphère. À indice égal à celui du milieu
   extérieur, la lumière passe sans déviation. La teinte dépend également
   de l’absorption. Coupez la transmission pour rendre la sphère opaque.
2. **Profondeur.** Choisissez « Profondeur » dans la vue Rust. Le dégradé
   représente la profondeur de la première surface sur l’axe de la caméra,
   du clair à 3 m au sombre à 9 m. Même transparente, la sphère est la
   première surface rencontrée.
3. **Mouvement.** Choisissez « Mouvement », puis modifiez la position
   horizontale. Les pixels turquoise retrouvent leur position précédente
   à gauche, les pixels orange à droite. La couleur sature au-delà de
   trois pixels de déplacement. Les vecteurs suivent la surface de la
   sphère et ignorent le mouvement apparent des bandes réfractées.
4. **Écart temporel.** Sélectionnez cette vue, coupez la transmission,
   réglez l’historique à 95 % puis déplacez la sphère. Les pixels orange
   indiquent où le mélange change l’image affichée. Les différences sont
   faibles sur cette scène. Comparez avec « Image finale », puis réactivez
   la transmission et déplacez à nouveau la sphère.

## Lire l’écart temporel

Le calcul compare deux versions de la **même** image, avant et après
filtrage temporel. Pour chaque pixel, la démo convertit la couleur brute
en sRGB 8 bits et retient le plus grand écart absolu des trois canaux avec
le rendu filtré. L’intensité orange amplifie cet écart 96 fois et sature à
partir de trois niveaux. Le fond gris sert de repère. Le compteur indique
le nombre de pixels dont au moins un canal change après quantification.

Le curseur limite le poids de l’image précédente. Le moteur vérifie l’identité
et la profondeur de la surface reprojetée. Il exclut le verre et le métal
du mélange, car les objets réfractés ou réfléchis peuvent se déplacer
différemment de la première surface touchée. Avec la sphère transparente,
il est donc normal que le compteur reste à zéro.

Tout réglage autre que la position réinitialise l’historique. Changer de
vue affiche les données déjà calculées et conserve la dernière paire
d’images. Ce traitement fonctionne sans IA.

## Comparer les moteurs

Three.js échantillonne l’image disponible à l’écran avec une épaisseur
de 2,06 m. Le moteur Rust suit les intersections avec la surface courbe et
calcule le trajet dans le verre. La comparaison vise à rendre ces différences
visibles. Les deux méthodes ne garantissent pas des couleurs identiques.
