// Three realisation of scene v2 `environment` and the extra light kinds.
// Every function accepts an absent block and then changes nothing.
import {
  ACESFilmicToneMapping, AgXToneMapping, Color, DirectionalLight, Fog, FogExp2, HemisphereLight, LinearToneMapping,
  NeutralToneMapping, NoToneMapping, PMREMGenerator, ReinhardToneMapping, Scene, SpotLight, Vector3,
} from 'three';
import {createSky, skyOf, sunLamp} from './sky.js';
import {toneCurve} from './tone-curve.js';

const DEG = Math.PI / 180;
const toColor = v => Array.isArray(v) ? new Color(...v) : new Color(v?.startsWith('#') ? v : '#' + (v ?? 'ffffff'));
const TONE = {none: NoToneMapping, linear: LinearToneMapping, reinhard: ReinhardToneMapping,
  aces: ACESFilmicToneMapping, neutral: NeutralToneMapping, agx: AgXToneMapping};

export const DEFAULT_CLEAR = 0x101827;

// Renderer-level settings. Defaults reproduce the historical renderer state.
export function rendererSettings(env) {
  return {toneMapping: TONE[env?.toneMapping ?? 'none'], exposure: env?.exposure ?? 1};
}

// Applies background, fog and light strength to `scene`. Returns disposal and
// what draws a sky that is not of one colour.
export function applyEnvironment(scene, env) {
  const owned = [];
  let skyMesh = null;
  if (env?.sky) {
    const sky = skyOf(env.sky);
    if (!sky) scene.background = toColor(env.sky.zenith ?? '#101827');
    else {
      skyMesh = createSky(sky);
      scene.add(skyMesh);owned.push(skyMesh.geometry, skyMesh.material);
      if (!sky.day && env.sky.sunDirection) scene.userData.sunDirection = new Vector3(...env.sky.sunDirection).normalize().toArray();
      const lamp = env.environmentLighting?.source === 'sky' && sunLamp(sky);
      if (lamp) {
        // The disc of the sun is a lamp: no map of the sky holds one so small and so bright.
        const light = new DirectionalLight(new Color(...lamp.power), env.environmentLighting.intensity ?? 1);
        light.position.fromArray(lamp.toward);light.name = 'sun';scene.add(light);
      }
    }
  }
  const fog = env?.fog;
  if (fog && fog.mode !== 'none' && fog.mode !== undefined) {
    const color = toColor(fog.color ?? '#9aa7bd');
    if (fog.mode === 'linear') scene.fog = new Fog(color, fog.near ?? 1, fog.far ?? 100);
    // Three has no true exponential or height fog: exp shares exp2's density
    // (equal attenuation at 1/density); height uses the exp2 base density.
    else scene.fog = new FogExp2(color, fog.density ?? .02);
  }
  if (env?.environmentLighting?.intensity !== undefined) scene.environmentIntensity = env.environmentLighting.intensity;
  return {skyMesh, dispose() {for (const o of owned) o.dispose?.();}};
}

// Bakes the sky into scene.environment, without the disc of its sun. Needs a renderer, so mounts only.
export function bakeSkyEnvironment(renderer, scene, env) {
  if (env?.environmentLighting?.source !== 'sky' || !env.sky) return {dispose() {}};
  const pmrem = new PMREMGenerator(renderer), temp = new Scene(), sky = skyOf(env.sky), dome = sky && createSky(sky, 0);
  if (dome) temp.add(dome);else temp.background = scene.background;
  const target = pmrem.fromScene(temp);
  dome?.geometry.dispose();dome?.material.dispose();
  scene.environment = target.texture;
  pmrem.dispose();
  return {dispose() {if (scene.environment === target.texture) scene.environment = null;target.dispose();}};
}

/** An empty background as the screen shows it, when no shader takes it through the exposure and the tones of the scene. */
export function shownBackground(env, color) {
  const [r, g, b] = toneCurve(env, color.toArray()).map(v => Math.min(1, Math.max(0, v)));
  return new Color(r, g, b);
}

export function extraLight(l) {
  const intensity = l.intensity ?? 1;
  if (l.kind === 'hemisphere') {
    const light = new HemisphereLight(toColor(l.skyColor ?? '#ffffff'), toColor(l.groundColor ?? '#444444'), intensity);
    return light;
  }
  const light = new SpotLight(toColor(l.color), intensity, l.distance ?? 0, (l.angle ?? 45) * DEG, l.penumbra ?? 0, l.decay ?? 2);
  light.position.fromArray(l.position ?? [0, 3, 0]);
  light.target.position.copy(light.position).add(new Vector3(...l.direction));
  return light;
}

/**
 * A softness is how many parts of the map that the document asks for, or of one of 1,024 a side, the edge is mixed over each way:
 * as many metres whatever map is drawn. `light.userData.soft` is that, for `softenShadow` and for the rays of a page.
 */
export function applyDirectionalShadow(light, shadow, extent = 8) {
  if (!shadow) return;
  const parts = shadow.mapSize ?? 1024;
  if (shadow.mapSize) light.shadow.mapSize.set(parts, parts);
  if (shadow.softness !== undefined) light.shadow.radius = shadow.softness * light.shadow.mapSize.x / parts;
  // Where the light of clear bodies is gathered its edge is sharp.
  if (shadow.softness > 0 && !shadow.caustics) { light.userData.soft = shadow.softness * 2 * extent / parts; light.shadow.normalBias = 0; }
  // It is a share of the depth that the map had from the lamp on, half of what it has.
  if (shadow.bias !== undefined) light.shadow.bias = shadow.bias / 2;
}
