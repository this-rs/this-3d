// The surfaces of a document drawn by Three with the law of the Rust tracer (`rays-shader.js`): where a triangle covers a
// pixel, the ray of the eye is followed from the exact shape that it stands for, and from there on through the document.
import {BufferAttribute, BufferGeometry, DoubleSide, Mesh, ShaderMaterial, Vector2, Vector3, Vector4} from 'three';
import {FROM_LAMP} from './caustics.js';
import {evenly} from './clear-light.js';
import {EFFECTS} from './effects-shader.js';
import {createRays} from './rays-scene.js';
import {RAYS} from './rays-shader.js';
import {AROUND, LAST} from './rays-view.js';
import {skyMapsOf} from './sky-maps.js';
import {skyGlsl, skyOf} from './sky.js';

const fail = message => { throw new TypeError('rays: ' + message); };

/** What the lamp sends to a face past the clear bodies that gather its light, by the picture that is made of it (`caustics.js`). */
const GATHERED = `${FROM_LAMP}
vec3 raGathered(vec3 point, vec3 n, vec3 light) { return dot(n, light) * cbFromLamp(point); }`;
/** The law, with that of its sky and of its effects before it, and after it what the light of that sky and of its lamp are looked up in. */
export const raysGlsl = (sky, layered = false) => (sky ? skyGlsl(sky) : '') + (layered ? EFFECTS : '') + RAYS + `\n#ifdef RA_AROUND${AROUND}\n#endif\n#ifdef RA_GATHERED${GATHERED}\n#endif\n`;

const VERTEX = `
uniform int raOnly;
flat varying int raNumber;
centroid varying vec3 raPlace;
void main() {
  vec4 place = vec4(position, 1.);
  raNumber = raOnly;
  #ifdef USE_INSTANCING
    place = instanceMatrix * place;
    raNumber += gl_InstanceID;
  #endif
  raPlace = (modelMatrix * place).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * place;
  #ifdef RA_LAYERS
    // Over all of the picture and behind everything: what is before no surface is drawn there.
    if (raOnly < 0) gl_Position = vec4(position.xy, 1., 1.);
  #endif
}`;
const FRAGMENT = `
uniform vec4 raPort, raLens;
uniform vec2 raClip;
uniform vec3 raEye;
flat varying int raNumber;
centroid varying vec3 raPlace;
// The ray that looks through a place of the picture, in pixels.
void raLook(vec2 at, out vec3 eye, out vec3 along) {
  vec2 p = (at / raPort.zw * 2. - 1.) * raLens.xy + raLens.zw;
  vec3 aside = raRight * p.x + raUp * p.y;
  eye = isOrthographic ? raEye + aside : raEye;
  along = isOrthographic ? raFront : raFront + aside;
}
// What of a solid a triangle stands for, and the ray that meets it; nothing where that is not drawn.
bool raDrawn(inout vec3 eye, inout vec3 along, inout float low, out RaHit h) {
  RaSolid s = raSolid(raNumber);
  float slant = dot(along, raFront), deep = dot(raPlace - raEye, raFront), wide = 2. * raLens.y / raPort.w * (isOrthographic ? 1. : deep);
  bool back = !gl_FrontFacing, simple = s.shape < RA_ARROW, glass = (s.flags & RA_GLASS) != 0, shown = false;
  h = RaHit(-1, -1, RA_FAR, RA_FAR, vec3(0.), vec3(0.), vec3(0.), vec3(0.));
  // The far side of a clear body is for the ray that is in it: it is drawn for an eye that is.
  if (back) {
    if (glass) {
      #ifdef RA_CLEAR
        if (!raHolds(s, eye + along * low)) return false;
      #endif
    } else if ((s.flags & RA_BOTH) == 0) return false;
  }
  // Where the ray of the middle of the pixel meets the side that is drawn here, seen from the front or from behind. Of an arrow
  // and of a mesh it may meet several: the one whose plane the place that is drawn is in. Where that is beside it, the ray of
  // what of it is in the pixel stands for the rest.
  vec3 beside_ = isOrthographic ? raPlace - raFront * deep : eye, toward = isOrthographic ? along : normalize(raPlace - eye);
  float least = RA_FAR, from = low;
  int middle = 0;
  bool over = false;
  for (int look = 0; look < 18 && !over; look++) {
    vec3 way = middle > 0 ? toward : along;
    RaHit next;
    bool met = raMeet(s, RaRay(middle > 0 ? beside_ : eye, way, simple && back && s.shape != RA_SHEET ? s.id : -1, simple ? 1 : 0, -1), from, RA_FAR, false, next), more = met && !simple;
    if (met) {
      float aside = simple ? 0. : abs(dot(raPlace - next.point, next.outward));
      if (simple || dot(way, next.outward) > 0. == back && aside < least) { least = aside; h = next; }
      from = next.t + max(raStep(next.point), 1e-6 * next.t);
      more = more && least > .1 * wide && look - middle < 7;
    }
    if (!more) {
      shown = least < (s.shape == RA_MESH ? wide : RA_FAR);
      over = shown || middle > 0;
      if (!over) { middle = look + 1; from = raClip.x / dot(toward, raFront); least = RA_FAR; }
    }
  }
  if (middle > 0) { eye = beside_; along = toward; slant = dot(along, raFront); low = raClip.x / slant; }
  if (!shown) {
    vec3 n = normalize(cross(dFdx(raPlace), dFdy(raPlace)));
    n = dot(n, along) > 0. == back ? n : -n;
    h = RaHit(s.id, -1, deep / slant, deep / slant, raPlace, n, n, vec3(0.));
  }
  return true;
}
void main() {
  vec3 eye, along;
  vec2 at = gl_FragCoord.xy - raPort.xy, side = 1. - 2. * mod(floor(gl_FragCoord.xy), 2.);
  raLook(at, eye, along);
  along = normalize(along);
  float low = raClip.x / dot(along, raFront);
  RaHit h = RaHit(-1, -1, RA_FAR, RA_FAR, vec3(0.), vec3(0.), vec3(0.), vec3(0.));
  #ifdef RA_LAYERS
    if (raNumber >= 0)
  #endif
  if (!raDrawn(eye, along, low, h)) discard;
  #ifdef RA_SQUARES
    raSpot = at / raPort.zw;
  #endif
  RaBeside beside;
  raLook(at + vec2(side.x, 0.), beside.eyeX, beside.x);
  raLook(at + vec2(0., side.y), beside.eyeY, beside.y);
  bool hole;
  gl_FragColor = vec4(raSee(eye, along, low, raClip.y / dot(along, raFront), beside, true, false, h, raMoved(ivec2(at.x, raPort.w - at.y), 0), hole), 1.);
  if (hole) discard;
  #ifdef RA_DEEPENS
    // How far it is, and not the triangle that stands for it: what comes after the picture asks.
    float near = raClip.x, wide = raClip.y - near, z = h.solid < 0 ? raClip.y : clamp(dot(h.point - eye, raFront), near, raClip.y);
    gl_FragDepth = isOrthographic ? (z - near) / wide : raClip.y * (z - near) / (z * wide);
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * Draws the nodes of an admitted document, `objects` by their IDs, by following the light through all of them. `facets` is
 * how many a pixel looks through a rough clear body by, a power of two up to 256, `sky` the mesh of its sky, if it has one of
 * more than one colour, `caustics` what gathers the light of its lamp, if anything does, and `effects` what is before its
 * surfaces and is none; the `renderer` draws the light of the sky, where one lights. `deep` has it say how far each surface is,
 * for the passes that come after the picture. Before each frame `update()`, then `wear()`; and `bare()` after it, that gives the
 * meshes back what they wore.
 */
export function createTraced(source, objects, scene, camera, {facets = 16, sky = null, caustics = null, effects = null, empty, renderer, deep = false} = {}) {
  if (!Number.isInteger(facets) || facets < 1 || facets > 256 || facets & (facets - 1)) fail('facets is a power of two up to 256');
  const rays = createRays(source, objects, scene, {gathers: caustics !== null, effects}), layered = effects?.traced.length > 0, visuals = source.nodes.map(node => objects.get(node.id)).filter(visual => visual?.isMesh), worn = new Map();
  const uniforms = {...rays.set, ...sky?.material.uniforms, ...caustics?.set, raOnly: {value: 0}, raEmpty: {value: empty.clone()}, raEven: {value: evenly(facets)}, raEye: {value: new Vector3()}, raRight: {value: new Vector3()}, raUp: {value: new Vector3()}, raFront: {value: new Vector3()},
    raPort: {value: new Vector4()}, raLens: {value: new Vector4()}, raClip: {value: new Vector2()}, raFogColour: {value: null}, raFogBy: {value: new Vector2()}, raSky: {value: null}, raSkyLast: {value: 0}, raLit: {value: 1}};
  // Both sides of everything are drawn, and the shader drops those that do not show: one program for all.
  const material = new ShaderMaterial({name: 'SceneRays', uniforms, vertexShader: VERTEX, fragmentShader: raysGlsl(sky, layered) + FRAGMENT, side: DoubleSide, forceSinglePass: true});
  // What is before no surface, over what nothing else is drawn on: the last of all.
  const over = layered ? Object.assign(new Mesh(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)), material), {frustumCulled: false, renderOrder: Infinity, raycast() {}}) : null;
  const hidden = new Map();
  let compiled = null, lit = null, own = null;
  // The light of the sky as `bakeSkyEnvironment` leaves it in the scene; as the tracer has it, where Three makes less of it.
  const around = map => {
    if (map !== lit) {
      if (!map.isRenderTargetTexture || !source.environment?.sky) fail('the light from all around is that of the sky of a document');
      own?.dispose(); own = map.isPMREMTexture ? null : skyMapsOf(renderer, skyOf(source.environment.sky), scene.background?.toArray()); lit = map;
    }
    return own ? {texture: own.texture, last: LAST} : {texture: map, last: map.mipmaps.length - 1};
  };
  const before = first => (renderer, _scene, seen, _geometry, drawn) => {
    if (drawn !== material) return;
    const e = seen.matrixWorld.elements, p = seen.projectionMatrix.elements;
    uniforms.raOnly.value = first;
    uniforms.raEye.value.setFromMatrixPosition(seen.matrixWorld);
    uniforms.raRight.value.set(e[0], e[1], e[2]).normalize(); uniforms.raUp.value.set(e[4], e[5], e[6]).normalize(); uniforms.raFront.value.set(-e[8], -e[9], -e[10]).normalize();
    if (seen.isOrthographicCamera) uniforms.raLens.value.set(1 / p[0], 1 / p[5], -p[12] / p[0], -p[13] / p[5]);
    else uniforms.raLens.value.set(1 / p[0], 1 / p[5], p[8] / p[0], p[9] / p[5]);
    uniforms.raClip.value.set(seen.near, seen.far);
    renderer.getCurrentViewport(uniforms.raPort.value);
    material.uniformsNeedUpdate = true;
  };
  return {
    material,
    update() {
      scene.updateMatrixWorld();
      if (camera.parent === null) camera.updateMatrixWorld();
      const features = rays.update(), {background, environment, fog} = scene, defines = {RA_FACETS: facets};
      for (const name of features.split(' ').filter(Boolean)) defines[name] = 1;
      if (sky) defines.RA_SKY = 1;
      if (caustics) defines.RA_GATHERED = 1;
      if (deep) defines.RA_DEEPENS = 1;
      uniforms.raEmpty.value.copy(background?.isColor ? background : empty);
      if (fog) { defines.RA_FOG = 1; uniforms.raFogColour.value = fog.color; uniforms.raFogBy.value.set(...(fog.isFogExp2 ? [fog.density, 0] : [fog.near, fog.far])); }
      if (environment) { const {texture, last} = around(environment); defines.RA_AROUND = 1; uniforms.raSky.value = texture; uniforms.raSkyLast.value = last; uniforms.raLit.value = scene.environmentIntensity; }
      const key = JSON.stringify(defines);
      if (key !== compiled) { compiled = key; material.defines = defines; material.needsUpdate = true; }
    },
    wear() {
      for (const visual of visuals) {
        const first = rays.first(visual);
        // One that does not show, or lets everything by, is not drawn whatever it wears.
        if (first < 0) continue;
        worn.set(visual, [visual.material, Object.hasOwn(visual, 'onBeforeRender') ? visual.onBeforeRender : null]);
        visual.material = material; visual.onBeforeRender = before(first);
      }
      if (!over || !effects.kinds.size) return;
      over.onBeforeRender = before(-1); scene.add(over);
      for (const object of effects.traced) { hidden.set(object, object.visible); object.visible = false; }
    },
    bare() {
      if (over) scene.remove(over);
      for (const [object, visible] of hidden) object.visible = visible;
      hidden.clear();
      for (const [visual, [own, hook]] of worn) { visual.material = own; if (hook) visual.onBeforeRender = hook; else delete visual.onBeforeRender; }
      worn.clear();
    },
    dispose() { this.bare(); own?.dispose(); over?.geometry.dispose(); material.dispose(); rays.dispose(); },
  };
}
