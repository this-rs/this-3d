# Reprise Nadir, écarts de branches et témoins historiques

Contrôle du 1er janvier sur `main` à `56bf92d885cdf1403578147af89f531887d28e35`.
Le cumul historique [#476](https://github.com/this-rs/this-3d/pull/476)
à `45babd877bfb75e78e9b24eb3e2cb50882bf20fd` sert de référence pour la comparaison.
Les vérifications locales ci-dessous portent chacune sur leur lot. La qualification de la branche assemblée reste distincte.

## Cinq têtes divergentes

| PR et tête | Écart vérifié et décision |
| --- | --- |
| [#450](https://github.com/this-rs/this-3d/pull/450) `6017de60` | Le commit bois `b0b1f97a` est ancêtre de #476. Conserver une seule implémentation dans Places, celle des matières métriques avec tests de veinage, de bois de bout et de lecture du GLB par les clusters. L’ancien générateur GLB n’est pas repris. |
| [#452](https://github.com/this-rs/this-3d/pull/452) `fce33dc5` | L’API hôte `05271000` est ancêtre de #476. Extraire une seule fois les contrôles de capsule, de déplacement et de pas de temps et le test public `actor_host_api.rs`. Le moteur partagé calcule la pose suivante. Seul l’hôte avance le monde. |
| [#453](https://github.com/this-rs/this-3d/pull/453) `b6213192` | Le solveur d’impulsion renommé dans #476 est le même objet Git `4ca490d184d14337942cf595039e19b24dd899b2`. Conserver celui de #453 sous `cfg(test)`, avec les témoins de trajectoire abandonnée, occlusion, montée, glissement, énergie et relecture bit à bit. Aucun appel de production au solveur. Les API expérimentales d’impulsion de #476 restent à qualifier. |
| [#454](https://github.com/this-rs/this-3d/pull/454) `6a051505` | Les adaptateurs JavaScript d’origine sont identiques dans #476. Le contrôle indépendant des reçus et des GLB des deux cafés y manque. Le test `parcel_consumer` emploie directement `Compiled::glb` du Places repris. Le générateur de fixture et le témoin partagent la conversion du plan. Aucun ancien exporteur, aucune activation de la physique, des seuils ni de l’accès aux étages. |
| [#464](https://github.com/this-rs/this-3d/pull/464) `19e97e3e` | Les commits `e504dd04` et `19e97e3e` manquaient à main et #476. Le catalogue web expose le profil facultatif `MEASURED_STATIC_PROFILE`, limité à 512 matériaux et à deux déclarations d’extensions inutilisées connues. Les contenus d’extensions, les références externes, les animations et les squelettes restent refusés. Les tests de ce profil utilisent des données synthétiques. Le témoin #454 avec lampes n’autorise pas son admission sous ce profil. |

Pour retrouver les écarts à partir des têtes téléchargées dans `refs/pr/`, utiliser
`git rev-list --no-merges pr/450 pr/452 pr/453 pr/454 pr/464 --not 56bf92d8 pr/476`.
Il reste quatre commits hors fusions. Pour #450 et #452, `git merge-base --all` avec #476
renvoie deux bases, `89e760be` et le commit métier de chacune. Une seule base choisie
arbitrairement peut donc faire croire que le patch manque. Vérifier également les résolutions avec
`git show --remerge-diff` et les contenus par fichier, notamment pour le solveur renommé.

## Rejouer les contrôles ciblés

```sh
cargo test --locked -p this-3d-native-world
cargo clippy --locked -p this-3d-native-world --all-targets -- -D warnings
cargo fmt -p this-3d-native-world -- --check
node scripts/check-surface.mjs
(cd web && npm ci --ignore-scripts --no-audit --no-fund)
THIS_3D_NATIVE_RUNNER="$PWD/target/debug/this-3d-native-world" node --test web/test/native-conformance.test.mjs web/test/native-families.test.mjs web/test/native-first-difference.test.mjs
node --test web/test/assets.test.mjs web/test/asset-card.test.mjs web/test/asset-animation.test.mjs web/test/asset-lod.test.mjs web/test/level-pack-rig.test.mjs web/test/glb-expand.test.mjs
cargo test --locked -p this-3d-places --test parcel_consumer
```

Le contrôle croisé de #454 nécessite le producteur de façade exact, indépendant de la copie soumise au test.
Le script de fixture conserve sa provenance originale `3787fb05`. Le témoin #454 demandait la révision `d3f46e08`,
qui reproduit le même fichier JSON octet pour octet. Depuis la racine du dépôt, avec un chemin de travail libre, exécuter les commandes suivantes.

```sh
git worktree add --detach ../source-454 d3f46e0851f963258b3b8d99d7bd91c1943f531a
(cd ../source-454/web && npm ci --ignore-scripts --no-audit --no-fund)
source_web="$(cd ../source-454/web && pwd)"
node crates/places/tests/fixtures/waterfront-parcels.mjs "$source_web" | cmp - crates/places/tests/fixtures/waterfront-parcels.json
THIS_3D_WATERFRONT_WEB="$source_web" cargo test --locked -p this-3d-places --test parcel_consumer -- --nocapture
```

Le contrôle natif lit les GLB des deux cafés avec le lecteur de clusters.
Avec la variable renseignée, le consommateur JavaScript compare aussi les 61 lots et les six plans,
quatre origines de projection par café, les bornes des solides, les matériaux et les mutations du reçu.
Sans cette variable, la comparaison indépendante à la source n’est pas exécutée.
Sur l’extraction Places issue de #476, le témoin croisé avec `d3f46e08` a lu trois GLB.
Il a retrouvé 103 puis 108 solides, 173 puis 176 primitives PBR et trois entrées au total.
L’écart maximal de projection était de 0,39242 mm pour une limite de 1 mm.

## Quatre verrous conservés comme références

| PR et tête | Vérification |
| --- | --- |
| [#424](https://github.com/this-rs/this-3d/pull/424) `d3d5d1fd` | 5 workflows sur 6. Le [témoin matériel](https://github.com/this-rs/this-3d/actions/runs/52147562513/job/161256532086) signale une primitive différente à profondeur égale sur un pixel, phase 3 du décalage d’ombre. Les neuf contrôles CPU de `visibility-order.test.mjs` passent sur la tête. Le verrou GPU reste ouvert. |
| [#427](https://github.com/this-rs/this-3d/pull/427) `62603d07` | Aucun workflow `pull_request` trouvé sur ce SHA. Les 27 tests Node de `canonical-frame`, `visibility-admission` et `virtual-geometry` passent sur cette tête. La sélection des primitives à profondeur égale doit encore être validée sur matériel, y compris avec la maçonnerie. |
| [#433](https://github.com/this-rs/this-3d/pull/433) `380334ed` | 5 workflows sur 6. Le [profil jetable](https://github.com/this-rs/this-3d/actions/runs/52203221995/job/161429621024) échoue faute de `timestamp-query`. Exclu de toute intégration. |
| [#437](https://github.com/this-rs/this-3d/pull/437) `430e61d4` | Aucun workflow `pull_request` trouvé sur cette tête de 615 fichiers. Neuf fichiers de tests Node passent isolément sur cette tête pour le placement, les quais, l’avatar, les contacts, la traversée et la nage. Une fois les ancêtres de main et de #476 retirés, il reste le commit de jonction. Son `--remerge-diff` touche la jonction peau et cou dans `limbs.rs`, `skin.rs` et le registre des défauts contrôlés. Requalifier ces choix sur le modèle People commun avant toute reprise. |

Avec Git 2.56.1, `git merge-tree --write-tree` sur #427 ou #437 pris individuellement contre `56bf92d8`
n’a pas reproduit de conflit textuel. Le test croisé `git merge-tree --write-tree --name-only --no-messages pr/427 pr/437`
en signale six, sur le journal des changements, `crates/clusters/src/gpu.rs`, le registre des défauts,
le producteur de points de contrôle, le programme de géométrie virtuelle et ses types.
Ce calcul ne modifie aucune branche et ne garantit ni compatibilité fonctionnelle ni qualification du cumul.
