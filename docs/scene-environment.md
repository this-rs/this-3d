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
Un bloc present active l'effet (`{}` = valeurs par defaut). Ordre d'execution :
`ssao` (GTAO), `dof` (Bokeh), `bloom` (UnrealBloom), `motionBlur`
(AfterimagePass : persistance, pas un vrai flou de vitesse), tone mapping
(OutputPass), puis une passe d'affinage : `outline` (contour Sobel sur la
luminance), `grading`, `vignette`, `grain`. Bornes : voir le validateur.

Avec une passe, l'image est dessinee dans une cible lineaire a quatre
echantillons par pixel ; sans passe, directement sur le canvas, sauf s'il y a un
brouillard ou un voile, qui se melangent en lumiere. Le fond, les tonalites et les
bords lisses sont les memes dans les deux cas.

Chaque champ de `environment` et de `post` a sa scene temoin, sa formule quand
il y en a une, son repli et un defaut controle : voir
[render-contract.md](render-contract.md#what-a-scene-adds).

## Lumieres
- `spot` : `position`, `direction`, `angle` (demi-cone, degres, 1-90),
  `penumbra` 0-1, `distance`, `decay`, `color`, `intensity`.
- `hemisphere` : `skyColor`, `groundColor`, `intensity`.
- `directional` + `castsShadow` : `shadow {mapSize (puissance de 2, 256-4096),
  softness 0-16, bias, cascades 1-4, caustics}`. `cascades` > 1 est valide mais
  Three rend une seule carte d'ombre. `caustics: true` fait passer la lumiere de
  cette lampe a travers les corps clairs qui portent une ombre : voir
  [clear-bodies.md](clear-bodies.md).

Limite totale inchangee : 16 lumieres, une seule ombre directionnelle.

## Rust tracer
The tracer renders `environment`, every kind of light and the `caustics` of the
`shadow` block. It validates `post` and the rest of that block without rendering
them, and reports each one present in a scene through `unrendered()`; see
[scene-materials.md](scene-materials.md#accepted-but-not-rendered). Its WebGL path
(`Backend::RustGpu`) has one background, no fog and no tones, and reports those too.
