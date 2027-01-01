# Réutiliser un dessin et ses contraintes

Une bouture est un modèle fini réutilisable avec sa source. On peut combiner les dimensions avant de construire les pièces, ou assembler des objets déjà construits. Les deux opérations s’appuient sur le moteur This existant. Les limites du modèle commun restent en vigueur après composition.

## Deux chaises, un choix commun

Le producteur `chair::Design` partage le même modèle à dix axes entre `solve` et `bouture`. Les axes 0, 1 et 2 donnent la largeur, la profondeur et la hauteur d’assise en millimètres. Le code ci-dessous utilise un cahier des charges `brief` et un budget `budget` fournis par l’appelant.

```rust
use this_3d_generation::choice::bouture::Bouture;
use this_3d_places::chair::{Design, parts};

let chair = Design::bouture(brief)?;
let mut pair = Bouture::compose(&[("a", &chair), ("b", &chair)])?;
pair.require(&[("a", 0), ("b", 0)], |v| v[0] + v[1] == 900 && v[0] < v[1])?;
pair.require(&[("a", 2), ("b", 2)], |v| v[0] == v[1])?;
let solution = pair.solve(brief.seed, budget)?;
let left = Design::from_solution(&solution, "a")?;
let right = Design::from_solution(&solution, "b")?;
// La construction native peut ensuite employer parts(&left, brief) et parts(&right, brief).
```

La contrainte de 900 mm porte sur les assises. Les encombrements des pieds et des dossiers restent vérifiés par le producteur. Le test impose des assises différentes à la même hauteur et compare la chaise isolée avec la construction d’origine. Les neuf pièces, le nombre de triangles et les cartes par face sont contrôlés sur les deux variantes. Une liste de dimensions plausible issue d’un modèle de substitution est refusée.

## Raccorder un producteur

1. Extraire sa construction de `ChoiceModel` dans une fonction commune au mode isolé et à `Bouture::leaf`. Conserver les préférences et la source typée. Le moteur attribue des variables indépendantes à chaque occurrence.
2. Nommer les enfants de chaque groupe. `compose` trie les noms et conserve les clauses locales, y compris les relations déjà posées dans un sous-groupe. `require` relie des axes locaux par chemin, par exemple `ouest.a`. Les chemins vont jusqu’à 64 octets. Un modèle accepte 24 axes au total, 32 valeurs par axe, 262 144 clauses et des relations de quatre axes au maximum.
3. Résoudre le groupe puis projeter le résultat par chemin. `project` vérifie le choix local d’origine. Comparer aussi le modèle reconstruit avec `verify_for` avant d’appeler le producteur. Les métriques décrivent une seule résolution globale. Ne pas les additionner par objet.
4. Rejouer les mesures métier sur les pièces effectivement produites. Un refus, une contradiction ou un budget épuisé ne permettent aucune sortie partielle.

## Assembler des objets existants

`places::bouture::choices` prend un `Arc<Compiled>` et des translations entières en millimètres. L’axe 0 choisit un indice de translation. `arrange` ajoute les contraintes de site, de réservations et de non-recouvrement puis contrôle les positions choisies. Les enveloppes englobent les sommets transformés et les réservations d’auteur. Elles sont conservatrices et peuvent écarter un emboîtement pourtant possible.

Une même source partage ses pièces en mémoire. Les propriétaires et les poses restent propres à chaque occurrence. Le numéro de pièce local qui détermine le veinage suit la source, même quand on insère un autre objet avant elle. Le GLB passe par l’exporteur commun. Le test compare les données des maillages et des matériaux avant et après composition, y compris indices, UV, normales, tangentes présentes, teintes, images, identifiants et transformations.

Le témoin juxtapose deux cafés issus de la même parcelle avec leurs portes ouvertes et une pile distincte de trois livres. Les décalages de −12, 0 et 24 m rendent les trois groupes indépendants. Les lampes et leurs volumes d’éclairage suivent chaque pièce. Les réservations des portes couvrent la coque. La pose instantanée ne qualifie ni le mouvement continu ni un passage humain.

Le placement accepte les objets statiques visibles à proximité. Les variantes conditionnelles, flammes, eaux, végétation et niveaux de sol nécessitent leur propre adaptateur. Une échelle incompatible avec les cartes métriques provoque un refus. Le profil de contrôle des cartes utilise 128 pixels et l’exporteur les revérifie à la résolution demandée.

## Reproduire

Depuis la racine du dépôt, choisir un nom de sortie libre. Le programme refuse d’écraser un fichier existant.

```sh
cargo test --locked -p this-3d-generation --features terrain,native-cook
cargo test --release --locked -p this-3d-places --test bouture -- --nocapture
cargo run --release --locked -p this-3d-places --example bouture_capture -- quai.glb
```
