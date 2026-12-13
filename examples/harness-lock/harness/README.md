# Écluse : harnais Rust à transport scripté

Le binaire appelle le vrai `this_harness::Harness` au commit épinglé, sans modèle,
clé ou réseau de production. Il annonce cinq appels via stdout NDJSON et attend
les réponses du parent sur stdin. Le transport vérifie la présence de chaque
résultat dans le vrai transcript du tour avant d'émettre l'appel suivant. Le seul
effet déclaré d'écriture est le commit de la proposition de la fixture.

- Requête : `{id,tool,args}`, avec les IDs entiers 1, 2, 3, 4, 5.
- Réponse : `{id,ok,result?,error?}` avec le même ID. Le cinquième appel doit
  être un vrai refus `negative-side-force`. Un refus de preview, commit ou
  rejeu ou comparaison positive, y compris un ticket périmé, termine le binaire en erreur.
- Succès : `{done:true,transport:"scripted",harnessCommit,requests:5,revision:1,replay,negativeRefused:true,negativeReason:"negative-side-force",runStop:"refused",turns}`.
  Absence de succès et code non nul à toute erreur.

Chaque ligne est bornée à 64 Kio, saut de ligne compris. Un travailleur stdio
distinct évite que l'attente de l'hôte bloque les délais coopératifs du harnais.
Le parent doit tout de même contrôler la durée du processus et ne jamais
réutiliser une session interrompue. Le harnais n'a aucun outil de fichier, shell
ou réseau. Il ne valide pas lui-même les mesures physiques ou la persistance :
il vérifie uniquement le contrat de réponse et les événements observés.

`done:true` indique que la **recette** a réussi. Le véritable arrêt du run
reste `Stop::Refused("negative-side-force")`, confirmé par ses événements et
exposé comme `runStop:"refused"`; aucune action négative n'est dite réussie.

Pour vérifier le pont sans les autres composants :
`cargo build --locked`, puis
`python3 check-stdio.py target/debug/lock-harness-fixture`.
Ce contrôle pilote des réponses synthétiques et ne teste ni la scène ni Obrain.
