# Laboratoire desktop This 3D

Un banc d’essai local de scénarios pour agents. Il utilise la physique Rapier et
le pas fixe 60 Hz de `@this-rs/3d`, `SceneMotion` pour interpoler les poses
à l’écran et Three.js 0.187.0 pour le rendu. Aucun compte, secret, service ou LLM
n’est nécessaire.

## Lancer sur macOS

Prérequis : Node.js 22.12 ou plus récent, npm, Rust stable (via rustup) et les
outils en ligne de commande Xcode. Depuis la racine du dépôt :

```sh
cd lab && npm run desktop
```

Le premier lancement installe les dépendances npm et Cargo manquantes : cette
préparation peut nécessiter Internet. Le script construit le front puis le
binaire, séquentiellement, avec `nice -n 10` et au maximum quatre jobs Cargo.
Ensuite la fenêtre Tauri 2 sert les fichiers embarqués : ni serveur local,
ni API réseau, ni CDN. Fermez la fenêtre ou faites ⌘Q pour quitter.
Le lanceur resynchronise l’installation npm si le contenu empaqueté de
`../web` ou les manifestes de `lab/` ont changé, même sans changement de
version. Il privilégie le cache npm ; la préparation peut encore nécessiter
Internet si une dépendance verrouillée manque du cache. La fenêtre déjà
construite n’utilise pas npm ni le réseau.

## Scènes et commandes

- **Aller au repère** : avancer jusqu’à la cible.
- **Contourner le U** : trouver un chemin par l’ouverture plutôt que foncer dans
  les parois. L’agent de référence utilise des points de passage.
- **Relief** : franchir deux marches (0,10 m puis 0,20 m de hauteur) et la rampe.
- **Passage partagé** : quatre acteurs échangent de côté dans un couloir étroit.

**Balle dans l’enclos** n’est pas incluse. Dans l’essai de poussée avec
`attachActorAtFeet`, `makeBall` et `advanceFrame`, la balle n’a pas bougé
horizontalement après 180 pas. Un réglage interne de Rapier permettait de la
déplacer mais ne fait pas partie de l’API publique utilisée par le laboratoire.

Choisissez une scène et un acteur. Glissez dans la vue 3D pour tourner,
glissez avec le bouton droit pour déplacer la caméra en orbite libre et
utilisez la molette ou +/− pour zoomer. ⌖ recadre la vue. La caméra peut
suivre un acteur. Pilotez avec les flèches, ZQSD ou WASD (axes du monde,
indépendants de la caméra) ; cliquez dans la vue si un sélecteur conserve
le focus. Les autres acteurs suivent leurs cibles. Sélectionnez **Tous
les acteurs scriptés** pour exécuter le scénario de référence.

Le laboratoire peut être mis en pause, avancé d’un pas ou joué à une autre
vitesse. La remise à zéro ouvre un essai neuf. Les trajectoires peuvent être
masquées. La durée affichée est le temps **simulé** (`pas / 60`), indépendant
de la vitesse de lecture. La réussite est mesurée par l’arrivée aux objectifs
de la scène ; dépasser la limite de pas sans les atteindre donne un échec.

## Interface JSON pour un futur agent

Le module local `src/simulation.js` expose `createSimulation(scene)`. Le
programme hôte appelle les deux méthodes suivantes, sans HTTP, sans IPC et
sans modèle de langage :

- `observe()` rend un objet JSON : `sceneId`, `tick`, `seconds`,
  `maxSteps`, `status` (`running`, `success` ou `failure`), la géométrie
  des obstacles et les acteurs. Pour chaque acteur, `position: {x,y,z}`
  est le **centre de la capsule** en mètres (Y vers le haut) ; `yaw` est en
  radians. Sont aussi exposés `id`, `radius`, `waypoint`, `goal`,
  `grounded`, `blocked` et `reached`. Les positions des cibles sont au sol.
- `act({tick, actorId, move: [x,z]})` commande un acteur pendant exactement
  un pas de 1/60 s et laisse les autres à leur script. Le vecteur est dans
  les axes du monde et sa norme doit être ≤ 1 : `[0,0]` n’avance pas,
  `[1,0]` avance à pleine vitesse vers +X. `act({tick})` laisse tous les
  acteurs à leur script. La réponse est la nouvelle observation. Un tick
  obsolète, une action hors contrat ou un essai terminé provoque une erreur
  sans avancer l’essai.

```js
import {SCENES} from './src/scenes.js';
import {createSimulation, replaySimulation} from './src/simulation.js';

const scene = SCENES[0];
const sim = await createSimulation(scene);
try {
  const {tick, actors} = sim.observe();
  sim.act({tick, actorId: actors[0].id, move: [1, 0]});
  const checkpoint = JSON.parse(JSON.stringify(sim.checkpoint()));
  const restored = await createSimulation(scene, checkpoint);

  const journal = JSON.parse(JSON.stringify(sim.journal()));
  try {
    const replay = await replaySimulation(scene, journal);
    replay.dispose();
  } finally {
    restored.dispose();
  }
} finally {
  sim.dispose();
}
```

**Figer** mémorise le monde au pas courant sans interrompre la lecture.
**Restaurer** revient à ce pas, en pause. **Rejouer** repart du pas zéro et
applique les déplacements enregistrés, pas de nouvelles décisions. L’interface
garde en mémoire un état figé et le dernier journal à rejouer par scène ; rien
n’est écrit sur disque. Un journal `this.3d.lab.journal/2` contient
`{format, sceneId, sceneSignature, frames}` : chaque frame contient `{tick, commands}`,
avec les commandes résolues `{id, dx, dy, dz}` (mètres par pas), dans l’ordre des
acteurs de la scène. L’instantané `this.3d.lab.checkpoint/2` inclut la même
signature, les octets Rapier, l’état des acteurs, l’historique des poses et
le préfixe du journal. Un même identifiant de scène ne suffit pas : modifier
un mur ou un objectif invalide la sauvegarde et le rejeu avant de créer
le monde physique. Les anciens formats non liés à une définition sont refusés.

Ce sont des données locales de confiance pour le même build du moteur.
La signature est une identité JSON, pas une authentification ni une garantie
de reproductibilité binaire entre plateformes et versions. `observe()` est
un diagnostic global pour l’hôte : il révèle toute la géométrie et tous les
acteurs. Ce n’est ni la perception limitée d’un personnage, ni le contrat
d’intention de `World`, ni une intégration LLM ou mémoire.

## Vérification

```sh
# Dans lab/ : scènes et reproductibilité, sans fenêtre
npm ci
npm test

# Dans web/ : non-régression du moteur et de l’adaptateur WASM
npm ci
rustup target add wasm32-unknown-unknown
nice -n 10 npm test
```
