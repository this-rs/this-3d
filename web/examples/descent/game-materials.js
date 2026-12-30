// Apply the waterfront finishes while the ground and rock scans load.
// The filtered surface grain also works without a browser or JPEG assets.
import {ShaderChunk,Vector4} from 'three';
import {deck, gravel, lime, masonry, tile, timber, waterfrontMaterial, waterfrontSpans} from './waterfront-material.js';
import {surfaceDetailGLSL} from '../../presentation/surface-detail.js';
import {applyScans, scansGLSL, gameScans, scanSources} from './game-scans.js';
import {installTread} from './game-tread.js';
import {groundField, gameFoldGLSL, gameSoilGLSL, gamePowderGLSL} from './game-ground.js';
export {gameTread} from './game-tread.js';

// A material name suggests a finish, never a replacement colour. If the
// name is unfamiliar, scale the grain with the original roughness.
function finish(id, material) {
  const name = id.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z]+/);
  const is = (...words) => words.some(word => name.includes(word));
  const cut = (layer, depth = 1, scan = null, period = waterfrontSpans[layer]) =>
    ({settings: new Vector4(layer, ...period, depth), scan});
  if (material.metalness > 0.45 || is('acier', 'fer', 'metal', 'cuivre', 'steel', 'iron'))
    return cut(lime, 0.32, null, [1.4, 0.085]);
  if (is('plancher', 'parquet', 'ponton', 'deck', 'quai')) return cut(deck);
  if (is('bois', 'poutre', 'chene', 'wood', 'timber')) return cut(timber);
  if (is('tuile', 'tuiles', 'toiture', 'roof')) return cut(tile);
  if (is('brique', 'briques', 'pave', 'paves', 'mur', 'brick', 'masonry')) return cut(masonry);
  if (is('chaux', 'beton', 'crepi', 'enduit', 'concrete')) return cut(lime);
  if (is('roche', 'roches', 'rocher', 'rochers', 'pierre', 'pierres', 'granit', 'basalte', 'rock', 'rocks', 'stone'))
    return cut(gravel, 0.95, 'roche', [3.8, 3.8]);
  if (is('sol', 'terre', 'terrain', 'gravier', 'sable', 'ground', 'gravel', 'sand')) return cut(gravel, 0.85, 'sol');
  return cut(lime, 0.45 * material.roughness, material.roughness > 0.5 ? 'roche' : null, [0.85, 0.85]);
}

// Project in object space, even for moving meshes without UVs. Measure
// the axes to keep a constant pore size under non-uniform scaling. Take
// a different cut for each instance, e.g. each plank in a row.
const varyings = 'varying vec3 vMatiereP, vMatiereN;';
const vertex = /* glsl */`
  mat3 axesMatiere = mat3(modelMatrix);
  vec3 coupe = vec3(0.);
  #ifdef USE_INSTANCING
    axesMatiere *= mat3(instanceMatrix);
    coupe = fract(float(gl_InstanceID) * vec3(.618034, .414214, .732051)) * 4.;
  #endif
  vec3 echelleMatiere = max(vec3(length(axesMatiere[0]), length(axesMatiere[1]), length(axesMatiere[2])), vec3(.0001));
  vMatiereP = position * echelleMatiere + coupe;
  vMatiereN = objectNormal / echelleMatiere;
`;

const samples = /* glsl */`
  ${surfaceDetailGLSL}
  uniform highp sampler2DArray nadirMatieres;
  uniform vec4 nadirFinition;

  // Slope, albedo and roughness offsets. Read the pores at a higher
  // frequency from a rotated cut through the same waterfront atlas.
  vec4 coupeNadir(vec2 p, vec2 dx, vec2 dy, float pores) {
    vec2 periode = nadirFinition.yz;
    vec4 matiere = textureGrad(nadirMatieres, vec3(p / periode, nadirFinition.x), dx / periode, dy / periode);
    vec4 ecart = vec4(matiere.rgb * (255./128.) - 1., matiere.a - .65);
    if (pores > 0.) {
      const vec2 trame = vec2(1.7, -1.7);
      vec3 fin = textureGrad(nadirMatieres, vec3(p.yx * trame, ${lime}.), dx.yx * trame, dy.yx * trame).rgb;
      ecart.rg += pores * vec2(-1., 1.) * (fin.gr * 255. - 128.) / 200.;
      ecart.b += .5 * pores * (fin.b - .48);
    }
    return ecart;
  }
  vec2 veineNadir(vec3 p) {
    return .085 * vec2(p.x + .37*p.y - .54*p.z, p.z + .71*p.y + .54*p.x);
  }
`;

const surface = (scans, terrain) => /* glsl */`
  // The pixel footprint in metres selects the scales. Measure before
  // branching so the derivatives stay valid at grazing incidence.
  vec3 p = vMatiereP;
  SurfacePixel pixel = surfacePixel(p);
  vec3 u = -dFdx(vViewPosition), v = -dFdy(vViewPosition);
  float exposed = 1.;
  ${terrain ? `vec4 bands;
    vec3 receiver;
    groundSkin(pixel,p,u,v,diffuseColor.rgb,normal,exposed,bands,receiver);` : ''}
  float couche = nadirFinition.x, force = nadirFinition.w;
  float plaques = detailWeight(pixel.span, width_plate);
  float bedrock = ${scans ? '!nadirSol && couche == ' + gravel + '. ? detailWeight(pixel.span, 9.) : 0.' : '0.'};
  if (plaques > 0. || bedrock > 0.) {
    vec2 deformation = textureGrad(nadirMatieres, vec3(veineNadir(p), ${lime}.),
      veineNadir(pixel.dx), veineNadir(pixel.dy)).br * (255./128.) - 1.;
    float voile = deformation.x;
    float ton = .85 * plaques * voile, rugosite = 0.;
    bool bois = couche == ${timber}. || couche == ${deck}.;
    bool gravier = couche == ${gravel}.;
    float corps = exposed * detailWeight(pixel.span, bois ? width_seam : gravier ? width_gravel : width_chip);
    vec3 pente = vec3(0.);
    if (corps > 0.) {
      float pores = detailWeight(pixel.span, bois ? width_fibres : gravier ? width_grit : width_pore);
      vec3 poids = vMatiereN * vMatiereN;
      poids *= poids;
      poids /= max(1.e-20, dot(poids, vec3(1.)));
      vec4 x = vec4(0.), y = x, z = x;
      if (poids.x > 0.) x = poids.x * coupeNadir(p.zy, pixel.dx.zy, pixel.dy.zy, pores);
      if (poids.y > 0.) y = poids.y * coupeNadir(p.xz, pixel.dx.xz, pixel.dy.xz, pores);
      if (poids.z > 0.) z = poids.z * coupeNadir(p.xy, pixel.dx.xy, pixel.dy.xy, pores);
      ton += corps * (x.b + y.b + z.b);
      rugosite = corps * (x.a + y.a + z.a);

      pente = corps * (vec3(0., x.gr) + vec3(y.r, 0., y.g) + vec3(z.rg, 0.));
    }
    ${scans ? applyScans : ''}
    // Express the slope in the screen tangent frame.
    if (dot(pente,pente) > 0.) {
      vec3 a = cross(v, normal), b = cross(normal, u);
      float det = dot(a, u);
      vec3 relief = a * dot(pixel.dx, pente) + b * dot(pixel.dy, pente);
      normal = normalize(normal + relief * (force * sign(det) / max(1.e-10, abs(det))));
    }
    diffuseColor.rgb *= max(.08, 1. + force * ton);
    roughnessFactor = clamp(roughnessFactor + force * (.16 * rugosite - .24 * ton), 0., 1.);
  }
  ${terrain ? `vec3 groundNormal = transpose(mat3(viewMatrix))*normal;
    groundCover(p,p.y+datum,fwidth(p.y),pixel,normalize(vMatiereN),bands,receiver,
                diffuseColor.rgb,groundNormal,roughnessFactor);
    normal=mat3(viewMatrix)*groundNormal;` : ''}
`;

function shade(shader, texture, settings, scans, ground, terrain) {
  shader.uniforms.nadirMatieres = {value: texture};
  shader.uniforms.nadirFinition = {value: settings};
  if (scans) Object.assign(shader.uniforms, scans.uniforms, {nadirSol: {value: ground}});
  if (terrain) Object.assign(shader.uniforms, terrain.uniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>\n' + varyings)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vertex);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <uv_pars_fragment>', '#include <uv_pars_fragment>\n' + varyings + samples +
      (scans ? scansGLSL : '') + (terrain ? (scans ? gamePowderGLSL : '') + gameFoldGLSL + gameSoilGLSL : ''))
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n{' + surface(scans, terrain) + '}');
}

// Entries are [material, name] pairs. Preserve identity so game rules can
// exchange materials. Only the tiled ground accepts vertex colours, as its
// pigments are measured from terrain and meant to show through the grain.
export function gameMaterials(entries, {ground, tread, latitude, longitude, surface, transition, images = scanSources()} = {}) {
  const installed = new Map();
  let texture, bank, field;
  function install(m, name) {
    const terrain = m === ground || m === tread?.mesh.material;
    if (!m?.isMeshStandardMaterial || installed.has(m) || m.transparent || m.opacity < 1 ||
        m.transmission > 0 || (m.vertexColors && !terrain) || m.alphaTest > 0 || m.emissive.getHex() ||
        Object.values(m).some(v => v?.isTexture)) return;
    const {settings, scan} = finish(name, m);
    texture ??= waterfrontMaterial();
    const scans = images && scan ? (bank ??= gameScans(images, {latitude, longitude})) : null;
    if (terrain) field ??= groundField({latitude, longitude, surface}, true, !!scans);
    // Extend the current shader (including SceneV2 shadows), then restore it.
    const {onBeforeCompile, customProgramCacheKey} = m, key = m.customProgramCacheKey();
    installed.set(m, {onBeforeCompile, customProgramCacheKey});
    m.onBeforeCompile = (shader, renderer) => {
      onBeforeCompile.call(m, shader, renderer);
      shade(shader, texture, settings, scans, scan === 'sol', terrain && field);
      if (terrain && surface?.day) {
        // The directional light already casts lunar shadows at night.
        // Add only Nadir's indirect field, keeping Three's specular IBL.
        const lights=ShaderChunk.lights_fragment_begin.replace(
          'getAmbientLightIrradiance( ambientLightColor )',
          'PI*dayIndirect(geometryNormal*mat3(viewMatrix),vec3(1.,1.,0.))');
        shader.fragmentShader='#define NADIR_DAY\n'+shader.fragmentShader
          .replace('#include <lights_fragment_begin>',lights)
          .replace('#include <lights_fragment_maps>','#include <lights_fragment_maps>\niblIrradiance=vec3(0.);');
      }
      if (terrain && tread) installTread(shader, tread.chart, m !== ground, tread.tracks);
      if (terrain && transition) {
        Object.assign(shader.uniforms, transition);
        shader.fragmentShader = `
          uniform vec2 nadirEdge;
          uniform vec3 nadirSource,nadirBeam;
          uniform float nadirDiffuse;
        ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
          // Preserve local PBR and shadows underfoot. At the perimeter
          // progressively join the atmosphere and lighting of the rings.
          vec2 boundary=nadirEdge-abs(vMatiereP.xz);
          float seam=1.-smoothstep(0.,min(32.,.40*min(nadirEdge.x,nadirEdge.y)),min(boundary.x,boundary.y));
          SurfacePixel borderPixel=surfacePixel(vMatiereP);
          float borderHeight=fwidth(vMatiereP.y);
          // When individual grains are subpixel, the same lighting
          // applies across the entire aerial view, including its centre.
          seam=max(seam,smoothstep(.04,.16,borderPixel.span));
          if(seam>0.){
            vec3 exterior=landLight(vMatiereP,vMatiereP.y+datum,borderHeight,
              borderPixel,normalize(vMatiereN),vColor.rgb,nadirBeam,nadirSource,nadirDiffuse);
            outgoingLight=mix(outgoingLight,exterior,seam);
          }
          #include <opaque_fragment>`);
      }
      if (terrain && surface?.day && !surface.authoredFog) {
        shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
          vec3 terrainRay=vMatiereP-cameraPosition;
          outgoingLight=localAir(outgoingLight,normalize(terrainRay),length(terrainRay));
          #include <opaque_fragment>`).replace('#include <fog_fragment>','');
      }
    };
    const patch = terrain ? (tread ? (m === ground ? '/tiles' : '/tread') : '/ground') : '';
    m.customProgramCacheKey = () => key + (scans ? '/matieres-nadir/scans' : '/matieres-nadir') + patch + (terrain && transition ? '/join' : '')
      + (terrain && surface?.day ? (surface.authoredFog ? '/day' : '/day-air') : '');
    m.needsUpdate = true;
  }
  for (const [material, name] of entries) install(material, name);
  if (ground) install(ground, 'sol');
  if (tread) install(tread.mesh.material, 'sol');
  return () => {
    for (const [m, original] of installed) {
      Object.assign(m, original);
      m.needsUpdate = true;
    }
    installed.clear();
    bank?.dispose();
    bank = null;
    field?.dispose();
    field = null;
    texture?.dispose();
    texture = null;
  };
}
