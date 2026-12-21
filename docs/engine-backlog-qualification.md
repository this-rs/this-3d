# Qualification des 21 issues ouvertes de this-3d

**Instantané du 21 décembre 2026 à `34f8e266`.** Il remplace celui pris le même jour à `ffb7cda9` et ajoute les PR fusionnées depuis le 15 décembre, #245 à #300, lorsque leur description nomme l’issue ; quatorze PR sans issue nommée (#252, #254, #258 à #268, #273) ne sont pas attribuées, et les lignes dont le texte n’a pas changé n’ont pas été réauditées. Il sépare les acquis répertoriés des critères restant à vérifier ; il ne signifie ni que les 21 issues sont terminées, ni que les workflows historiques ont été réexécutés. #6, #14 et #15 restent des feuilles de route. #167 déjà clôturée est un prérequis, pas une 22e issue ouverte. #274, RFC ouverte le 17 décembre, n’a aucun témoin fusionné et n’est pas qualifiée ici.

Source machine : [engine-backlog-qualification.json](engine-backlog-qualification.json). La vérification contrôle la structure et les omissions dans cet instantané. Elle ne déduit pas la dernière liste GitHub, n’exécute pas les témoins et ne clôture rien.

```sh
node scripts/check-engine-backlog-qualification.mjs
node --test scripts/check-engine-backlog-qualification.test.mjs
```

**Ordre de traitement.** Chacune des 21 lignes a reçu au moins une tranche vérifiée depuis le 15 décembre ; aucune n’est prête à clôturer. Ce qui manque est devenu transversal plutôt que par lot : rien de ce qui a été livré côté web n’est porté dans le runner Rust natif, aucune preuve n’a été faite dans un vrai navigateur ni en WebGL, et aucune mesure n’existe sur matériel nommé. Viennent ensuite la transaction d’entités en bloc (#169), le port de couplage générique (#177) et la ligne par capacité (#165). Aucun écart qualité n’est déclaré clos sans le témoin positif, son négatif et l’arbre exact.

## Géométrie, ressources et rendu

### [#6](https://github.com/this-rs/this-3d/issues/6) · Catalogue et chargement d’assets

GLB locaux, clips, proxies et LOD qualifiés sur des témoins ciblés ; pack à textures partagées, révision d’asset remplacée à chaud et niveau publié chargé depuis un paquet installé, sans aucune mesure sur appareil.

- **Vérification :** Confronter un même lot à 1×/2×/4× dans un consommateur installé sur appareils nommés : mémoire, temps et reprise.
- **Contre-épreuve :** Provoquer la saturation ou la perte de contexte ; les ressources actives restent valides.
- **Témoins de départ :** [#13](https://github.com/this-rs/this-3d/pull/13), [#19](https://github.com/this-rs/this-3d/pull/19), [#22](https://github.com/this-rs/this-3d/pull/22), [#53](https://github.com/this-rs/this-3d/pull/53), [#61](https://github.com/this-rs/this-3d/pull/61), [#299](https://github.com/this-rs/this-3d/pull/299).

### [#168](https://github.com/this-rs/this-3d/issues/168) · Formes paramétriques

Sept formes, édition inspectable et contrat sans renderer vérifié sur Three, collider et traceur Rust ; le traceur dessine la capsule en cylindre de même volume et la flèche sans tête, écarts déclarés.

- **Vérification :** Fermer ou assumer les écarts capsule et flèche du traceur, puis comparer les deux renderers sur pixels rendus plutôt que sur géométrie et silhouettes.
- **Contre-épreuve :** Muter demi-hauteur ou pivot : rendre le défaut visible et le refuser par un oracle spatial indépendant.
- **Témoins de départ :** [#212](https://github.com/this-rs/this-3d/pull/212), [#225](https://github.com/this-rs/this-3d/pull/225), [#233](https://github.com/this-rs/this-3d/pull/233), [#234](https://github.com/this-rs/this-3d/pull/234), [#240](https://github.com/this-rs/this-3d/pull/240), [#243](https://github.com/this-rs/this-3d/pull/243), [#249](https://github.com/this-rs/this-3d/pull/249), [#270](https://github.com/this-rs/this-3d/pull/270), [#289](https://github.com/this-rs/this-3d/pull/289).

### [#170](https://github.com/this-rs/this-3d/issues/170) · Ressources versionnées et cuisson

Packs et cuisson de maillages déterministes ; rig animé et morphs POSITION statiques bornés qualifiés à travers le pack hors ligne ; textures embarquées portées une fois et reconstruction ciblée par ressource dans un format optionnel ; pas de texture GPU partagée au montage, pas de poids de morph animés, pas d’unités ni d’axes à l’import.

- **Vérification :** Importer une source en centimètres et Z vers le haut avec conversion vérifiée par un sommet connu ; un clip anime les poids de morph à travers le même pack ; chargement dans un vrai navigateur.
- **Contre-épreuve :** No-op PNG/GLB identiques ; échec tardif de cuisson conserve le pack précédent.
- **Témoins de départ :** [#139](https://github.com/this-rs/this-3d/pull/139), [#141](https://github.com/this-rs/this-3d/pull/141), [#226](https://github.com/this-rs/this-3d/pull/226), [#230](https://github.com/this-rs/this-3d/pull/230), [#245](https://github.com/this-rs/this-3d/pull/245), [#250](https://github.com/this-rs/this-3d/pull/250), [#251](https://github.com/this-rs/this-3d/pull/251), [#255](https://github.com/this-rs/this-3d/pull/255), [#269](https://github.com/this-rs/this-3d/pull/269), [#294](https://github.com/this-rs/this-3d/pull/294).

### [#171](https://github.com/this-rs/this-3d/issues/171) · Animation composée et IK

Échantillonnage et fondu de clips, couches masquées, espace de mélange à un axe et root motion en sortie, sans renderer ; pas de machine à états, de retarget ni de jumeau Rust.

- **Vérification :** Brancher le mélange sur l’animateur d’assets, reproduire les poses après restore et vérifier la parité Rust/JS ; mesurer le coût par rig.
- **Contre-épreuve :** Demande hors portée et quaternion de signe opposé : borne et continuité attendues.
- **Témoins de départ :** [#13](https://github.com/this-rs/this-3d/pull/13), [#19](https://github.com/this-rs/this-3d/pull/19), [#205](https://github.com/this-rs/this-3d/pull/205), [#206](https://github.com/this-rs/this-3d/pull/206), [#283](https://github.com/this-rs/this-3d/pull/283).

### [#172](https://github.com/this-rs/this-3d/issues/172) · Rendu Three et Leptos

Parités ciblées (dont identifiants terrain), matériaux et transferts optimisés ; premières surfaces en perspective (identifiants et profondeur) accordées entre la scène Three et le traceur Rust sur un maillage en mouvement, avec un écart déclaré de 33 mm sur la sphère en qualité par défaut ; aucune parité de couleur.

- **Vérification :** Comparer le RGB linéaire d’une scène éclairée sans effets entre une capture WebGL réelle et le traceur, avec seuil de couleur distinct des seuils de silhouette et de profondeur.
- **Contre-épreuve :** Altérer gamma ou espace couleur : divergence détectée, avec mode de repli testé.
- **Témoins de départ :** [#163](https://github.com/this-rs/this-3d/pull/163), [#224](https://github.com/this-rs/this-3d/pull/224), [#225](https://github.com/this-rs/this-3d/pull/225), [#228](https://github.com/this-rs/this-3d/pull/228), [#231](https://github.com/this-rs/this-3d/pull/231), [#236](https://github.com/this-rs/this-3d/pull/236), [#297](https://github.com/this-rs/this-3d/pull/297).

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

Écoulements, traînée, flotteur et jonctions ont des oracles séparés ; film mince d’épaisseur variable sur plan incliné vérifié en volume, signe et convergence ; ce ne sont pas un solveur de surface libre 3D intégré.

- **Vérification :** Coupler le film mince ou un bassin à un corps du monde sur un même pas, avec bilan de volume et de quantité de mouvement.
- **Contre-épreuve :** Couper le couplage et inverser son signe ; un échec tardif d’un participant ne publie rien.
- **Témoins de départ :** [#51](https://github.com/this-rs/this-3d/pull/51), [#96](https://github.com/this-rs/this-3d/pull/96), [#105](https://github.com/this-rs/this-3d/pull/105), [#148](https://github.com/this-rs/this-3d/pull/148), [#204](https://github.com/this-rs/this-3d/pull/204), [#221](https://github.com/this-rs/this-3d/pull/221), [#275](https://github.com/this-rs/this-3d/pull/275), [#276](https://github.com/this-rs/this-3d/pull/276), [#277](https://github.com/this-rs/this-3d/pull/277), [#278](https://github.com/this-rs/this-3d/pull/278), [#298](https://github.com/this-rs/this-3d/pull/298).

### [#166](https://github.com/this-rs/this-3d/issues/166) · Colliders et requêtes

Composés, cylindre, enveloppes convexes fixes bornées, rayon filtré, recouvrement et balayage pour sphère, boîte et capsule orientées, avec élagage par sphère englobante ; pas de volume convexe, pas de cibles terrain ou acteurs, pas de parité native de ces requêtes.

- **Vérification :** Volume de requête convexe tourné et cible maillage ou heightfield avec oracle de TOI et de normale ; mêmes requêtes dans le runner natif à tolérance annoncée.
- **Contre-épreuve :** AABB positive mais hull éloigné : la requête exacte doit manquer.
- **Témoins de départ :** [#76](https://github.com/this-rs/this-3d/pull/76), [#117](https://github.com/this-rs/this-3d/pull/117), [#119](https://github.com/this-rs/this-3d/pull/119), [#145](https://github.com/this-rs/this-3d/pull/145), [#149](https://github.com/this-rs/this-3d/pull/149), [#182](https://github.com/this-rs/this-3d/pull/182), [#247](https://github.com/this-rs/this-3d/pull/247), [#253](https://github.com/this-rs/this-3d/pull/253), [#257](https://github.com/this-rs/this-3d/pull/257), [#271](https://github.com/this-rs/this-3d/pull/271), [#280](https://github.com/this-rs/this-3d/pull/280), [#284](https://github.com/this-rs/this-3d/pull/284).

### [#175](https://github.com/this-rs/this-3d/issues/175) · Mécanique rigide et moteurs

Oracles rigides et impulsions ; butées et moteur de vitesse borné sur charnière Web avec budget de travail ; le moteur du backend Web est mesuré inutilisable et la parité native n’a pas été remesurée.

- **Vérification :** Remesurer le moteur natif contre la même loi ; pente, empilement et corps rapide avec dérive, pénétration et coût.
- **Contre-épreuve :** Signe inversé ou moteur désactivé doit échouer ; diagnostic sans effet sur le rejeu.
- **Témoins de départ :** [#18](https://github.com/this-rs/this-3d/pull/18), [#46](https://github.com/this-rs/this-3d/pull/46), [#94](https://github.com/this-rs/this-3d/pull/94), [#222](https://github.com/this-rs/this-3d/pull/222), [#227](https://github.com/this-rs/this-3d/pull/227), [#285](https://github.com/this-rs/this-3d/pull/285).

### [#177](https://github.com/this-rs/this-3d/issues/177) · Couplage de solveurs

Couples inertes, travail champ, fracture 1D et couple plaque–bassin sur un pas versionné avec registre de travail et reprise ; couplage coupé, signe inversé et échec tardif discriminent les tests ; pas de transaction de solveurs générique.

- **Vérification :** Extraire un port de couplage commun à deux couples existants, avec étagement, registre et rollback, sans changer leurs reçus.
- **Contre-épreuve :** Participant qui refuse après étagement de l’autre, ordre des participants permuté : mêmes reçus ou aucun.
- **Témoins de départ :** [#56](https://github.com/this-rs/this-3d/pull/56), [#105](https://github.com/this-rs/this-3d/pull/105), [#106](https://github.com/this-rs/this-3d/pull/106), [#118](https://github.com/this-rs/this-3d/pull/118), [#122](https://github.com/this-rs/this-3d/pull/122), [#138](https://github.com/this-rs/this-3d/pull/138), [#298](https://github.com/this-rs/this-3d/pull/298), [#300](https://github.com/this-rs/this-3d/pull/300).

### [#185](https://github.com/this-rs/this-3d/issues/185) · Eau, brèches, imbibition et optique

Coupons et bacs bornés, exutoires 2D, optique séparée et film mince sur rectangle incliné avec ouverture de section connue et surface exportée au même tick ; pas d’inertie, pas de coupon poreux couplé au film, aucun rendu de la surface.

- **Vérification :** Coupler un coupon poreux au film (masse absorbée distincte de la masse sortie) et rendre la surface exportée sur les deux adaptateurs.
- **Contre-épreuve :** Perméabilité nulle, orifice fermé, ouverture sous-maille ; l’optique ne modifie pas les reçus.
- **Témoins de départ :** [#123](https://github.com/this-rs/this-3d/pull/123), [#188](https://github.com/this-rs/this-3d/pull/188), [#193](https://github.com/this-rs/this-3d/pull/193), [#214](https://github.com/this-rs/this-3d/pull/214), [#215](https://github.com/this-rs/this-3d/pull/215), [#216](https://github.com/this-rs/this-3d/pull/216), [#218](https://github.com/this-rs/this-3d/pull/218), [#221](https://github.com/this-rs/this-3d/pull/221), [#278](https://github.com/this-rs/this-3d/pull/278), [#279](https://github.com/this-rs/this-3d/pull/279), [#298](https://github.com/this-rs/this-3d/pull/298).

## Runtime, monde et réseau

### [#15](https://github.com/this-rs/this-3d/issues/15) · Moteur et consommateurs

Conformance Rust natif, Node et Chromium pour une scène rigide bornée ; un niveau publié (assemblage, ressources, commandes, corps) joué, restauré et rejoué depuis un paquet installé sous Node ; réseau et cycle de vie ont des témoins distincts.

- **Vérification :** Faire tourner ce même niveau publié dans un témoin natif et dans un navigateur, puis comparer reçus et checkpoints à tolérance annoncée.
- **Contre-épreuve :** Modifier un visuel ou un collider au tick 37 et identifier la première divergence ; journal d’un autre build refusé avant chargement.
- **Témoins de départ :** [#147](https://github.com/this-rs/this-3d/pull/147), [#155](https://github.com/this-rs/this-3d/pull/155), [#183](https://github.com/this-rs/this-3d/pull/183), [#184](https://github.com/this-rs/this-3d/pull/184), [#299](https://github.com/this-rs/this-3d/pull/299).

### [#169](https://github.com/this-rs/this-3d/issues/169) · Entités et transactions

Naissances réservées sphère, boîte et capsule à pose hôte, corps streamed réutilisables avec génération, compositions versionnées instanciées à l’authoring ; pas de transaction générique visuel/corps/capteur/joint au même tick ni de schéma de composants.

- **Vérification :** Instancier et retirer une composition en bloc dans un monde en marche, au même tick, avec propagation parent/local/monde, puis rejouer à froid.
- **Contre-épreuve :** Cycle, génération périmée ou dernière opération invalide : pose, événements et checkpoint préservés.
- **Témoins de départ :** [#161](https://github.com/this-rs/this-3d/pull/161), [#183](https://github.com/this-rs/this-3d/pull/183), [#213](https://github.com/this-rs/this-3d/pull/213), [#225](https://github.com/this-rs/this-3d/pull/225), [#246](https://github.com/this-rs/this-3d/pull/246), [#281](https://github.com/this-rs/this-3d/pull/281), [#291](https://github.com/this-rs/this-3d/pull/291), [#292](https://github.com/this-rs/this-3d/pull/292).

### [#173](https://github.com/this-rs/this-3d/issues/173) · Streaming et résidence

Remplacement par étapes, résidence d’assets et cellules de collision streamed avec résidence asynchrone bornée ; boîtes fixes déclarées seulement, sans terrain, grandes coordonnées ni mesure mémoire.

- **Vérification :** Streamer des tuiles de terrain avec rendu et collider publiés ensemble ; mesurer pic, p95/p99 et mémoire sur un trajet rejoué.
- **Contre-épreuve :** Annuler ou corrompre B ; A reste seule paire rendu/collider valide.
- **Témoins de départ :** [#108](https://github.com/this-rs/this-3d/pull/108), [#144](https://github.com/this-rs/this-3d/pull/144), [#157](https://github.com/this-rs/this-3d/pull/157), [#163](https://github.com/this-rs/this-3d/pull/163), [#217](https://github.com/this-rs/this-3d/pull/217), [#291](https://github.com/this-rs/this-3d/pull/291).

### [#174](https://github.com/this-rs/this-3d/issues/174) · Réplication et réseau

Autorité de poses, file d’entrées adressées au tick et prédiction avec rollback sur reçus, deux clients Rapier sous lien dégradé simulé ; un rollback dure plus qu’un tick et les deux côtés ont le même build.

- **Vérification :** Transport hôte remplaçable et codec versionné ; rollback sous le budget d’un tick ; client d’un autre build suivant la même autorité.
- **Contre-épreuve :** Sans correction, l’erreur dépasse le seuil mesuré et la sonde doit refuser.
- **Témoins de départ :** [#147](https://github.com/this-rs/this-3d/pull/147), [#152](https://github.com/this-rs/this-3d/pull/152), [#155](https://github.com/this-rs/this-3d/pull/155), [#286](https://github.com/this-rs/this-3d/pull/286).

### [#176](https://github.com/this-rs/this-3d/issues/176) · Navigation et contrôleurs

Requête de chemin bornée pour capsule avec revalidation, sur grille déclarée par l’hôte ; pas de navmesh, de liens ni de cibles terrain ou acteurs.

- **Vérification :** Ancrage sur plateforme mobile et liens (saut, porte) sur la même grille ; invalidation ciblée ; latence mesurée sur matériel nommé.
- **Contre-épreuve :** Obstacle déplacé : le trajet devenu invalide est refusé avant usage.
- **Témoins de départ :** [#44](https://github.com/this-rs/this-3d/pull/44), [#58](https://github.com/this-rs/this-3d/pull/58), [#198](https://github.com/this-rs/this-3d/pull/198), [#282](https://github.com/this-rs/this-3d/pull/282), [#284](https://github.com/this-rs/this-3d/pull/284).

## Qualification et consommateurs

### [#165](https://github.com/this-rs/this-3d/issues/165) · Contrat de capacités

Témoins de parité déclarée, couverture publiée des primitives avec écarts nommés, premier assemblage source→consommateur→checkpoint depuis un paquet installé sous Node ; pas de ligne par capacité, pas de mesure sur matériel nommé.

- **Vérification :** Publier une ligne machine-lisible par capacité (entrée publique, backend, niveau, test consommateur, restrictions) et la vérifier contre le paquet installé ; répéter l’assemblage sur un second backend.
- **Contre-épreuve :** Mutation contrôlée au tick ou suppression de ressource ; matriçage sans preuve ou sans test négatif refusé.
- **Témoins de départ :** [#184](https://github.com/this-rs/this-3d/pull/184), [#225](https://github.com/this-rs/this-3d/pull/225), [#243](https://github.com/this-rs/this-3d/pull/243), [#289](https://github.com/this-rs/this-3d/pull/289), [#299](https://github.com/this-rs/this-3d/pull/299).

### [#179](https://github.com/this-rs/this-3d/issues/179) · Authoring, modules et inspection

Distance et section en lecture seule, inspection ciblée, recettes et port de modules à capacités déclarées avec rechargement à la frontière du tick ; pas d’isolation, pas d’exécution depuis un consommateur installé.

- **Vérification :** Éditer, inspecter et rejouer depuis un client installé en exerçant le port de modules ; inspecter contacts et premier tick divergent.
- **Contre-épreuve :** Version/permission invalide ou quota dépassé : ancien module, journal, poses et état inchangés.
- **Témoins de départ :** [#217](https://github.com/this-rs/this-3d/pull/217), [#237](https://github.com/this-rs/this-3d/pull/237), [#240](https://github.com/this-rs/this-3d/pull/240), [#242](https://github.com/this-rs/this-3d/pull/242), [#243](https://github.com/this-rs/this-3d/pull/243), [#290](https://github.com/this-rs/this-3d/pull/290).

### [#180](https://github.com/this-rs/this-3d/issues/180) · Entrées, audio spatial et effets

Pistes événements, labels, particules, audio spatial échantillonné et entrées avec rebinding et axes analogiques ; pas d’orientation de source audio ni d’ancrages UI.

- **Vérification :** Mesurer la directivité d’une source audio orientée, puis qualifier ancrages UI et particules sous quota à horloge explicite.
- **Contre-épreuve :** Sans dispositif ou audio désactivé, reçus de simulation identiques.
- **Témoins de départ :** [#205](https://github.com/this-rs/this-3d/pull/205), [#206](https://github.com/this-rs/this-3d/pull/206), [#232](https://github.com/this-rs/this-3d/pull/232), [#236](https://github.com/this-rs/this-3d/pull/236), [#248](https://github.com/this-rs/this-3d/pull/248), [#256](https://github.com/this-rs/this-3d/pull/256), [#288](https://github.com/this-rs/this-3d/pull/288).

### [#190](https://github.com/this-rs/this-3d/issues/190) · Compositions et identité de PNJ

Bibliothèque de compositions versionnées à l’authoring, exemples et ports de décisions/mémoire ; un exemple scripté ne prouve pas une incarnation durable.

- **Vérification :** Deux instances exactes d’un prefab, sources isolées ; redémarrer moteur/base puis changer un corps en gardant l’identité autorisée.
- **Contre-épreuve :** Autre acteur, autre branche, rejeu, absence de droit et ticket périmé : rien n’est transmis ni dupliqué. Connexion IA côté hôte.
- **Témoins de départ :** [#164](https://github.com/this-rs/this-3d/pull/164), [#183](https://github.com/this-rs/this-3d/pull/183), [#213](https://github.com/this-rs/this-3d/pull/213), [#292](https://github.com/this-rs/this-3d/pull/292).
