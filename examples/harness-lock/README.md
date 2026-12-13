# Écluse : harnais → monde → expérience → Obrain

Exemple autonome et facultatif, sans dépendance de this-3d vers le harnais ou Obrain.
Il n'installe rien dans Atelier, ne lance aucun service et ne lit aucune base existante.

## Reproduire

Depuis ce dossier, avec Rust 1.100.1, Node 24, npm 11 et Chromium disponibles :

```sh
cargo build --locked --manifest-path harness/Cargo.toml
cargo build --locked --manifest-path integration/evidence/Cargo.toml
npm ci --prefix world --ignore-scripts --no-audit --no-fund
node --test lab/gate-pressure.test.mjs
node world/test-gate.mjs
node integration/run.mjs \
  harness/target/debug/lock-harness-fixture \
  integration/evidence/target/debug/lock-lab-evidence \
  --keep > evidence.json
ARTIFACT=$(node -p "require('./evidence.json').artifact")
CHROME_PATH=/chemin/vers/chromium node world/test-gate-browser.mjs --artifact "$ARTIFACT"
node world/export-viewer.mjs "$ARTIFACT" ecluse.html
```

Sans `--keep`, le runner supprime uniquement son propre répertoire temporaire après la
relecture ; avec `--keep`, le champ `artifact` indique l'emplacement du JSON de rendu
et le dossier voisin contient la **nouvelle** base Obrain de l'essai.
Ouvre `ecluse.html` dans Chromium pour parcourir les deux traces synchronisées
sans serveur et sans connexion. Aucun appel de
modèle ne reçoit de requête GQL, de chemin d'accès ou de capacité d'écriture dans une base.

## Ce que le test couvre

1. Un **vrai tour du crate `this-harness`**, avec un transport scripté, appelle quatre
   outils étroits. Le harnais demande d'ajouter la porte, puis valide la proposition
   liée à la révision. L'édition passe par le SceneEditor et un vrai World qui vérifie
   que le collider correspond au modèle. Une proposition périmée ne modifie rien.
2. Pendant le tour, le harnais demande un rejeu lié à la révision et à
   son empreinte. Il reçoit et vérifie le reçu avant de poursuivre.
   Sur deux Worlds Rapier isolés, le capteur est observé au tick 22. L'hôte
   reconstruit le cas traité avec une trajectoire bornée à partir du tick
   observé ; le témoin reste fermé. Les deux traces concordent jusqu'au
   déclenchement. La bouée franchit le passage au tick 86 dans le cas traité
   et ne franchit pas dans le témoin. Chromium représente **les octets de
   l'artefact du tour**, dans deux dimensions de canvas. Le lecteur hors
   ligne affiche le même identifiant de reçu. Avec `--sensor-miss`, le capteur
   décalé ne déclenche rien : les deux portes restent fermées.
3. À partir de la face physique de la porte, l'hôte compare deux intégrations
   hydrostatiques bornées. Dans ce cas, le point milieu donne 3 267,65 N nets
   contre 3 287,92 N pour l'intégration de la partie mouillée. L'oracle
   indépendant retrouve le second résultat. Le contrôle négatif est réellement
   refusé par le harnais, et les vérifications du monde courant/du tick restent
   valides. Une force nette négative issue de deux pressions valides est
   différente d'une pression négative sur une face.
4. Le host conserve l'hypothèse comme **proposition**, puis attache les deux
   rapports dans Obrain avec leurs relations typées `TESTS`, `MEASURED` et
   `CONTROL`. Après checkpoint, un second processus rouvre la base en
   lecture seule. La relecture vérifie les **octets JSON originaux des
   rapports**, et non un réencodage de leurs flottants.

Le témoin s'arrête sur le refus attendu de la cinquième requête. `done: true`
qualifie l'expérience ; `runStop: "refused"` est le vrai arrêt du harnais, pas
un succès fabriqué du cinquième appel.

## Limites

Ce n'est pas une intégration dans le canvas d'Atelier, ni un LLM vivant. La
seule édition est une porte avec un comportement prédéfini. Le comportement
est vérifié par des replays isolés, pas par l'édition d'une trajectoire en plein tick.
L'eau est une surface visuelle : la pression mesurée est hydrostatique et n'est
pas injectée comme dynamique des fluides. Les variantes sont des lois
autorisées, pas du code arbitraire compilé et promu en production.

Versions des dépendances verrouillées : this-3d `5149d4f0`, this-harness
`9362a7d3`, Obrain `46417f4`. La recette navigateur a été vérifiée sur
Chromium 158 et SwiftShader ; pas de claim WebKit, GPU matériel ou iPhone.
