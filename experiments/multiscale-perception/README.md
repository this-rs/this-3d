# Témoin expérimental de perception multi-échelle

Ce témoin empilé sur le contrat d'observation inverse (#496) ne change pas le moteur, ses API, ses dépendances et workflows existants. Il utilise la cinématique native du dépôt en cours et le solveur natif This épinglé à `5c0be16368eefbdc3a93372a1c806121bfb79d2e`.

## Ce qui est mesuré

Une scène volontairement synthétique : un carré plan éclairé avec une loi radiométrique **linéaire déclarée**, projeté avec trois caméras virtuelles calibrées, trois positions temporelles et un éclairage indépendant réservé à la qualification. Les écarts ne proviennent d'aucune donnée de caméra humaine.

- 12 observations, chacune représentée par quatre niveaux de cellules 64, 32, 16 et 8 px. Chaque cellule garde moyenne, variance et fraction de pixels au premier plan, avec unités et incertitude déclarée. Le test vérifie la conservation de la luminance moyenne entre niveaux.
- Le centre observé est dérivé des pixels rasterisés. Deux vues fournissent une hypothèse métrique via `reconstruct` ; la troisième, tenue à l'écart, en contrôle la reprojection. Une seule vue est refusée. Le résultat de référence montre un résidu de 0,1333 px, mais une erreur de profondeur de 57,14 mm à 2 m : petite erreur image n'implique pas profondeur exacte. La vitesse mesurée 0,42857 m/s est à comparer à 0,4 m/s de l'oracle, pas présentée comme une loi physique qualifiée.
- Trois hypothèses de réflectance et d'éclairage ont le même produit radiométrique 0,2. Le solveur les laisse **ouvertes** sur la première observation ; un nouvel éclairage de valeur contrôlée 0,75 élimine deux alternatives, et l'hypothèse compatible reçoit une preuve RUP rejouée. Une quatrième, incompatible dès la première observation, est refusée. La masse et les forces causales restent indéterminées : une trajectoire ne les identifie pas.
- Les reçus contiennent données, provenance, scope, observables et verdicts. Le mode `replay` lit exclusivement cinq nombres bornés sur stdin et recalcule les contraintes, sans exécuter de contenu externe.

## Reproduire

Disposer d'une copie publique du dépôt This au commit exact indiqué et de Rust stable, puis :

```sh
sh experiments/multiscale-perception/run.sh /path/to/this-public-checkout /tmp/perception-receipt
```

Le script exporte les deux sources Git dans un répertoire temporaire (aucune modification du workspace), omet seulement la dépendance de manifeste Harness désactivée et verrouille les dépendances de compilation. Tous les fichiers Rust du solveur et de la cinématique sont inchangés. Le fichier `source.txt` identifie les deux arbres utilisés ; le fichier `test.log` donne le verdict des tests, `witness.json` les observations et reçus.

Une qualification séparée a conservé et relu le même schéma à travers Obrain dans un nouveau graphe synthétique, avec 69 nœuds, 68 relations et 48 vecteurs digest-vérifiés. Le rejeu des quatre hypothèses après réouverture a conservé les verdicts. Cette CI couvre uniquement le témoin natif, pas le transport Obrain : le dépôt ne dépend pas d'un artefact de laboratoire privé.

## Limites

Ce n'est ni un moteur de vision, ni une identification d'objets, ni une reconstruction monoculaire, ni une calibration optique réelle ou une simulation BRDF. Les hypothèses candidates et le modèle synthétique sont déclarés dans le fixture ; aucune recherche arbitraire ou apprentissage général n'est démontré. Les seuils de mesure ne sont pas un certificat d'un dispositif réel. Aucun flux caméra, aucune image privée, aucune animation ou intégration Iris n'est inclus. Pas de modification de #496.
