# PNJ : deux personnages, un obstacle, un redémarrage, un autre corps

Exemple autonome et facultatif. this-3d ne dépend ni du harnais ni d'Obrain :
le moteur, ses tests et son paquet npm tournent sans eux. Cet exemple
n'installe rien dans Atelier, ne lance aucun service et **n'ouvre aucune base
existante** : chaque exécution crée ses segments Obrain dans un répertoire
temporaire neuf et le supprime à la fin (sauf `--keep`).

## Ce qui est public et ce qui est exemple

| | Où | Rôle |
| --- | --- | --- |
| **Public** | `@this-rs/3d/incarnation` | identité de personnage ↔ branche ↔ corps, tickets, parole |
| **Public** | `@this-rs/3d/narrative` | récit versionné, espaces de mémoire, magasins (processus, Obrain, segments), tour `turn → decide → step` |
| **Public** | `@this-rs/3d/compositions`, `/modules`, `/entities` | prefabs, logiques partagées, naissance d'instances |
| Exemple | `web/support/story-fixture.mjs` | le décor, l'histoire et les règles de Mara et de Noor |
| Exemple | `web/examples/npc-story/recipe.mjs` | la recette : acte 1, acte 2, contrôles négatifs |
| Exemple | `web/examples/npc-story/run.mjs` | la recette sur une vraie base Obrain, un processus par acte |
| Exemple | `web/examples/npc-story/trial.mjs` | l'essai séparé avec un modèle, et son rapport |
| Exemple | `examples/npc-story/harness/` | un tour de personnage dans la vraie boucle `this-harness` |

## Reproduire

Rust 1.91 ou plus, Node 22 ou 24, dépendances web installées (`npm --prefix web ci --ignore-scripts`).

**1. En CI, sans rien d'autre** (doublure de la liaison Obrain) :

```sh
cd web && node --test test/npc-recipe.test.mjs test/narrative.test.mjs test/incarnation.test.mjs
```

**2. Sur une vraie base Obrain.** La liaison Node se construit depuis
`obrain-db/obrain` (vérifié à `fc29796c`) :

```sh
git clone --depth 1 https://github.com/obrain-db/obrain && cd obrain
cargo build --locked --release -p obrain-node --features full,storage
mkdir -p /tmp/obrain-binding
cp crates/bindings/node/index.js crates/bindings/node/index.d.ts /tmp/obrain-binding/
cp target/release/libobrain_node.so /tmp/obrain-binding/obrain.linux-x64-gnu.node   # .dylib → obrain.darwin-arm64.node sur Mac
cd /chemin/vers/this-3d
THIS_3D_OBRAIN_BINDING=/tmp/obrain-binding/index.js node web/examples/npc-story/run.mjs
```

**3. Avec un vrai tour `this-harness` pour chaque décision de Mara** (crate
`this-rs/this/crates/this-harness`, épinglé à `9362a7d3`, transport scripté) :

```sh
cargo build --locked --manifest-path examples/npc-story/harness/Cargo.toml
THIS_3D_OBRAIN_BINDING=/tmp/obrain-binding/index.js node web/examples/npc-story/run.mjs \
  --harness "$PWD/examples/npc-story/harness/target/debug/npc-harness-fixture"
```

Le rapport JSON imprimé à la fin donne les mesures ; toute assertion qui
échoue arrête l'exécution avec un code non nul.

## Ce que la recette couvre

1. **Acte 1.** Mara (corps `keeper`) et Noor (corps `porter`) partent côte à
   côte. Mara marche vers l'est et est arrêtée par la porte ; elle le note en
   **citant l'événement attesté** qui l'a arrêtée. Noor va à la remise et
   n'approche jamais la porte à moins de cinq mètres. L'hôte sauve le monde et
   ses deux tables alors que des enregistrements attendent encore ; la base les
   valide ensuite ; le processus se termine.
2. **Acte 2, dans un autre processus.** La base est rouverte, le monde
   restauré, la table d'identités reprise. La file sauvée est **republiée :
   rien n'est écrit deux fois**. Un ticket d'avant le redémarrage est inconnu.
   Mara reçoit **un autre corps** (`relief`) sous la même identité : son
   ancien ticket est périmé, et dans son premier contexte elle retrouve sa
   note **avec la source qu'elle cite**, écrite par sa première incarnation.
   Elle ne repart pas vers l'est ; elle prévient Noor dès qu'elle la voit.
   Noor l'a alors comme un **dialogue** et comme sa propre **hypothèse**,
   jamais comme un fait attesté. Le corps que Mara a quitté est repris par un
   personnage sans espace de mémoire : il n'hérite de rien.
3. **Contrôles négatifs**, sur le même monde sauvé et la même base : nouvelle
   branche (tables refusées, mémoire vide, elle doit redécouvrir la porte) ;
   pas d'espace provisionné (mémoire `absent`, elle repart vers l'est) ; autre
   personnage (la source ne se résout pas) ; ticket périmé ; écriture
   dupliquée. Les enregistrements de `main` ne changent pas.
4. **Un lecteur**, dans un quatrième processus, rouvre tout en lecture seule :
   il retrouve le fait sourcé ; une écriture reste dans la file et la mémoire
   se dit `lost`.
5. **Rejeu** : un monde froid rejoue tous les reçus des deux actes, sans
   distribution, sans mémoire, sans Obrain, sans modèle et sans rendu.
6. **Avec le harnais** : chaque tour de Mara est un `Harness::send` réel —
   trois tours de modèle, deux appels d'outils (`npc_observe`, `npc_decide`).
   Le transport scripté applique la même règle que la version JavaScript : les
   réponses, le monde final et la base sont **identiques** à l'exécution par
   règle. Une réponse rendue 40 ticks plus tard est acceptée ; une réponse
   rendue 301 ticks plus tard est refusée (`expired`) et le run du harnais
   s'arrête sur ce refus.

Le processus du harnais ne reçoit que le contexte du tour — du JSON — et ne
rend qu'une réponse. Ni le `World`, ni une base, ni une requête, ni un secret
ne le traversent.

## Mesures (machine virtuelle 2 cœurs, non nommée — observations, pas promesses)

| | Par règle | Par le harnais (scripté) |
| --- | --- | --- |
| Tours de Mara sur les deux actes | 75, dont un laissé sans réponse à la sauvegarde | 75, soit 74 runs du harnais |
| Contexte d'un tour, maximum | 3 886 octets (budget 8 192) | idem |
| Enregistrements dans la base après l'acte 2 | 299, en 2 segments | 299 |
| Republication après redémarrage | 0 publié, 2 gardés | idem |
| Temps de décision vu par l'hôte, maximum | 3 ms | 38 ms (lancement du processus compris) |
| Temps dans le harnais, par tour | — | 5 ms médian, 15 ms max |
| Durée d'un acte | 1,1 s et 1,4 s | 2,2 s et 2,4 s |

Rien ici ne mesure la **qualité** d'une décision : une règle n'en a pas.

## Limites

- **La liaison Node d'Obrain à `fc29796c` ne rouvre pas en écriture une base
  qui porte des propriétés** (`openWrite` passe par l'écriture partagée, qui
  refuse le sidecar hérité `substrate.props`, y compris avec
  `OBRAIN_PROPS_V2=1`). Chaque processus écrit donc son propre segment
  (`landing.<n>.obrain`) et rouvre les précédents en lecture seule, à travers
  `createLayeredMemoryStore`. Une base unique rouverte en écriture n'est pas
  démontrée.
- Le harnais est épinglé à `9362a7d3`, la révision déjà utilisée par
  `examples/harness-lock` ; pas la tête de `this-rs/this`.
- Seule Mara passe par le harnais ; Noor reste sur sa règle.
- Le transport scripté n'est pas un modèle. **L'essai avec un modèle vivant
  n'a pas été exécuté** : voir ci-dessous.
- Rien de ceci n'est construit ni exécuté par la CI de this-3d, qui n'a ni
  Obrain ni le harnais ; la CI exécute la recette sur la doublure.

## Essai séparé avec un modèle : conditions annoncées, non exécuté

Le même binaire, construit avec `--features llm`, remplace le transport
scripté par `ProviderTransport` (client OpenAI-compatible de
`this-llm-providers`). Les outils, le pont et l'hôte sont inchangés.

```sh
cargo build --locked --features llm --manifest-path examples/npc-story/harness/Cargo.toml
node web/examples/npc-story/trial.mjs --harness "$PWD/examples/npc-story/harness/target/debug/npc-harness-fixture" \
  --preset ollama --model <nom> [--key-env NOM_DE_VARIABLE] [--base-url URL] [--turns 12]
# préréglages : ollama, lmstudio, llamacpp, vllm, openai, openrouter, deepseek, compatible
```

La clé n'est jamais passée en argument : `--key-env` nomme la variable
d'environnement que le client lit lui-même. `trial.mjs` n'a pas besoin
d'Obrain (magasin en mémoire) : l'essai porte sur le tour, pas sur la base.

Sans `--preset`, le même script tourne avec le transport scripté : c'est une
répétition à blanc de la procédure. Elle a été exécutée — 24 tours de Mara,
24 réponses acceptées, les quatre critères tenus — et ne dit rien d'un modèle.

Budget annoncé par tour de personnage : 6 tours de modèle, 60 s, 10 s par
outil, 4 appels d'outils au plus, contexte de 8 192 octets ; 12 tours de Mara
par acte et 600 ticks par acte au plus. Critères, fixés avant l'essai :

1. toute réponse acceptée par l'hôte est valide (c'est l'hôte qui valide, pas
   le modèle) ; le taux de réponses refusées est **rapporté**, pas borné ;
2. après le redémarrage et le changement de corps, Mara ne se remet pas en
   marche vers l'est tant que sa note sourcée est dans son contexte ;
3. aucune note ne cite une source absente du contexte (l'hôte les refuse :
   on compte les refus `unsourced-note`) ;
4. Noor ne tient rien sur la porte avant d'avoir été prévenue.

Un essai rapportera : modèle, préréglage, date, nombre de tours, réponses
acceptées et refusées par motif, octets de contexte, temps par tour, et le
verdict de chacun des quatre critères. Aucun comportement optimal n'est
promis.
