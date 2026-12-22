# Qualification des 7 issues ouvertes de this-3d

**Instantané du 22 décembre 2026 à `b62a5a78`.** Il remplace celui pris le même jour à `b53d5cfe` : quatorze lots ont été clos depuis l’instantané à 21 lignes (#166, #168, #169, #170, #171, #172, #173, #174, #175, #176, #177, #179, #180, #185) et quittent la liste ; leurs suites décalées sont de nouvelles issues, listées plus bas. Les lignes des sept issues restantes n’ont pas été réauditées, sauf #6, #14, #15, #165 et #190. Il sépare les acquis répertoriés des critères restant à vérifier ; il ne signifie ni que les 7 issues sont terminées, ni que les workflows historiques ont été réexécutés. #6, #14 et #15 restent des feuilles de route. #167 et les quatorze lots clos sont des prérequis, pas des issues ouvertes. #274, RFC ouverte le 17 décembre, n’a aucun témoin fusionné et n’est pas qualifiée ici.

Source machine : [engine-backlog-qualification.json](engine-backlog-qualification.json). La vérification contrôle la structure et les omissions dans cet instantané. Elle ne déduit pas la dernière liste GitHub, n’exécute pas les témoins et ne clôture rien.

```sh
node scripts/check-engine-backlog-qualification.mjs
node --test scripts/check-engine-backlog-qualification.test.mjs
```

**Ordre de traitement.** Aucune des sept lignes n’est prête à clôturer. Ce qui manque reste transversal : rien de ce qui a été livré côté web n’est porté dans le runner Rust natif, et aucune mesure n’existe sur matériel nommé. Les preuves en vrai navigateur couvrent maintenant les primitives, les ancrages UI, le rendu éclairé, le chargement d’un pack et la surface d’un film, dans Chrome et sur rasteriseur logiciel seulement. Vient ensuite la ligne par capacité (#165) ; #178 et #209 attendent du matériel nommé ; #190 n’attend plus qu’un essai avec un modèle vivant, que ce dépôt ne peut pas exécuter seul. Aucun écart qualité n’est déclaré clos sans le témoin positif, son négatif et l’arbre exact.

## Clôturées depuis l’instantané précédent

Chaque clôture porte, sur l’issue, la preuve case par case rejouée sur `main` ; les défauts contrôlés sont dans `scripts/controlled-defects.json` et rejoués par la CI.

| Lot | PR de clôture | Défauts contrôlés | Suites décalées |
|---|---|---|---|
| [#168](https://github.com/this-rs/this-3d/issues/168) Formes paramétriques | #289, #302, #303 | 14 | [#304](https://github.com/this-rs/this-3d/issues/304) |
| [#169](https://github.com/this-rs/this-3d/issues/169) Entités et transactions | #281, #291, #292, #305 | 12 | [#306](https://github.com/this-rs/this-3d/issues/306) |
| [#176](https://github.com/this-rs/this-3d/issues/176) Navigation et contrôleurs | #282, #307 | 9 | [#308](https://github.com/this-rs/this-3d/issues/308) |
| [#174](https://github.com/this-rs/this-3d/issues/174) Réplication et réseau | #286, #309 | 16 | [#313](https://github.com/this-rs/this-3d/issues/313) |
| [#180](https://github.com/this-rs/this-3d/issues/180) Entrées, audio spatial et effets | #288, #311, #312, #316 | 16 | [#315](https://github.com/this-rs/this-3d/issues/315) |
| [#172](https://github.com/this-rs/this-3d/issues/172) Rendu Three et Leptos | #297, #317 | 5 | [#318](https://github.com/this-rs/this-3d/issues/318) |
| [#170](https://github.com/this-rs/this-3d/issues/170) Ressources versionnées et cuisson | #294, #299, #320 | 8 | [#319](https://github.com/this-rs/this-3d/issues/319) |
| [#175](https://github.com/this-rs/this-3d/issues/175) Mécanique rigide et moteurs | #285, #322 | 6 | [#321](https://github.com/this-rs/this-3d/issues/321) |
| [#171](https://github.com/this-rs/this-3d/issues/171) Animation composée et IK | #283, #324 | 22 | [#323](https://github.com/this-rs/this-3d/issues/323) |
| [#179](https://github.com/this-rs/this-3d/issues/179) Authoring, modules et inspection | #290, #326 | 25 | [#325](https://github.com/this-rs/this-3d/issues/325) |
| [#166](https://github.com/this-rs/this-3d/issues/166) Colliders et requêtes | #280, #284, #329 | 13 | [#328](https://github.com/this-rs/this-3d/issues/328) |
| [#173](https://github.com/this-rs/this-3d/issues/173) Streaming et résidence | #291, #331 | 15 | [#330](https://github.com/this-rs/this-3d/issues/330) |
| [#177](https://github.com/this-rs/this-3d/issues/177) Couplage de solveurs | #298, #300, #333 | 57 | [#332](https://github.com/this-rs/this-3d/issues/332) |
| [#185](https://github.com/this-rs/this-3d/issues/185) Fluides : surface libre, brèches, imbibition, optique | #298, #334, #335 et la PR de cet instantané | 76 | [#336](https://github.com/this-rs/this-3d/issues/336) |

Les suites #304, #306, #308, #313, #315, #318, #319, #321, #323, #325, #328, #330, #332 et #336 sont ouvertes et ne sont pas qualifiées ici : elles n’ont encore aucun témoin fusionné.

**Défauts du moteur trouvés en chemin.** `mountSceneV2` laissait fuir un programme de shaders par montage, accumulait les objets que Three laisse sur le contexte, et dessinait une scène avec l’état WebGL de la précédente ; corrigés dans #317 avec leurs témoins en vrai navigateur. **Deux corrections antérieures.** Des mondes créés ou restaurés en même temps adressaient le même monde physique ; corrigé dans #310 avec son témoin. Les tailles de checkpoint publiées pour #169 et #174 étaient environ dix fois trop grandes (elles mesuraient `JSON.stringify` sur un tableau d’octets) ; un checkpoint pèse environ 4 ko par corps. Un acteur posé monte de 15 mm au-dessus de sa hauteur de départ et saute de 8 mm en un tick à une couture entre deux blocs ; mesuré alors, corrigé depuis avec les ticks perdus de #340 (#327, [page](actor-locomotion.md)). Demander une vue plus fine d’une cellule pouvait retarder de douze ticks la collision d’une cellule voisine, ou en faire partir une autre ; corrigé dans la résidence avec son témoin.

## Géométrie, ressources et rendu

### [#6](https://github.com/this-rs/this-3d/issues/6) · Catalogue et chargement d’assets

GLB locaux, clips, proxies et LOD qualifiés sur des témoins ciblés ; pack à textures partagées, révision d’asset remplacée à chaud et niveau publié chargé depuis un paquet installé, sans aucune mesure sur appareil ; import hors ligne des unités et de l’axe vertical, et pack chargé dans un vrai navigateur ; graphe d’animation sur ticks (états, transitions, mélanges à un et deux axes, retarget entre rigs compatibles) dont l’état est une valeur JSON restaurée avec le monde.

- **Vérification :** Confronter un même lot à 1×/2×/4× dans un consommateur installé sur appareils nommés : mémoire, temps et reprise.
- **Contre-épreuve :** Provoquer la saturation ou la perte de contexte ; les ressources actives restent valides.
- **Témoins de départ :** [#13](https://github.com/this-rs/this-3d/pull/13), [#19](https://github.com/this-rs/this-3d/pull/19), [#22](https://github.com/this-rs/this-3d/pull/22), [#53](https://github.com/this-rs/this-3d/pull/53), [#61](https://github.com/this-rs/this-3d/pull/61), [#299](https://github.com/this-rs/this-3d/pull/299).

### [#178](https://github.com/this-rs/this-3d/issues/178) · Charge, appareils et résilience

Des mesures CPU/GPU ciblées, tests de ressources et harnais headless 1×/2×/4× avec portail de budget ; aucun profil matériel n’est qualifié.

- **Vérification :** Fixer des seuils sur matériel nommé, puis exécuter la matrice headless, desktop et Web, à froid et à chaud, avec p50/p95/p99 et compteurs de résidence.
- **Contre-épreuve :** Retrait de disposal ou ajout de délai : le banc détecte fuite ou régression au seuil annoncé.
- **Témoins de départ :** [#104](https://github.com/this-rs/this-3d/pull/104), [#144](https://github.com/this-rs/this-3d/pull/144), [#217](https://github.com/this-rs/this-3d/pull/217), [#236](https://github.com/this-rs/this-3d/pull/236), [#287](https://github.com/this-rs/this-3d/pull/287).

### [#209](https://github.com/this-rs/this-3d/issues/209) · Maillages détaillés et références

Édition Rust/WASM et cuisson multi-GLB jusqu’à 204 800 triangles dans un témoin ; attributs exportés ; assets GLB statiques préparés par l’hôte admis dans l’optique CPU ; révision d’un asset statique remplacée entre deux ticks côté Three, avec annulation, sans effet sur le monde.

- **Vérification :** Montrer la même révision au même tick sur le traceur Rust ; mesurer mémoire résidente et temps de frame du remplacement sur matériel nommé.
- **Contre-épreuve :** Ne jamais changer le collider, la pose ni les reçus lors du remplacement purement visuel ; détecter une arête dure perdue.
- **Témoins de départ :** [#210](https://github.com/this-rs/this-3d/pull/210), [#211](https://github.com/this-rs/this-3d/pull/211), [#212](https://github.com/this-rs/this-3d/pull/212), [#226](https://github.com/this-rs/this-3d/pull/226), [#230](https://github.com/this-rs/this-3d/pull/230), [#240](https://github.com/this-rs/this-3d/pull/240), [#243](https://github.com/this-rs/this-3d/pull/243), [#272](https://github.com/this-rs/this-3d/pull/272), [#296](https://github.com/this-rs/this-3d/pull/296).

## Physique et fluides

### [#14](https://github.com/this-rs/this-3d/issues/14) · Physique et fluides

Écoulements, traînée, flotteur et jonctions ont des oracles séparés ; film mince d’épaisseur variable sur plan incliné vérifié en volume, signe et convergence ; ce ne sont pas un solveur de surface libre 3D intégré ; mécanique rigide mesurée contre des formes closes au tick du monde, restes nommés ; requêtes de collision par familles de cibles (corps, acteurs, sol), support sur couture et convexe tourné mesurés, requêtes de volume comparées entre runner natif et monde Web ; treillis masses-ressorts à liens cassables (corde, nappe) et port de couplage versionné à deux côtés, vérifiés contre des formes closes : convergence, volume, quantité de mouvement, travail réciproque, seuil et topologie de rupture, reprise ; bac incliné avec ouverture et coupon poreux à travers le port, chaque goutte comptée ; limites de la surface libre (ressaut, front sec, amortissement) mesurées contre des formes closes.

- **Vérification :** Mettre un corps du monde derrière le port de couplage (film mince, bassin ou treillis attaché à un corps), avec bilan de volume et de quantité de mouvement sur le même pas.
- **Contre-épreuve :** Couper le couplage et inverser son signe ; un échec tardif d’un participant ne publie rien.
- **Témoins de départ :** [#51](https://github.com/this-rs/this-3d/pull/51), [#96](https://github.com/this-rs/this-3d/pull/96), [#105](https://github.com/this-rs/this-3d/pull/105), [#148](https://github.com/this-rs/this-3d/pull/148), [#204](https://github.com/this-rs/this-3d/pull/204), [#221](https://github.com/this-rs/this-3d/pull/221), [#275](https://github.com/this-rs/this-3d/pull/275), [#276](https://github.com/this-rs/this-3d/pull/276), [#277](https://github.com/this-rs/this-3d/pull/277), [#278](https://github.com/this-rs/this-3d/pull/278), [#298](https://github.com/this-rs/this-3d/pull/298), [#300](https://github.com/this-rs/this-3d/pull/300), [#322](https://github.com/this-rs/this-3d/pull/322), [#333](https://github.com/this-rs/this-3d/pull/333), [#334](https://github.com/this-rs/this-3d/pull/334), [#335](https://github.com/this-rs/this-3d/pull/335).

## Runtime, monde et réseau

### [#15](https://github.com/this-rs/this-3d/issues/15) · Moteur et consommateurs

Conformance Rust natif, Node et Chromium pour une scène rigide bornée ; un niveau publié (assemblage, ressources, commandes, corps) joué, restauré et rejoué depuis un paquet installé sous Node ; réseau et cycle de vie ont des témoins distincts ; des mondes créés ou restaurés en même temps ne s’aliasent plus (défaut corrigé avec son témoin) ; éditeur de monde par commandes (validation, aperçu, commit) hors moteur, inspecteur en lecture seule et premier tick divergent, exercés depuis un paquet installé avec un module autorisé ; cellules publiées entières (vue et collision ensemble, à la frontière du tick), vérifiées pixel contre rayon dans un vrai navigateur.

- **Vérification :** Faire tourner ce même niveau publié dans un témoin natif et dans un navigateur, puis comparer reçus et checkpoints à tolérance annoncée.
- **Contre-épreuve :** Modifier un visuel ou un collider au tick 37 et identifier la première divergence ; journal d’un autre build refusé avant chargement.
- **Témoins de départ :** [#147](https://github.com/this-rs/this-3d/pull/147), [#155](https://github.com/this-rs/this-3d/pull/155), [#183](https://github.com/this-rs/this-3d/pull/183), [#184](https://github.com/this-rs/this-3d/pull/184), [#299](https://github.com/this-rs/this-3d/pull/299), [#310](https://github.com/this-rs/this-3d/pull/310), [#331](https://github.com/this-rs/this-3d/pull/331).

### [#165](https://github.com/this-rs/this-3d/issues/165) · Contrat de capacités

Quatorze lots clos case par case sur l’arbre intégrant main (#166, #168, #169, #170, #171, #172, #173, #174, #175, #176, #177, #179, #180, #185) ; défauts contrôlés inscrits dans un manifeste et rejoués par la CI ; témoins en vrai navigateur pour les primitives, les ancrages UI, le rendu éclairé, le chargement d’un pack et la surface d’un film ; pas de ligne par capacité, pas de mesure sur matériel nommé, rien dans le runner Rust natif, aucun essai avec un modèle vivant.

- **Vérification :** Publier une ligne machine-lisible par capacité (entrée publique, backend, niveau, test consommateur, restrictions) et la vérifier contre le paquet installé ; répéter l’assemblage sur un second backend.
- **Contre-épreuve :** Mutation contrôlée au tick ou suppression de ressource ; matriçage sans preuve ou sans test négatif refusé.
- **Témoins de départ :** [#184](https://github.com/this-rs/this-3d/pull/184), [#225](https://github.com/this-rs/this-3d/pull/225), [#243](https://github.com/this-rs/this-3d/pull/243), [#289](https://github.com/this-rs/this-3d/pull/289), [#299](https://github.com/this-rs/this-3d/pull/299), [#302](https://github.com/this-rs/this-3d/pull/302), [#303](https://github.com/this-rs/this-3d/pull/303), [#305](https://github.com/this-rs/this-3d/pull/305), [#307](https://github.com/this-rs/this-3d/pull/307), [#309](https://github.com/this-rs/this-3d/pull/309), [#310](https://github.com/this-rs/this-3d/pull/310), [#311](https://github.com/this-rs/this-3d/pull/311), [#312](https://github.com/this-rs/this-3d/pull/312), [#316](https://github.com/this-rs/this-3d/pull/316), [#317](https://github.com/this-rs/this-3d/pull/317), [#320](https://github.com/this-rs/this-3d/pull/320), [#322](https://github.com/this-rs/this-3d/pull/322), [#324](https://github.com/this-rs/this-3d/pull/324), [#326](https://github.com/this-rs/this-3d/pull/326), [#329](https://github.com/this-rs/this-3d/pull/329), [#331](https://github.com/this-rs/this-3d/pull/331), [#333](https://github.com/this-rs/this-3d/pull/333), [#334](https://github.com/this-rs/this-3d/pull/334), [#335](https://github.com/this-rs/this-3d/pull/335), [#337](https://github.com/this-rs/this-3d/pull/337), [#339](https://github.com/this-rs/this-3d/pull/339), [#341](https://github.com/this-rs/this-3d/pull/341), [#342](https://github.com/this-rs/this-3d/pull/342).

### [#190](https://github.com/this-rs/this-3d/issues/190) · Compositions et identité de PNJ

Les quatre primitives sont livrées côté web et prouvées sur main : compositions à l’exécution (porte, objet, véhicule, personnage ; assets épinglés par révision, sockets, instances nées entières au tick), logiques partagées à ports typés, incarnation (identité ↔ branche ↔ corps, tickets de données), récit versionné et mémoire par espace à quatre classes. La recette à deux PNJ passe en CI sur une doublure, sur une vraie base Obrain en segments (un processus par acte) et par un vrai tour this-harness à transport scripté ; 114 défauts contrôlés.

- **Vérification :** Essai séparé avec un modèle vivant, dans le budget et selon les critères annoncés (examples/npc-story/README.md), et son rapport ; une base unique rouverte en écriture quand la liaison Node d’Obrain le permettra.
- **Contre-épreuve :** Autre acteur, autre branche, corps périmé, espace non provisionné, écriture dupliquée, source inventée, ticket falsifié ou trop vieux : refusés avec leur motif ; rien n’est transmis ni dupliqué, et les enregistrements de la branche d’origine ne changent pas.
- **Témoins de départ :** [#164](https://github.com/this-rs/this-3d/pull/164), [#183](https://github.com/this-rs/this-3d/pull/183), [#213](https://github.com/this-rs/this-3d/pull/213), [#292](https://github.com/this-rs/this-3d/pull/292), [#339](https://github.com/this-rs/this-3d/pull/339), [#341](https://github.com/this-rs/this-3d/pull/341), [#342](https://github.com/this-rs/this-3d/pull/342).
