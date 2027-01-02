# Réutiliser un dessin et ses contraintes

Une bouture est un modèle fini réutilisable avec sa source. On peut combiner les dimensions avant de construire les pièces, ou assembler des objets déjà construits. Les deux opérations s’appuient sur le moteur This existant. Les limites du modèle commun restent en vigueur après composition.

## Deux chaises, un choix commun

Le producteur `chair::Design` partage le même modèle à dix axes entre `solve` et `bouture`. Les axes 0, 1 et 2 donnent la largeur, la profondeur et la hauteur d’assise en millimètres. Le code ci-dessous utilise un cahier des charges `brief` et un budget `budget` fournis par l’appelant.

```rust
use this_3d_places::chair::{Design, parts};

let mut pair = Design::pair(("a", brief), ("b", brief))?;
pair.require(&[("a", 0), ("b", 0)], |v| v[0] + v[1] == 900 && v[0] < v[1])?;
let solution = pair.solve(brief.seed, budget)?;
let left = Design::from_solution(&solution, "a")?;
let right = Design::from_solution(&solution, "b")?;
// La construction native peut ensuite employer parts(&left, brief) et parts(&right, brief).
```

La contrainte de 900 mm porte sur les assises. Les encombrements des pieds et des dossiers restent vérifiés par le producteur. Le test impose des assises différentes à la même hauteur et compare la chaise isolée avec la construction d’origine. Les neuf pièces, le nombre de triangles et les cartes par face sont contrôlés sur les deux variantes. Une liste de dimensions plausible issue d’un modèle de substitution est refusée.

## Café de la parcelle source

Le programme `cafe-resolved` garde les allocations de `cafe`. Chacune des quatre tables reçoit deux dessins complets avec une hauteur commune. Les vingt axes d’une paire tiennent dans la limite de vingt-quatre. Les quatre paires sont indépendantes une fois les volumes réservés. Une chaise manquante, une hauteur incompatible ou un passage bloqué interrompt la construction. Le programme `cafe-planned` résout aussi la disposition en amont.

Dans `furnishing.json`, chaque élément de `chair_pairs` garde ses deux identités et ses compteurs. La propriété `solver.metrics.$ref` de la chaise pointe vers le calcul commun. Les cotes, pièces, triangles et mesures UV restent propres à chaque projection. Le contrôle `cargo test --release --locked -p this-3d-places --example parcel_capture` compare les huit maillages avec le producteur isolé.

La capture conserve le plafonnier. Le dégradé couvert de l’atelier donne à la fois le ciel visible et les deux irradiances du transport diffus. Les rayons qui traversent la façade mesurée reçoivent cette lumière une seule fois. La réflectance des matériaux reste celle du catalogue. Il s’agit d’un éclairage relatif, sans décor extérieur ni mesure en lux. Les shaders photographiques et leurs deux tests proviennent de `45babd87` dans #476. Le relevé natif des tampons reprend le travail de `bd903865`.

La CI exécute 48 vues fixes avec rebonds et reflets. La vue finale conserve le masque de visibilité et les pixels sRGB. Les lectures de la vue et de l’œil aux indices 15, 31 et 47 relient ces pixels au fichier de scène. Le mode `photograph-hdr` traite les hautes lumières avant la sortie sRGB. Le test vérifie ce mode dans les mots envoyés au GPU et contrôle séparément les pixels donnant sur le ciel.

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

## Un même personnage dans plusieurs tenues

La feuille de `this_3d_people::wardrobe` garde la fiche et ses couleurs. Les trois ports sélectionnent les coupes dans les catalogues natifs. Le choix de la fiche sert de préférence. Une exigence obligatoire se pose avec `require`. Chaque chemin de la composition peut recevoir une contrainte distincte.

```rust
use std::sync::Arc;
use this_3d_generation::choice::bouture::Bouture;
use this_3d_people::wardrobe::{self, TOP, SHOES};

let original = wardrobe::leaf(Arc::new(design))?;
let mut pair = Bouture::compose(&[("jour", &original), ("soir", &original)])?;
pair.require(&[("jour", TOP), ("soir", TOP)], |v| v[0] != v[1])?;
pair.require(&[("jour", SHOES), ("soir", SHOES)], |v| v[0] == v[1])?;
let solution = pair.solve(seed, budget)?;
let evening = wardrobe::admit(&solution, "soir")?;
let clothes = wardrobe::textiles(&evening)?;
```

Le fragment suppose une fiche `design` avec corps, une graine `seed` et un budget fournis par l’appelant. Le test `composed_outfits_preserve_the_entire_sheet_and_measure_the_actual_fitted_cuts` donne un exemple complet. Chaque projection est vérifiée contre son modèle avant construction. L’admission contrôle la présence des pièces, leurs tissages et leurs cartes. Les chaussures n’ont pas d’état textile. L’export des vêtements réemploie le déplacement au sol du GLB sur une copie de la géométrie. Un rang UV discordant ou un état manquant interrompt la collecte. Les tenues ajustées restent qualifiées uniquement pour le rejeu statique. Dans le témoin de rotation du bras à 90 degrés, le nombre d’intersections passe de 292 à 314 après réajustement.

Le producteur `person::make_with_root_anchors_and_support` donne les guides et leur atlas en une seule réalisation. Le choix d’admission des racines est explicite. Une racine masquée par une coupe du corps conserve sa provenance. Son support physique reste à qualifier. Les rangs de la surface filtrée et ceux du GLB historique se lisent séparément.

## Une coiffure sur plusieurs têtes

`this_3d_people::hairdo` prend la coiffure d’une fiche et en fait une bouture à quatre ports : la façon de la porter (`STYLE`), la boucle en centièmes (`CURL`), la longueur sur le
dessus et sur les côtés en millimètres (`TOP`, `SIDES`). Elle emporte ce qu’aucune tête ne peut faire. Un cheveu qui ne boucle pas ne tient pas debout, et des dreadlocks demandent au moins
huit centimètres. Les pigments, le soleil, le blanc et la calvitie restent ceux de la personne qui la reçoit.

```rust
use this_3d_people::{hairdo::{self, CURL, SIDES, STYLE, TOP}, wardrobe};

let (a, b) = (hairdo::leaf(at_thirty)?, hairdo::leaf(at_eighty.clone())?);
let clothes = wardrobe::leaf(at_eighty)?;
let mut life = Bouture::compose(&[("young", &a), ("old", &b), ("clothes", &clothes)])?;
for port in [STYLE, CURL, TOP, SIDES] {
    life.require(&[("young", port), ("old", port)], |v| v[0] == v[1])?;
}
let solution = life.solve(seed, budget)?;
let young = hairdo::admit(&solution, "young", None)?;
let old = hairdo::admit(&solution, "old", Some("clothes"))?;
```

- Sans contrainte ajoutée, la personne garde sa coiffure exacte, au dernier chiffre.
- Six têtes tiennent dans un modèle (vingt-quatre axes). Le test `no_two_heads_of_a_crowd_are_alike_and_none_is_impossible` en rend six différentes et prouve qu’une coupe afro peu
  bouclée n’existe pas.
- `admit` refuse des vêtements composés pour quelqu’un d’autre, ou pour la même personne à un autre âge : la coupe dépend du corps.
- La règle est la même partout (`hairdo::can`) : au tirage, à la lecture d’une fiche, pour un enfant de deux personnes et à l’admission d’une fiche écrite en Rust.

## Contrôle de compatibilité des racines

Le consommateur externe de #502 construit les structures publiques par leurs champs historiques. La CI le compile dans quatre répertoires Cargo distincts et compare ses six fichiers, avec et sans guides longs, en Portrait, Lead et Scene.

- `56bf92d8` et `bb7fbc4f` contrôlent l’ancien export avant et après intégration des racines sur main.
- `fb43e940` et `862259a1` (la fusion de #508) contrôlent le même contrat avec les coins des yeux corrigés.

Les deux paires doivent conserver leurs verrous Cargo et leurs fichiers GLB octet pour octet. Entre les deux topologies, `experiments/people-root-legacy/compare-poles.py` relit les triangles des deux portraits. Il vérifie le retrait des 144 triangles d’aire nulle de ce témoin et l’identité de toutes les faces de surface positive des cinq primitives contrôlées, orientation et multiplicité incluses.

Le producteur actuel engendre d’autres personnes, avec des os et des muscles mesurés. Il n’est donc pas comparé à ces fichiers. Le même consommateur externe doit encore compiler sans changement et donner deux fois le même fichier.
