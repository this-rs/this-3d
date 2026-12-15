// Three realisation of scene v2 `environment` and the extra light kinds.
// Every function accepts an absent block and then changes nothing.
import {
  ACESFilmicToneMapping, AgXToneMapping, Color, DataTexture, EquirectangularReflectionMapping, Fog, FogExp2,
  HemisphereLight, LinearToneMapping, NeutralToneMapping, NoToneMapping, PMREMGenerator, ReinhardToneMapping,
  RGBAFormat, SpotLight,  Scene, FloatType, LinearFilter, Vector3,
} from 'three';
import {Sky} from 'three/addons/objects/Sky.js';

const DEG = Math.PI / 180;
const toColor = v => Array.isArray(v) ? new Color(...v) : new Color(v?.startsWith('#') ? v : '#' + (v ?? 'ffffff'));
const TONE = {none: NoToneMapping, linear: LinearToneMapping, reinhard: ReinhardToneMapping,
  aces: ACESFilmicToneMapping, neutral: NeutralToneMapping, agx: AgXToneMapping};

export const DEFAULT_CLEAR = 0x101827;

// Renderer-level settings. Defaults reproduce the historical renderer state.
export function rendererSettings(env) {
  return {toneMapping: TONE[env?.toneMapping ?? 'none'], exposure: env?.exposure ?? 1};
}

// Vertical equirect gradient: ground below the horizon, zenith above.
function gradientTexture(sky) {
  const rows = 64, data = new Float32Array(rows * 4);
  const zenith = toColor(sky.zenith ?? '#101827'), horizon = toColor(sky.horizon ?? '#101827');
  const ground = toColor(sky.ground ?? sky.horizon ?? '#101827'), c = new Color();
  for (let y = 0; y < rows; y++) {
    const lat = (y + .5) / rows * 2 - 1; // row 0 is the bottom of the sphere
    if (lat >= 0) c.copy(horizon).lerp(zenith, Math.pow(lat, .6));
    else c.copy(horizon).lerp(ground, Math.pow(-lat, .4));
    data.set([c.r, c.g, c.b, 1], 4 * y);
  }
  const tex = new DataTexture(data, 1, rows, RGBAFormat, FloatType);
  tex.mapping = EquirectangularReflectionMapping;
  tex.magFilter = tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function procedural(sky, camera) {
  const mesh = new Sky(), u = mesh.material.uniforms;
  u.turbidity.value = sky.turbidity ?? 2;
  u.sunPosition.value.fromArray(sky.sunDirection ?? [0, .5, -1]).normalize();
  u.rayleigh.value = Math.max(.1, (sky.sunIntensity ?? 1) * 1.0);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  mesh.scale.setScalar(Math.max(10, (camera?.far ?? 100) * .45));
  return mesh;
}

// Applies background, fog and light strength to `scene`. Returns disposal and
// the optional procedural sky mesh used for environment lighting.
export function applyEnvironment(scene, env, camera) {
  const owned = [];
  let skyMesh = null;
  if (env?.sky) {
    const sky = env.sky, mode = sky.mode ?? 'gradient';
    if (mode === 'color') scene.background = toColor(sky.zenith ?? '#101827');
    else if (mode === 'gradient') {
      const tex = gradientTexture(sky);
      scene.background = tex;owned.push(tex);
      if (sky.sunDirection) scene.userData.sunDirection = new Vector3(...sky.sunDirection).normalize().toArray();
    } else {
      skyMesh = procedural(sky, camera);
      scene.add(skyMesh);owned.push(skyMesh.geometry, skyMesh.material);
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

// Bakes the sky into scene.environment. Needs a renderer, so mounts only.
export function bakeSkyEnvironment(renderer, scene, env, skyMesh) {
  if (env?.environmentLighting?.source !== 'sky' || !env.sky) return {dispose() {}};
  const pmrem = new PMREMGenerator(renderer);
  let target;
  if (skyMesh) {
    const temp = new Scene();
    const clone = skyMesh.clone();clone.scale.setScalar(100);temp.add(clone);
    target = pmrem.fromScene(temp);
  } else if (scene.background?.isTexture) target = pmrem.fromEquirectangular(scene.background);
  else {
    const temp = new Scene();temp.background = scene.background;
    target = pmrem.fromScene(temp);
  }
  scene.environment = target.texture;
  pmrem.dispose();
  return {dispose() {if (scene.environment === target.texture) scene.environment = null;target.dispose();}};
}

// Keep the sky dome centred on the camera so it never clips against `far`.
export function followCamera(skyMesh, camera) {
  if (!skyMesh) return;
  skyMesh.position.copy(camera.position);
  skyMesh.scale.setScalar(Math.max(10, camera.far * .45));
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

export function applyDirectionalShadow(light, shadow) {
  if (!shadow) return;
  if (shadow.mapSize) light.shadow.mapSize.set(shadow.mapSize, shadow.mapSize);
  if (shadow.softness !== undefined) light.shadow.radius = shadow.softness;
  if (shadow.bias !== undefined) light.shadow.bias = shadow.bias;
}
