# Où en sont les issues du moteur

**Au 24 décembre 2026**, sur l'arbre qui réunit les PR [#380](https://github.com/this-rs/this-3d/pull/380) et [#388](https://github.com/this-rs/this-3d/pull/388). Cinq issues restent ouvertes, et ce qui manque à trois d'entre elles ne peut pas être fait d'ici.

Pour ce que le moteur sait faire, avec quelle preuve et dans quelles limites : [la matrice des capacités](capabilities.md), dont chaque ligne est vérifiée contre ce qui a été exécuté.

```sh
node scripts/check-engine-backlog-qualification.mjs   # la structure de ce relevé ; il ne lit pas GitHub et n'exécute aucun témoin
```

## Prouvées sur cet arbre

[#6](https://github.com/this-rs/this-3d/issues/6), [#14](https://github.com/this-rs/this-3d/issues/14), [#15](https://github.com/this-rs/this-3d/issues/15), [#165](https://github.com/this-rs/this-3d/issues/165), [#178](https://github.com/this-rs/this-3d/issues/178) et [#374](https://github.com/this-rs/this-3d/issues/374). Chacune est close une fois ses témoins rejoués sur `main` ; la preuve, case par case, est écrite sur l'issue.

## Ouvertes

| Issue | Ce qui est là | Ce qui manque |
| --- | --- | --- |
| [#190](https://github.com/this-rs/this-3d/issues/190) Compositions et identité de PNJ | Les quatre primitives sont livrées et prouvées sur main : compositions à l’exécution, logiques partagées à ports typés, incarnation séparée du corps, récit versionné et mémoire par espace. La recette à deux PNJ passe en CI sur une doublure, sur une vraie base Obrain, et par un vrai tour this-harness dont le transport est scripté. | Un essai avec un modèle vivant, dans le budget et selon les quatre critères annoncés (examples/npc-story/README.md), et son rapport : une commande, sur une machine qui a un modèle. |
| [#274](https://github.com/this-rs/this-3d/issues/274) Contrats d’un organisme possédés par l’anatomie | Une RFC d’architecture : elle demande elle-même de ne pas écrire de biologie dans ce dépôt. Les ports que l’anatomie trouverait ici (contacts, requêtes, forces, champ à deux espèces, observation d’un acteur) sont recensés sur l’issue. | Localiser le dépôt du laboratoire d’anatomie, ou y donner accès ; les intégrations se découpent ensuite. |
| [#315](https://github.com/this-rs/this-3d/issues/315) Périphériques réels | Quatre cases sur cinq : lecteur d’écran réel dans trois moteurs, son joué par une vraie sortie et mesuré, quota d’effets déclaré dans le document, défauts contrôlés. De la cinquième, l’écran tactile est prouvé par 39 appuis sur un iPhone. | Le rapport d’une manette réelle, branchée ou appairée, depuis la page « Vrais périphériques ». |
| [#381](https://github.com/this-rs/this-3d/issues/381) Un matériau PBR texturé dans les deux moteurs | Le lecteur Web montre les cartes d’un GLB ; le traceur Rust ne les a pas sur main. ChatGPT y travaille, dans les PR [#382](https://github.com/this-rs/this-3d/pull/382), [#384](https://github.com/this-rs/this-3d/pull/384) et [#386](https://github.com/this-rs/this-3d/pull/386). | Les critères de l’issue sur l’arbre fusionné : même asset, même lumière et même caméra dans les deux moteurs, avec le coût en mémoire et en temps. |
| [#383](https://github.com/this-rs/this-3d/issues/383) Une surface émissive qui éclaire | Le traceur suit les reflets d’une surface émissive et non la lumière qu’elle donne à une surface mate. ChatGPT y travaille, dans la PR [#387](https://github.com/this-rs/this-3d/pull/387). | La convergence vers l’intégrale calculée à part, sur l’arbre fusionné, et ce que ce mode coûte. |

## Closes auparavant

[#166](https://github.com/this-rs/this-3d/issues/166), [#167](https://github.com/this-rs/this-3d/issues/167), [#168](https://github.com/this-rs/this-3d/issues/168), [#169](https://github.com/this-rs/this-3d/issues/169), [#170](https://github.com/this-rs/this-3d/issues/170), [#171](https://github.com/this-rs/this-3d/issues/171), [#172](https://github.com/this-rs/this-3d/issues/172), [#173](https://github.com/this-rs/this-3d/issues/173), [#174](https://github.com/this-rs/this-3d/issues/174), [#175](https://github.com/this-rs/this-3d/issues/175), [#176](https://github.com/this-rs/this-3d/issues/176), [#177](https://github.com/this-rs/this-3d/issues/177), [#179](https://github.com/this-rs/this-3d/issues/179), [#180](https://github.com/this-rs/this-3d/issues/180), [#185](https://github.com/this-rs/this-3d/issues/185), [#209](https://github.com/this-rs/this-3d/issues/209), [#304](https://github.com/this-rs/this-3d/issues/304), [#306](https://github.com/this-rs/this-3d/issues/306), [#308](https://github.com/this-rs/this-3d/issues/308), [#313](https://github.com/this-rs/this-3d/issues/313), [#318](https://github.com/this-rs/this-3d/issues/318), [#319](https://github.com/this-rs/this-3d/issues/319), [#321](https://github.com/this-rs/this-3d/issues/321), [#323](https://github.com/this-rs/this-3d/issues/323), [#325](https://github.com/this-rs/this-3d/issues/325), [#327](https://github.com/this-rs/this-3d/issues/327), [#328](https://github.com/this-rs/this-3d/issues/328), [#330](https://github.com/this-rs/this-3d/issues/330), [#332](https://github.com/this-rs/this-3d/issues/332), [#336](https://github.com/this-rs/this-3d/issues/336), [#340](https://github.com/this-rs/this-3d/issues/340), [#364](https://github.com/this-rs/this-3d/issues/364).

La règle est la même pour toutes : une issue est close quand chacune de ses cases est prouvée sur `main`, avec la commande qui le montre et des défauts volontaires que ses témoins détectent (`scripts/controlled-defects.json`). Ce qui a été mis de côté en chemin a reçu une issue à son tour ; toutes ces suites figurent dans la liste.
