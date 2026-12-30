// Poly Haven, CC0 — Rocky Trail (Amal Kumar), Rock Face 03 (Dario
// Barresi, Rico Cilliers). Use the same images and frame as the explorer.
import {RepeatWrapping, TextureLoader} from 'three';
import {observerFrame} from '../../src/lunar-sky.js';
import {depositChart, groundScanGLSL} from './sediment.js';
import {reliefChart, mineralScanGLSL, screeProjection} from './relief-material.js';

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
  ${screeProjection('sampleCliff(')}

  // Intermediate scale between the explorer's broad scree and its
  // 13.79 m mineral scan. Each cut carries its original metre footprint
  // through the hashed triangle, including at a change of mip level.
  Mineral outcrop(vec3 face, SurfacePixel pixel, vec2 warp) {
    vec3 p = depositFrame * vMatiereP + 2.4 * vec3(warp.x, warp.y, -.67 * warp.x + .73 * warp.y);
    vec3 dx = depositFrame * pixel.dx, dy = depositFrame * pixel.dy;
    vec3 w = max(vec3(0.), abs(depositFrame * face) - .25);
    w = normalize(w * w);
    const mat2 bed = mat2(1.,-.19,.24,1.) / 86.;
    const mat2 top = mat2(1.,.4,-.4,1.) / 57.;
    const mat2 rib = mat2(1.,.12,-.33,1.) / 93.;
    const vec4 mean = vec4(128./255.,128./255.,.427,.46);
    vec4 x=vec4(0.), y=x, z=x;
    if(w.x>0.)x=w.x*(sampleCliff(plateOrigin.zy+bed*p.zy,bed*dx.zy,bed*dy.zy)-mean);
    if(w.y>0.)y=w.y*(screeAt(plateOrigin.xz+top*p.xz,top*dx.xz,top*dy.xz)-mean);
    if(w.z>0.)z=w.z*(sampleCliff(plateOrigin.xy+rib*p.xy,rib*dx.xy,rib*dy.xy)-mean);
    vec3 slope=vec3(0.,x.g+.24*x.r,x.r-.19*x.g)+vec3(y.r+.4*y.g,0.,y.g-.4*y.r)
              +vec3(z.r+.12*z.g,z.g-.33*z.r,0.);
    return Mineral(slope*depositFrame,x.ba+y.ba+z.ba);
  }
`;

export const applyScans = /* glsl */`
  if (nadirScansPrets) {
    vec3 face = normalize(vMatiereN);
    float dalle = nadirSol ? 1. - smoothstep(.56, .92, face.y) : 1.;
    vec3 variation = vec3(0.), penteScan = vec3(0.);
    if (dalle > 0.) {
      Mineral pierre = exposedMineral(face, pixel, deformation);
      if (bedrock > 0.) {
        Mineral talus = outcrop(face, pixel, deformation);
        float resolved = bedrock * mix(1., .42, plaques);
        pierre.tone += resolved * talus.tone;
        pierre.slope += resolved * talus.slope;
      }
      variation = dalle * (vec3(3.2 * pierre.tone.x) + vec3(.44,.03,-.39) * pierre.tone.y);
      penteScan = 2. * dalle * pierre.slope;
    }
    float sol = exposed * (1. - dalle) * detailWeight(pixel.span, width_gravel);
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
