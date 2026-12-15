# Qualification des 21 issues ouvertes de this-3d

**Instantané du 15 décembre 2026 à `055c055a`.** Il sépare les acquis répertoriés des critères restant à vérifier ; il ne signifie ni que les 21 issues sont terminées, ni que les workflows historiques ont été réexécutés. #6, #14 et #15 restent des feuilles de route. #167 déjà clôturée est un prérequis, pas une 22e issue ouverte.

Source machine : [engine-backlog-qualification.json](engine-backlog-qualification.json). La vérification contrôle la structure et les omissions dans cet instantané. Elle ne déduit pas la dernière liste GitHub, n’exécute pas les témoins et ne clôture rien.

```sh
node scripts/check-engine-backlog-qualification.mjs
node --test scripts/check-engine-backlog-qualification.test.mjs
```

**Ordre de traitement.** Valider en premier les fondations #168/#166/#169 sur une scène commune, pour débloquer éditeur, modules, streaming, réseau et navigation. Maintenir en parallèle un lot physique borné (#175/#185) et un lot assets/rendu (#170/#172/#209). Aucun écart qualité n’est déclaré clos sans le témoin positif, son négatif et l’arbre exact.

## Géométrie, ressources et rendu

### [#6](https://github.com/this-rs/this-3d/issues/6) · Catalogue et chargement d’assets

GLB locaux, clips, proxies et LOD qualifiés sur des témoins ciblés.

- **Vérification :** Confronter un même lot à 1×/2×/4× dans un consommateur installé sur appareils nommés : mémoire, temps et reprise.
- **Contre-épreuve :** Provoquer la saturation ou la perte de contexte ; les ressources actives restent valides.
- **Témoins de départ :** [#13](https://github.com/this-rs/this-3d/pull/13), [#19](https://github.com/this-rs/this-3d/pull/19), [#22](https://github.com/this-rs/this-3d/pull/22), [#53](https://github.com/this-rs/this-3d/pull/53), [#61](https://github.com/this-rs/this-3d/pull/61).

### [#168](https://github.com/this-rs/this-3d/issues/168) · Formes paramétriques

Sept formes et édition inspectable ; pas de parité exhaustive des rôles et transformations.

- **Vérification :** Une scène paramétrée couvre pivots, UV, normales, rôles semantiques et collisions des sept formes en Three et Leptos.
- **Contre-épreuve :** Muter demi-hauteur ou pivot : rendre le défaut visible et le refuser par un oracle spatial indépendant.
- **Témoins de départ :** [#212](https://github.com/this-rs/this-3d/pull/212), [#225](https://github.com/this-rs/this-3d/pull/225), [#233](https://github.com/this-rs/this-3d/pull/233), [#234](https://github.com/this-rs/this-3d/pull/234), [#240](https://github.com/this-rs/this-3d/pull/240), [#243](https://github.com/this-rs/this-3d/pull/243).

### [#170](https://github.com/this-rs/this-3d/issues/170) · Ressources versionnées et cuisson

Packs et cuisson de maillages déterministes ; pipeline incrémental généralisé et morphs non qualifiés.

- **Vérification :** Deux ressources partagent une texture ; un rig avec morph traverse un import hors ligne, l’invalidation ciblée et un client installé.
- **Contre-épreuve :** No-op PNG/GLB identiques ; échec tardif de cuisson conserve le pack précédent.
- **Témoins de départ :** [#139](https://github.com/this-rs/this-3d/pull/139), [#141](https://github.com/this-rs/this-3d/pull/141), [#226](https://github.com/this-rs/this-3d/pull/226), [#230](https://github.com/this-rs/this-3d/pull/230).

### [#171](https://github.com/this-rs/this-3d/issues/171) · Animation composée et IK

Échantillonnage et fondu de clips ; ne prouvent ni mélange masqué et IK, ni déplacement physique de l’avatar.

- **Vérification :** Mélanger sur un rig de deux os, poser le pied par IK, puis comparer déplacement de racine à la collision sans renderer.
- **Contre-épreuve :** Demande hors portée et quaternion de signe opposé : borne et continuité attendues.
- **Témoins de départ :** [#13](https://github.com/this-rs/this-3d/pull/13), [#19](https://github.com/this-rs/this-3d/pull/19), [#205](https://github.com/this-rs/this-3d/pull/205), [#206](https://github.com/this-rs/this-3d/pull/206).

### [#172](https://github.com/this-rs/this-3d/issues/172) · Rendu Three et Leptos

Parités ciblées (dont identifiants terrain), matériaux et transferts optimisés ; pas de parité profondeur/RGB générale.

- **Vérification :** Rendre un même maillage et caméra sous mouvement sur les deux backends ; comparer IDs, profondeur et RGB linéaire séparément.
- **Contre-épreuve :** Altérer gamma ou projection : divergence détectée, avec mode de repli testé.
- **Témoins de départ :** [#163](https://github.com/this-rs/this-3d/pull/163), [#224](https://github.com/this-rs/this-3d/pull/224), [#225](https://github.com/this-rs/this-3d/pull/225), [#228](https://github.com/this-rs/this-3d/pull/228), [#231](https://github.com/this-rs/this-3d/pull/231), [#236](https://github.com/this-rs/this-3d/pull/236).

### [#178](https://github.com/this-rs/this-3d/issues/178) · Charge, appareils et résilience

Des mesures CPU/GPU ciblées et tests de ressources ne couvrent pas tous les profils.

- **Vérification :** Matrice 1×/2×/4× sur matériel nommé, niveaux identiques, froid/chaud et p50/p95/p99 avec compteurs de résidence.
- **Contre-épreuve :** Retrait de disposal ou ajout de délai : le banc détecte fuite ou régression au seuil annoncé.
- **Témoins de départ :** [#104](https://github.com/this-rs/this-3d/pull/104), [#144](https://github.com/this-rs/this-3d/pull/144), [#217](https://github.com/this-rs/this-3d/pull/217), [#236](https://github.com/this-rs/this-3d/pull/236).

### [#209](https://github.com/this-rs/this-3d/issues/209) · Maillages détaillés et références

Édition Rust/WASM et cuisson multi-GLB jusqu’à 204 800 triangles dans un témoin ; attributs exportés.

- **Vérification :** Remplacer au tick, par ID/révision, l’asset édité d’un monde avancé, puis undo ; rendre le même artefact sur les deux adaptateurs.
- **Contre-épreuve :** Ne jamais changer le collider, la pose ni les reçus lors du remplacement purement visuel ; détecter une arête dure perdue.
- **Témoins de départ :** [#210](https://github.com/this-rs/this-3d/pull/210), [#211](https://github.com/this-rs/this-3d/pull/211), [#212](https://github.com/this-rs/this-3d/pull/212), [#226](https://github.com/this-rs/this-3d/pull/226), [#230](https://github.com/this-rs/this-3d/pull/230), [#240](https://github.com/this-rs/this-3d/pull/240), [#243](https://github.com/this-rs/this-3d/pull/243).

## Physique et fluides

### [#14](https://github.com/this-rs/this-3d/issues/14) · Physique et fluides

Écoulements, traînée, flotteur et jonctions ont des oracles séparés ; ce ne sont pas un solveur de surface libre 3D intégré.

- **Vérification :** Isoler une résolution de film incliné avec deux maillages et vérifier volume, signe et convergence.
- **Contre-épreuve :** Inverser la pente et fermer la sortie ; le flux doit inverser ou s’annuler, le volume rester borné.
- **Témoins de départ :** [#51](https://github.com/this-rs/this-3d/pull/51), [#96](https://github.com/this-rs/this-3d/pull/96), [#105](https://github.com/this-rs/this-3d/pull/105), [#148](https://github.com/this-rs/this-3d/pull/148), [#204](https://github.com/this-rs/this-3d/pull/204), [#221](https://github.com/this-rs/this-3d/pull/221).

### [#166](https://github.com/this-rs/this-3d/issues/166) · Colliders et requêtes

Composés, cylindre, rayon, recouvrement et balayage sphère ; les requêtes ne couvrent pas encore tout le terrain ni les acteurs.

- **Vérification :** Tester hull tourné, lame et couture avec oracle de TOI et normale, filtres et reprise.
- **Contre-épreuve :** AABB positive mais hull éloigné : la requête exacte doit manquer.
- **Témoins de départ :** [#76](https://github.com/this-rs/this-3d/pull/76), [#117](https://github.com/this-rs/this-3d/pull/117), [#119](https://github.com/this-rs/this-3d/pull/119), [#145](https://github.com/this-rs/this-3d/pull/145), [#149](https://github.com/this-rs/this-3d/pull/149), [#182](https://github.com/this-rs/this-3d/pull/182).

### [#175](https://github.com/this-rs/this-3d/issues/175) · Mécanique rigide et moteurs

Oracles rigides et impulsions ; moteurs/limites surtout natifs, travail du moteur non paritaire.

- **Vérification :** Charnière sous charge gravitaire puis freinage : mesurer la réaction et le travail, répéter Web/natif au raffinement.
- **Contre-épreuve :** Signe inversé ou moteur désactivé doit échouer ; diagnostic sans effet sur le rejeu.
- **Témoins de départ :** [#18](https://github.com/this-rs/this-3d/pull/18), [#46](https://github.com/this-rs/this-3d/pull/46), [#94](https://github.com/this-rs/this-3d/pull/94), [#222](https://github.com/this-rs/this-3d/pull/222), [#227](https://github.com/this-rs/this-3d/pull/227).

### [#177](https://github.com/this-rs/this-3d/issues/177) · Couplage de solveurs

Couples inertes, travail champ et fracture 1D ; pas de transaction de solveurs générique.

- **Vérification :** Porter un seul couple plaque–bassin sur un pas versionné, avec ledger volume/impulsion/travail et reprise.
- **Contre-épreuve :** Couple désactivé, signe inversé, échec après staging : aucune publication partielle.
- **Témoins de départ :** [#56](https://github.com/this-rs/this-3d/pull/56), [#105](https://github.com/this-rs/this-3d/pull/105), [#106](https://github.com/this-rs/this-3d/pull/106), [#118](https://github.com/this-rs/this-3d/pull/118), [#122](https://github.com/this-rs/this-3d/pull/122), [#138](https://github.com/this-rs/this-3d/pull/138).

### [#185](https://github.com/this-rs/this-3d/issues/185) · Eau, brèches, imbibition et optique

Coupons et bacs bornés, exutoires 2D et optique séparée ; pas de couplage incliné complet visible.

- **Vérification :** Film sur rectangle incliné avec section d’ouverture connue et oracle de débit visqueux ; exporter ensuite une surface du même tick.
- **Contre-épreuve :** Cas fermé, perméabilité nulle et ouverture sous-maille ; l’optique ne modifie pas les reçus.
- **Témoins de départ :** [#123](https://github.com/this-rs/this-3d/pull/123), [#188](https://github.com/this-rs/this-3d/pull/188), [#193](https://github.com/this-rs/this-3d/pull/193), [#214](https://github.com/this-rs/this-3d/pull/214), [#215](https://github.com/this-rs/this-3d/pull/215), [#216](https://github.com/this-rs/this-3d/pull/216), [#218](https://github.com/this-rs/this-3d/pull/218), [#221](https://github.com/this-rs/this-3d/pull/221).

## Runtime, monde et réseau

### [#15](https://github.com/this-rs/this-3d/issues/15) · Moteur et consommateurs

Conformance Rust natif, Node et Chromium pour une scène rigide bornée ; réseau et cycle de vie ont des témoins distincts.

- **Vérification :** Faire tourner un niveau publié avec assemblage, commande, corps et ressources dans un client installé et un témoin natif, puis restaurer/rejouer.
- **Contre-épreuve :** Déplacer une composante au tick 37 ou refuser la dernière commande d’un lot et identifier la première divergence.
- **Témoins de départ :** [#147](https://github.com/this-rs/this-3d/pull/147), [#155](https://github.com/this-rs/this-3d/pull/155), [#183](https://github.com/this-rs/this-3d/pull/183), [#184](https://github.com/this-rs/this-3d/pull/184).

### [#169](https://github.com/this-rs/this-3d/issues/169) · Entités et transactions

Création/retrait bornés, hiérarchie visuelle et sockets en exemple ; pas de transaction générique visuel/corps/capteur au même tick.

- **Vérification :** Instancier deux fois la même composition via l’API publique, éditer et retirer une seule copie, rejouer à froid.
- **Contre-épreuve :** Cycle, génération périmée ou dernière opération invalide : pose, événements et checkpoint préservés.
- **Témoins de départ :** [#161](https://github.com/this-rs/this-3d/pull/161), [#183](https://github.com/this-rs/this-3d/pull/183), [#213](https://github.com/this-rs/this-3d/pull/213), [#225](https://github.com/this-rs/this-3d/pull/225).

### [#173](https://github.com/this-rs/this-3d/issues/173) · Streaming et résidence

Budgets, LOD et remplacement atomique qualifiés séparément.

- **Vérification :** Trajet asynchrone A→B→A avec B lent : mesurer transition, coutures et compteurs CPU/GPU, garder collisions stables.
- **Contre-épreuve :** Annuler ou corrompre B ; A reste seule paire rendu/collider valide.
- **Témoins de départ :** [#108](https://github.com/this-rs/this-3d/pull/108), [#144](https://github.com/this-rs/this-3d/pull/144), [#157](https://github.com/this-rs/this-3d/pull/157), [#163](https://github.com/this-rs/this-3d/pull/163), [#217](https://github.com/this-rs/this-3d/pull/217).

### [#174](https://github.com/this-rs/this-3d/issues/174) · Réplication et réseau

Autorité, tickets et deux clients TCP en exercice entier ; pas encore une session Rapier complète.

- **Vérification :** Deux clients Rapier sous trace de latence/perte/duplication, reconnexion, prédiction/réconciliation et replay.
- **Contre-épreuve :** Sans correction, l’erreur dépasse le seuil mesuré et la sonde doit refuser.
- **Témoins de départ :** [#147](https://github.com/this-rs/this-3d/pull/147), [#152](https://github.com/this-rs/this-3d/pull/152), [#155](https://github.com/this-rs/this-3d/pull/155).

### [#176](https://github.com/this-rs/this-3d/issues/176) · Navigation et contrôleurs

Grille côté hôte et balayage devant obstacle mobile ; pas de requête de chemin publique unifiée.

- **Vérification :** Borner PathQuery et valider pente, marche, vide et plateforme sur la même grille et oracle spatial.
- **Contre-épreuve :** Obstacle déplacé : le trajet devenu invalide est refusé avant usage.
- **Témoins de départ :** [#44](https://github.com/this-rs/this-3d/pull/44), [#58](https://github.com/this-rs/this-3d/pull/58), [#198](https://github.com/this-rs/this-3d/pull/198).

## Qualification et consommateurs

### [#165](https://github.com/this-rs/this-3d/issues/165) · Contrat de capacités

Témoins de parité déclarée et documentation de limites ; cette matrice rend visible le travail restant.

- **Vérification :** Qualifier un assemblage source→consommateur→checkpoint sur les backends annoncés, à la même révision.
- **Contre-épreuve :** Mutation contrôlée au tick ou suppression de ressource ; matriçage sans preuve ou sans test négatif refusé.
- **Témoins de départ :** [#184](https://github.com/this-rs/this-3d/pull/184), [#225](https://github.com/this-rs/this-3d/pull/225), [#243](https://github.com/this-rs/this-3d/pull/243).

### [#179](https://github.com/this-rs/this-3d/issues/179) · Authoring, modules et inspection

Distance et section en lecture seule, inspection ciblée et recettes ; pas de rechargement de module borné dans un vrai consommateur.

- **Vérification :** Éditer, inspecter et rejouer depuis un client installé ; recharger une seule capacité fournie par l’hôte à la frontière du tick.
- **Contre-épreuve :** Version/permission invalide ou quota dépassé : ancien module, journal, poses et état inchangés.
- **Témoins de départ :** [#217](https://github.com/this-rs/this-3d/pull/217), [#237](https://github.com/this-rs/this-3d/pull/237), [#240](https://github.com/this-rs/this-3d/pull/240), [#242](https://github.com/this-rs/this-3d/pull/242), [#243](https://github.com/this-rs/this-3d/pull/243).

### [#180](https://github.com/this-rs/this-3d/issues/180) · Entrées, audio spatial et effets

Pistes événements, labels et particules ; pas de mixage spatial générique attesté au moteur.

- **Vérification :** Un port d’écouteur/source spatial optionnel : mesurer atténuation/orientation, puis faire un témoin indépendant de mapping d’entrée.
- **Contre-épreuve :** Sans dispositif ou audio désactivé, reçus de simulation identiques.
- **Témoins de départ :** [#205](https://github.com/this-rs/this-3d/pull/205), [#206](https://github.com/this-rs/this-3d/pull/206), [#232](https://github.com/this-rs/this-3d/pull/232), [#236](https://github.com/this-rs/this-3d/pull/236).

### [#190](https://github.com/this-rs/this-3d/issues/190) · Compositions et identité de PNJ

Compositions en exemples et ports de décisions/mémoire ; un exemple scripté ne prouve pas une incarnation durable.

- **Vérification :** Deux instances exactes d’un prefab, sources isolées ; redémarrer moteur/base puis changer un corps en gardant l’identité autorisée.
- **Contre-épreuve :** Autre acteur, autre branche, rejeu, absence de droit et ticket périmé : rien n’est transmis ni dupliqué. Connexion IA côté hôte.
- **Témoins de départ :** [#164](https://github.com/this-rs/this-3d/pull/164), [#183](https://github.com/this-rs/this-3d/pull/183), [#213](https://github.com/this-rs/this-3d/pull/213).
