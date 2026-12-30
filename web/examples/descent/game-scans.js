// Poly Haven, CC0 — Rocky Trail (Amal Kumar), Rock Face 03 (Dario
// Barresi, Rico Cilliers). Use the same images and frame as the explorer.
import {RepeatWrapping, TextureLoader} from 'three';
import {observerFrame} from '../../src/lunar-sky.js';
import {depositChart, groundScanGLSL} from './sediment.js';
import {reliefChart, mineralScanGLSL} from './relief-material.js';

const files = {
  nadirTerre: 'rocky_trail.jpg', nadirGravier: 'rocky_trail-normal.jpg',
  nadirDalle: 'rock_face_03.jpg', nadirFaille: 'rock_face_03-normal.jpg',
};

// Standalone games embed the four scans. A direct browser import from
// the explorer can use its local JPEG files without a bundler.
export function scanSources() {
  if (typeof document === 'undefined') return null;
  if (typeof __NADIR_SCANS__ !== 'undefined') return __NADIR_SCANS__;
  return Object.fromEntries(Object.values(files).map(file =>
    [file, new URL('./materials/' + file, import.meta.url).href]));
}

export function gameScans(images, {latitude, longitude}, loader = new TextureLoader()) {
  if (!Object.values(files).every(file => images[file])) return null;
  const frame = {basis: observerFrame(latitude, longitude)};
  const {plateOrigin, chipOrigin} = reliefChart(frame);
  const ready = {value: false}, textures = [];
  const uniforms = {...depositChart(frame), plateOrigin, chipOrigin, nadirScansPrets: ready};
  // Apply colour and relief together only once all maps are ready.
  let pending = Object.keys(files).length;
  for (const [name, file] of Object.entries(files)) {
    const texture = loader.load(images[file], () => {
      if (--pending === 0) ready.value = true;
    }, undefined, () => { ready.value = false; });
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = file.startsWith('rocky_trail') ? 4 : 1;
    textures.push(texture);
    uniforms[name] = {value: texture};
  }
  return {uniforms, dispose() {
    for (const texture of textures) texture.dispose();
    textures.length = 0;
  }};
}

// Keep the simplex projection, its variance filter and the three cliff
// scales. Games use independent maps where the explorer packs the scans
// into its ground and water texture arrays.
export const scansGLSL = /* glsl */`
  uniform bool nadirScansPrets, nadirSol;
  uniform sampler2D nadirTerre, nadirGravier, nadirDalle, nadirFaille;
  uniform vec3 plateOrigin, chipOrigin, depositCell, depositOffset;
  vec4 sampleTrailNormal(vec2 uv,vec2 dx,vec2 dy){return textureGrad(nadirGravier,uv,dx,dy);}
  vec4 sampleTrailColour(vec2 uv,vec2 dx,vec2 dy){return textureGrad(nadirTerre,uv,dx,dy);}
  ${groundScanGLSL}
  vec4 sampleCliff(vec2 uv, vec2 dx, vec2 dy) {
    vec3 roche = textureGrad(nadirDalle, uv, dx, dy).rgb - vec3(.513332,.411562,.315151);
    vec2 n = textureGrad(nadirFaille, uv, dx, dy).rg;
    // The remaining channels hold brightness and hue offsets centred
    // on the same reference values used by cliffScan.
    return vec4(n, .427 + dot(roche, vec3(.27,.59,.14)), .46 + roche.r - roche.b);
  }
  ${mineralScanGLSL('depositFrame', 'vMatiereP')}
`;

export const applyScans = /* glsl */`
  if (nadirScansPrets) {
    vec3 face = normalize(vMatiereN);
    float dalle = nadirSol ? 1. - smoothstep(.56, .92, face.y) : 1.;
    vec3 variation = vec3(0.), penteScan = vec3(0.);
    if (dalle > 0.) {
      Mineral pierre = exposedMineral(face, pixel, deformation);
      variation = dalle * (vec3(3.2 * pierre.tone.x) + vec3(.44,.03,-.39) * pierre.tone.y);
      penteScan = 2. * dalle * pierre.slope;
    }
    float sol = (1. - dalle) * detailWeight(pixel.span, width_gravel);
    if (sol > 0.) {
      vec2 cailloux;
      vec3 sentier = groundScan(p.xz, mat2(pixel.dx.xz, pixel.dy.xz), true, true, cailloux);
      variation += sol * (sentier / trailMean - 1.) * 1.68;
      penteScan.xz += 2. * sol * cailloux;
    }
    pente = .32 * pente + penteScan;
    diffuseColor.rgb *= clamp(vec3(1.) + force * variation, vec3(.15), vec3(2.4));
    rugosite -= .6 * dot(variation, vec3(.27,.59,.14));
  }
`;
