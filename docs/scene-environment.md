# Scene v2 : atmosphere, lumieres et post-traitement

Blocs racine optionnels de `SceneV2`. Un champ absent garde le comportement
anterieur. Valides par `web/src/scene-environment-schema.js` (via
`validateSceneV2`) et par `crates/optics/src/environment.rs`, avec les memes
bornes. Les refus portent un chemin (`post.bloom.strength: invalid value`).

## `environment`
| Champ | Valeurs |
|---|---|
| `sky.mode` | `gradient` (defaut), `procedural` (le soleil et l'air : Preetham, avec quelques nuages), `color` (utilise `zenith`) |
| `sky.zenith/horizon/ground` | couleurs ; `sunDirection` vec3 non nul ; `sunIntensity` 0-100 ; `turbidity` 1-20 (procedural seulement) |
| `fog.mode` | `none`, `linear` (`near`<`far`), `exp`, `exp2`, `height` (`density` 0-10, `heightFalloff` 0-10) |
| `exposure` | 0.1-4 (`toneMappingExposure`) |
| `toneMapping` | `none linear reinhard aces neutral agx` |
| `environmentLighting` | `intensity` 0-10, `source` `sky` (exige `sky`) ou `none` |

Tout ce bloc est dessine par Three et par le traceur Rust, a un octet pres :
voir [same-picture.md](same-picture.md#air).

- **Ciel.** Calcule a chaque pixel pour la direction du regard, par le meme calcul
  des deux cotes (`web/src/sky.js`, `crates/optics/src/air.rs`), quelle que soit la
  version de Three. Il n'a pas de taille : rien a deplacer avec la camera.
- **Lumiere du ciel** (`source: 'sky'`). Reflets et lumiere diffuse viennent du ciel
  tout autour. Le disque du soleil d'un ciel `procedural` devient une lampe
  directionnelle (`sun` dans la scene), sans ombre. Three exige un renderer pour
  cela (montage), pas `buildSceneV2` seul ; apres une perte de contexte, elle est
  refaite.
- **Brouillard.** Melange a la lumiere, avant les tonalites, avec ou sans passe de
  finition. Il n'atteint pas le fond. `exp` et `height` sont dessines comme `exp2`,
  des deux cotes (`heightFalloff` est valide, sans effet).
- **Tonalites.** `exposure` n'agit qu'avec un `toneMapping`. Le fond vide passe par
  l'exposition et les tonalites comme le reste.

## `post`
Un bloc present active l'effet (`{}` = valeurs par defaut). Dans cet ordre, sur la
lumiere : `ssao`, `dof`, `bloom`, `motionBlur` ; puis les tonalites ; puis, sur les
couleurs de l'ecran : `outline`, `grading`, `vignette`, `grain`. Bornes : voir le
validateur.

| Champ | Ce qu'il fait |
|---|---|
| `ssao` | ombre ce qui est cache du ciel par ce qui est a moins de `radius` metres, d'apres ce que l'image en montre ; `samples` places regardees par pixel, le grain est lisse ensuite |
| `dof` | net a `focus` metres, de plus en plus flou de part et d'autre : la moyenne de 41 places autour du pixel, jusqu'a `maxBlur` de la largeur de l'image |
| `bloom` | ce qui est plus clair que `threshold` se repand, sur cinq images de plus en plus petites |
| `motionBlur` | ce qui etait la s'efface peu a peu : une trainee, pas un vrai flou de vitesse |
| `outline` | un contour de `width` pixels la ou la luminance de l'ecran saute, de la couleur donnee |
| `grain` | un tirage par pixel et par 240e de seconde, le meme sur toutes les machines |

Ce sont nos propres passes (`web/src/finish-shader.js`), les memes quelle que soit la
version de Three, et le traceur Rust suit la meme loi (`crates/optics/src/finish.rs`) :
voir [same-picture.md](same-picture.md#what-comes-after).

Avec une passe, l'image est dessinee dans une cible lineaire a quatre
echantillons par pixel ; sans passe, directement sur le canvas, sauf s'il y a un
brouillard ou un voile, qui se melangent en lumiere. Le fond, les tonalites et les
bords lisses sont les memes dans les deux cas. `mountSceneV2(..., {samples: 1})`
regarde une seule place par pixel, comme le traceur par defaut.

Chaque champ de `environment` et de `post` a sa scene temoin, sa formule quand
il y en a une, son repli et un defaut controle : voir
[render-contract.md](render-contract.md#what-a-scene-adds).

## Lumieres
- `spot` : `position`, `direction`, `angle` (demi-cone, degres, 1-90),
  `penumbra` 0-1, `distance`, `decay`, `color`, `intensity`.
- `hemisphere` : `skyColor`, `groundColor`, `intensity`.
- `directional` + `castsShadow` : `shadow {mapSize (puissance de 2, 256-4096),
  softness 0-16, bias, cascades 1-4, caustics}`. Les ombres tombent dans une boite
  autour de l'origine, `shadowExtent` metres de chaque cote en travers de la lumiere
  (8 par defaut) et quatre fois autant plus 10 le long, au-dessus comme au-dessous.
  `softness` etale leur bord sur autant de parts d'une carte de `mapSize` (1024 sans
  precision) : la meme largeur quelle que soit la qualite du rendu, et le meme bord dans
  le traceur Rust. Voir [same-picture.md](same-picture.md#the-shadow-of-the-lamp).
  `cascades` > 1 est valide mais Three rend une seule carte d'ombre. `caustics: true` fait passer la lumiere de
  cette lampe a travers les corps clairs qui portent une ombre : voir
  [clear-bodies.md](clear-bodies.md).

Limite totale inchangee : 16 lumieres, une seule ombre directionnelle.

## Rust tracer
The tracer renders `environment`, `post`, every kind of light and the `shadow` block, whose
`bias` and `cascades` are settings of a map that it has none of. What it leaves out of a
scene it reports through `unrendered()`; see
[scene-materials.md](scene-materials.md#accepted-but-not-rendered). Its WebGL path
(`Backend::RustGpu`) renders the same, but for the `caustics`, which it refuses.
