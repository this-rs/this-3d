// The light of a lamp that clear bodies gather and spread behind them.
//
// Three takes a clear body that casts a shadow for a black one. Here the lamp's light is cut into thin beams on a square
// grid across its direction, one grid for each clear body, and each corner is followed as the tracer does: bent where it
// comes in, through the body, bent again where it leaves, and on to what it falls on. The beams are then drawn where they
// fall, each with the light it holds over the surface it covers, and added up in a picture that the lit materials look at:
// what falls on them is what comes straight from the lamp, where no clear body stands in the way, and what the picture says.
import {
  AddEquation, BufferAttribute, BufferGeometry, Color, CustomBlending, DoubleSide, GLSL3, HalfFloatType, Matrix4, Mesh, NearestFilter, OneFactor, OrthographicCamera, Scene, ShaderChunk, ShaderMaterial, Sphere, Vector2, Vector3, Vector4, WebGLRenderTarget,
} from 'three';
import {FACING,PLACED,PLACES,SIDES,clearOf,meeting,photographer,swap} from './clear-light.js';
import {solidOf} from './clear-solids.js';

const fail=message=>{throw new TypeError('caustics: '+message);};
/** How far around the bodies their light is looked for, in sizes of what the lamp sees of them; and in how many times as far each way it is, in as many times fewer texels. */
const SPREAD=1.5, AROUND=4;

// Each corner of a beam, followed to what it falls on. Where that is, in texels of the picture from its middle, by eights and what is
// over them: a half float has eleven bits. What light it holds there, and how often it turned back inside, by one more;
// nothing where it falls on nothing. The faces that it came in and out by, two numbers each.
const CORNERS=`
uniform sampler2D cbNear, cbNearDepth, cbFar, cbFarDepth, cbGroundDepth;
uniform mat4 cbEye, cbEyeBack, cbMap, cbMapBack;
uniform vec4 cbBall;
uniform vec3 cbAbsorbs, cbTint, cbDown;
uniform vec2 cbTexelSize;
uniform float cbIor, cbSize, cbGrid;
layout(location = 0) out vec4 cbWhere;
layout(location = 1) out vec4 cbHeld;
layout(location = 2) out vec4 cbFaces;
#define CB_LOOKS 4
${FACING}
${meeting('Ground','cbGroundDepth','cbMap','cbMapBack')}
${SIDES}
vec2 cbFold(vec3 n) {
  n /= abs(n.x) + abs(n.y) + abs(n.z);
  return n.z >= 0. ? n.xy : (1. - abs(n.yx)) * vec2(n.x < 0. ? -1. : 1., n.y < 0. ? -1. : 1.);
}
void main() {
  cbWhere = cbHeld = cbFaces = vec4(0.);
  ivec2 t = ivec2(gl_FragCoord.xy);
  vec3 here, n, along, bent, face, look;
  vec2 at;
  #ifdef CB_SOLID
    here = cbPlaceOf(cbEyeBack, t, vec2(cbGrid), 0.);
    float far = cbCross(here, cbDown, 1., n), near = cbCross(here, cbDown, -1., n);
    if (far <= near) return;
    here += cbDown * near;
  #else
    float depth = texelFetch(cbNearDepth, t, 0).r;
    if (depth >= 1.) return;
    vec4 side = texelFetch(cbNear, t, 0);
    here = cbPlaceOf(cbEyeBack, t, vec2(cbGrid), depth);
    n = normalize(side.xyz);
    here += cbDown * side.w / min(dot(n, cbDown), -1e-3);
  #endif
  if (dot(n, cbDown) > -1e-3) return;
  vec3 left = cbTint * (1. - cbFace(cbDown, n, 1., cbIor, along));
  // In the shade of something that lets nothing through, there is no light to bend.
  vec4 shown = cbMap * vec4(here, 1.);
  if (texelFetch(cbGroundDepth, cbTexel(cbMap, here, textureSize(cbGroundDepth, 0) - 1), 0).r < shown.z / shown.w * .5 + .5 - 1e-5) left = vec3(0.);
  float turned = 0.;
  for (int turn = 0; turn < 3; turn++) {
    float far;
    cbLeave(here, along, far, face);
    float met = cbGroundMeet(here, along, at, look);
    if (cbStands(met, far, max(cbTexelSize.x, cbTexelSize.y))) { here += along * met; left *= exp(-cbAbsorbs * met); face = vec3(1., 0., 0.); turned = float(turn + 1); break; }
    here += along * far;
    left *= exp(-cbAbsorbs * far);
    float kept = cbFace(along, face, cbIor, 1., bent);
    if (kept < 1.) {
      met = cbGroundMeet(here, bent, at, look);
      if (met < 0.) return;
      here += bent * met;
      left *= 1. - kept;
      turned = float(turn + 1);
      break;
    }
    along = reflect(along, face);
  }
  if (turned == 0.) return;
  shown = cbMap * vec4(here, 1.);
  vec2 where = clamp(shown.xy / shown.w * .5 * cbSize, -16383., 16383.), whole = 8. * floor(where / 8.);
  cbWhere = vec4(whole, where - whole);
  cbHeld = vec4(left, turned);
  cbFaces = vec4(cbFold(n), cbFold(face));
}`;
// A beam between four corners that came by the same faces is two triangles where it falls. Where they did not, each answers for the
// quarter that is next to it, as wide as the beams beside it: crates/optics/src/caustics.rs does the same. This tells of each corner
// what half a beam is wide around it, along the grid and across it, whether the beam from there on is of one piece, and which of the
// quarters around it are its own, by a bit for each.
const JOINED=`
uniform sampler2D cbWhere, cbHeld, cbFaces;
uniform float cbGrid;
layout(location = 0) out vec4 cbWide;
layout(location = 1) out vec4 cbKind;
vec2 cbAt(ivec2 t) { vec4 p = texelFetch(cbWhere, t, 0); return p.xy + p.zw; }
vec3 cbUnfold(vec2 e) {
  vec3 n = vec3(e, 1. - abs(e.x) - abs(e.y));
  float under = max(-n.z, 0.);
  return normalize(n - vec3(n.x < 0. ? -under : under, n.y < 0. ? -under : under, 0.));
}
bool cbOne(ivec2 a, ivec2 b) {
  float turned = texelFetch(cbHeld, a, 0).a;
  if (turned == 0. || turned != texelFetch(cbHeld, b, 0).a) return false;
  vec4 p = texelFetch(cbFaces, a, 0), q = texelFetch(cbFaces, b, 0);
  return dot(cbUnfold(p.xy), cbUnfold(q.xy)) > .94 && dot(cbUnfold(p.zw), cbUnfold(q.zw)) > .94;
}
bool cbWhole(ivec2 t) { return cbOne(t, t + ivec2(1, 0)) && cbOne(t, t + ivec2(0, 1)) && cbOne(t, t + 1); }
void main() {
  cbWide = cbKind = vec4(0.);
  // The beams go past the body by one: none of these is on the rim of the grid.
  ivec2 t = ivec2(gl_FragCoord.xy), x = ivec2(1, 0), y = ivec2(0, 1);
  if (texelFetch(cbHeld, t, 0).a == 0.) return;
  bool on = cbWhole(t), beside = cbWhole(t - x), under = cbWhole(t - y), before = cbWhole(t - 1);
  cbKind = vec4(on ? 1. : 0., (before ? 0. : 1.) + (under ? 0. : 2.) + (beside ? 0. : 4.) + (on ? 0. : 8.), 0., 0.);
  vec2 here = cbAt(t), along = vec2(0.), across = vec2(0.);
  if (on || under) along += cbAt(t + x) - here;
  if (beside || before) along += here - cbAt(t - x);
  if (on || beside) across += cbAt(t + y) - here;
  if (under || before) across += here - cbAt(t - y);
  cbWide = vec4((on || under) && (beside || before) ? .25 * along : .5 * along, (on || beside) && (under || before) ? .25 * across : .5 * across);
}`;
// Each piece is drawn on all the texels that it touches, and each of these takes the part of its light that falls in it, so that
// none is lost between two texels, however narrow it is, and none is told as more.
const BEAMS=`
uniform sampler2D cbWhere, cbHeld, cbWide, cbKind;
uniform float cbGrid, cbCell, cbOut, cbFiner;
flat varying vec4 cbFirst, cbLast;
flat varying vec3 cbLight, cbOther;
flat varying vec2 cbLow;
flat varying float cbParts;
vec2 cbAt(ivec2 t) { vec4 p = texelFetch(cbWhere, t, 0); return (p.xy + p.zw) / cbFiner + .5 * cbOut; }
// What a piece holds over what it covers. At a fold that is next to nothing: as bright as single precision tells the part of a texel.
vec3 cbOver(vec3 held, vec2 a, vec2 b, float times) { return held * cbCell / max(times * abs(a.x * b.y - a.y * b.x), 8e-5 * (1. + max(dot(a, a), dot(b, b)))); }
void main() {
  int grid = int(cbGrid), piece = gl_VertexID / 4, at = piece / 2;
  ivec2 t = ivec2(at % grid, at / grid);
  vec4 kind = texelFetch(cbKind, t, 0);
  vec2 a, b, c, d;
  gl_Position = vec4(2., 2., 2., 1.);
  cbFirst = cbLast = vec4(0.); cbLight = cbOther = vec3(0.); cbLow = vec2(0.); cbParts = 0.;
  if (piece % 2 == 0) {
    if (kind.x == 0.) return;
    ivec2 u = t + ivec2(1, 0), v = t + ivec2(0, 1);
    a = cbAt(t); b = cbAt(u); c = cbAt(v); d = cbAt(t + 1);
    vec3 shared = texelFetch(cbHeld, u, 0).rgb + texelFetch(cbHeld, v, 0).rgb;
    cbLight = cbOver((shared + texelFetch(cbHeld, t, 0).rgb) / 6., b - a, c - a, .5);
    cbOther = cbOver((shared + texelFetch(cbHeld, t + 1, 0).rgb) / 6., b - d, c - d, .5);
  } else {
    if (kind.y == 0.) return;
    vec4 wide = texelFetch(cbWide, t, 0) / cbFiner;
    vec2 here = cbAt(t);
    a = here - wide.xy - wide.zw; b = here + wide.xy - wide.zw; c = here - wide.xy + wide.zw; d = here + wide.xy + wide.zw;
    cbLight = cbOver(.25 * texelFetch(cbHeld, t, 0).rgb, wide.xy, wide.zw, 1.);
    cbParts = kind.y;
  }
  cbLow = floor(min(min(a, b), min(c, d)));
  a -= cbLow; b -= cbLow; c -= cbLow; d -= cbLow;
  cbFirst = vec4(a, b); cbLast = vec4(c, d);
  // It is drawn in a box along the longer way through it, wide enough for the middle of any texel that it touches.
  vec2 longer = dot(d - a, d - a) > dot(c - b, c - b) ? d - a : c - b, x = dot(longer, longer) > 0. ? normalize(longer) : vec2(1., 0.);
  mat2 turn = mat2(x, -x.y, x.x);
  vec2 p = a * turn, q = b * turn, r = c * turn, s = d * turn;
  gl_Position = vec4((cbLow + turn * mix(min(min(p, q), min(r, s)) - .71, max(max(p, q), max(r, s)) + .71, vec2(gl_VertexID % 2, gl_VertexID / 2 % 2))) / cbOut * 2. - 1., 0., 1.);
}`;
const HELD=`
flat varying vec4 cbFirst, cbLast;
flat varying vec3 cbLight, cbOther;
flat varying vec2 cbLow;
flat varying float cbParts;
// How much of a texel is to the left of a side, over the height of that side in it.
float cbSide(vec2 p, vec2 q) {
  float low = clamp(p.y, 0., 1.), high = clamp(q.y, 0., 1.);
  if (low == high) return 0.;
  float from = p.x + (q.x - p.x) * (low - p.y) / (q.y - p.y), to = p.x + (q.x - p.x) * (high - p.y) / (q.y - p.y);
  vec2 x = vec2(from, to), sum = mix(mix(.5 * x * x, x - .5, step(1., x)), vec2(0.), step(x, vec2(0.)));
  return (high - low) * (abs(to - from) < 1e-3 ? clamp(.5 * (from + to), 0., 1.) : (sum.y - sum.x) / (to - from));
}
float cbCovers(vec2 a, vec2 b, vec2 c, vec2 d) { return abs(cbSide(a, b) + cbSide(b, c) + cbSide(c, d) + cbSide(d, a)); }
void main() {
  vec2 o = floor(gl_FragCoord.xy) - cbLow, a = cbFirst.xy - o, b = cbFirst.zw - o, c = cbLast.xy - o, d = cbLast.zw - o;
  int parts = int(cbParts);
  vec3 light;
  if (parts == 0) {
    float shared = cbSide(b, c);
    light = cbLight * abs(cbSide(a, b) + shared + cbSide(c, a)) + cbOther * abs(cbSide(d, b) + shared + cbSide(c, d));
  } else {
    vec2 here = .5 * (a + d), low = .5 * (a + b), high = .5 * (c + d), left = .5 * (a + c), right = .5 * (b + d);
    light = cbLight * ((parts % 2 == 1 ? cbCovers(a, low, here, left) : 0.) + (parts / 2 % 2 == 1 ? cbCovers(low, b, right, here) : 0.)
      + (parts / 4 % 2 == 1 ? cbCovers(left, here, high, c) : 0.) + (parts / 8 == 1 ? cbCovers(here, right, d, high) : 0.));
  }
  gl_FragColor = vec4(light, 1.);
}`;
/** What comes from the lamp to a place, `vec3 cbFromLamp(vec3 place)`, for each unit it sends: straight where no clear body stands in the way, gathered where one bends it. */
export const FROM_LAMP=`
uniform sampler2D cbGathered, cbFarther, cbShadeDepth;
uniform mat4 cbLamp;
vec3 cbFromLamp(vec3 place) {
  vec4 shown = cbLamp * vec4(place, 1.);
  vec3 at = shown.xyz / shown.w * .5 + .5;
  if (any(lessThan(at.xy, vec2(0.))) || any(greaterThan(at.xy, vec2(1.)))) {
    at.xy = (at.xy - .5) / ${AROUND}. + .5;
    return any(lessThan(at.xy, vec2(0.))) || any(greaterThan(at.xy, vec2(1.))) ? vec3(1.) : 1. + texture2D(cbFarther, at.xy).rgb;
  }
  ivec2 last = textureSize(cbShadeDepth, 0) - 1;
  vec2 texel = at.xy * vec2(last + 1) - .5, part = fract(texel);
  float open = 0., gathers = 0.;
  for (int k = 0; k < 4; k++) {
    ivec2 corner = ivec2(k % 2, k / 2);
    float depth = texelFetch(cbShadeDepth, clamp(ivec2(floor(texel)) + corner, ivec2(0), last), 0).r, share = (k % 2 == 0 ? 1. - part.x : part.x) * (k / 2 == 0 ? 1. - part.y : part.y);
    bool above = at.z <= depth + 1e-5;
    if (above) open += share;
    if (!above || depth >= 1.) gathers += share;
  }
  return vec3(open) + gathers * texture2D(cbGathered, at.xy).rgb;
}`;
const SHADED='directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]';

/** A square for each of `side` by `side` corners, twice: for the beam from there on, and for the quarters around it. Their number is all that a point knows. */
function pieces(side){
  const indices=new Uint32Array(12*side**2);
  for(let k=0;k<indices.length;k++)indices[k]=4*Math.floor(k/6)+[0,1,2,2,1,3][k%6];
  return new BufferGeometry().setIndex(new BufferAttribute(indices,1));
}
const EVERYWHERE='void main() { gl_Position = vec4(position.xy, 0., 1.); }';
const program=options=>new ShaderMaterial({depthTest:false,depthWrite:false,...options});

/**
 * Lets the clear `meshes` of a scene bend the light of `lamp`, a directional light that casts shadows, on what receives
 * them. Each has a `MeshPhysicalMaterial` with some transmission; the lamp no longer takes them for opaque. `size` is
 * that of the picture of what falls, in texels, and `grid` how many beams a body is cut into, each way. Call `update()`
 * before each frame, and first of all; `dispose()` gives the materials and the shadows back.
 */
export function createCaustics(renderer,scene,lamp,meshes,{size=1024,grid=Math.min(512,size/4)}={}){
  if(!renderer?.isWebGLRenderer||!scene?.isScene||!lamp?.isDirectionalLight||!Array.isArray(meshes))fail('expected a WebGL renderer, a scene, a directional light and meshes');
  if(!Number.isInteger(size)||size<64||size>4096||!Number.isInteger(grid)||grid<16||grid>1024)fail('size is 64 to 4096 texels, and grid 16 to 1024 beams');
  const taker=photographer(renderer,scene), gathered=taker.picture({width:size}), farther=taker.picture({width:Math.ceil(size/AROUND)}), shade=taker.picture({width:size,exact:true}), ground=taker.picture({width:size,exact:true}), near=taker.picture({width:grid,exact:true}), far=taker.picture({width:grid,exact:true});
  const [corners,joined]=[3,2].map(count=>new WebGLRenderTarget(grid,grid,{count,type:HalfFloatType,minFilter:NearestFilter,magFilter:NearestFilter,depthBuffer:false})), map=new OrthographicCamera(), eye=new OrthographicCamera(), black=new Color(0);
  const uniforms={cbNear:{value:near.texture},cbNearDepth:{value:near.depthTexture},cbFar:{value:far.texture},cbFarDepth:{value:far.depthTexture},cbGroundDepth:{value:ground.depthTexture},
    cbEye:{value:new Matrix4()},cbEyeBack:{value:new Matrix4()},cbMap:{value:new Matrix4()},cbMapBack:{value:new Matrix4()},cbBall:{value:new Vector4()},cbAbsorbs:{value:new Vector3()},cbTint:{value:new Color()},
    cbDown:{value:new Vector3()},cbTexelSize:{value:new Vector2()},cbIor:{value:1},cbSize:{value:size},cbGrid:{value:grid},cbBody:{value:new Matrix4()},cbHalf:{value:new Vector3()}};
  const [cbWhere,cbHeld,cbFaces,cbWide,cbKind]=[...corners.textures,...joined.textures].map(value=>({value})), {cbGrid}=uniforms, [cbCell,cbOut,cbFiner]=[1,1,1].map(value=>({value}));
  // One for each shape that is known, and one for the others.
  const following={}, followed=name=>following[name]??=program({uniforms,glslVersion:GLSL3,defines:name?{CB_SOLID:1,[name]:1}:{},vertexShader:EVERYWHERE,fragmentShader:CORNERS});
  const joining=program({uniforms:{cbWhere,cbHeld,cbFaces,cbGrid},glslVersion:GLSL3,vertexShader:EVERYWHERE,fragmentShader:JOINED});
  const falling=program({uniforms:{cbWhere,cbHeld,cbWide,cbKind,cbGrid,cbCell,cbOut,cbFiner},vertexShader:BEAMS,fragmentShader:HELD,side:DoubleSide,transparent:true,blending:CustomBlending,blendEquation:AddEquation,blendSrc:OneFactor,blendDst:OneFactor});
  const screen=new BufferGeometry().setAttribute('position',new BufferAttribute(new Float32Array([-1,-1,0,3,-1,0,-1,3,0]),3)), beams=pieces(grid);
  const page=(geometry,material)=>{const mesh=new Mesh(geometry,material), scene=new Scene();mesh.frustumCulled=false;scene.add(mesh);return scene;}, follows=page(screen,followed('')), joins=page(screen,joining), falls=page(beams,falling);
  const bodies=meshes.map(mesh=>{
    if(!mesh?.isMesh||mesh.isInstancedMesh||!mesh.material?.isMeshPhysicalMaterial||!(mesh.material.transmission>0))fail('a clear mesh has one physical material that lets light through, and no instances');
    const cast=mesh.castShadow;
    mesh.castShadow=false;
    return {mesh,cast,clear:clearOf(mesh.material)};
  });
  const clear=new Set(meshes), told={cbGathered:{value:gathered.texture},cbFarther:{value:farther.texture},cbShadeDepth:{value:shade.depthTexture},cbLamp:uniforms.cbMap}, dressed=new Map();
  // Every material that receives shadows asks what comes from the lamp: those that are worn now, whatever was put in the scene since.
  const undress=(material,own)=>{Object.assign(material,own);material.needsUpdate=true;};
  const dress=()=>{
    const worn=new Set();
    scene.traverse(mesh=>{
      if(!mesh.isMesh||!mesh.receiveShadow||clear.has(mesh))return;
      for(const material of [mesh.material].flat()){
        if(!material.lights&&!material.isMeshStandardMaterial)continue;
        worn.add(material);
        if(dressed.has(material))continue;
        const {onBeforeCompile,customProgramCacheKey}=material, key=customProgramCacheKey.call(material);
        dressed.set(material,{onBeforeCompile,customProgramCacheKey});
        material.onBeforeCompile=(shader,...rest)=>{
          onBeforeCompile.call(material,shader,...rest);
          Object.assign(shader.uniforms,told);
          if(!ShaderChunk.lights_fragment_begin.includes(SHADED))fail('this version of Three shades its lamps in another way');
          swap(shader,'vertexShader','#include <common>','#include <common>'+PLACES);
          swap(shader,'vertexShader','#include <project_vertex>',PLACED);
          swap(shader,'fragmentShader','#include <common>','#include <common>'+PLACES+FROM_LAMP);
          swap(shader,'fragmentShader','#include <lights_fragment_begin>',ShaderChunk.lights_fragment_begin.replace(SHADED,'if (receiveShadow) directLight.color *= cbFromLamp(cbWorld);\n'+SHADED));
        };
        material.customProgramCacheKey=()=>key+'/caustics';
        material.needsUpdate=true;
      }
    });
    for(const [material,own] of dressed)if(!worn.has(material)){undress(material,own);dressed.delete(material);}
  };
  dress();
  const down=new Vector3(), across=[new Vector3(),new Vector3()], centre=new Vector3(), place=new Vector3(), other=new Vector3(), sphere=new Sphere();
  // What the lamp sees of a mesh: its extent on the two directions across the light, and along it.
  const extent=({geometry,matrixWorld},into)=>{
    if(!geometry.boundingBox)geometry.computeBoundingBox();
    const {min,max}=geometry.boundingBox;
    for(let k=0;k<8;k++){
      place.set(k&1?max.x:min.x,k&2?max.y:min.y,k&4?max.z:min.z).applyMatrix4(matrixWorld);
      [across[0],across[1],down].forEach((axis,at)=>{const v=place.dot(axis);into[at][0]=Math.min(into[at][0],v);into[at][1]=Math.max(into[at][1],v);});
    }
    return into;
  };
  const empty=()=>[[Infinity,-Infinity],[Infinity,-Infinity],[Infinity,-Infinity]];
  // A lamp's eye over a box of that extent, looking along the light.
  const aim=(camera,[[u0,u1],[v0,v1],[w0,w1]],matrix,back)=>{
    camera.position.set(0,0,0).addScaledVector(across[0],(u0+u1)/2).addScaledVector(across[1],(v0+v1)/2).addScaledVector(down,w0);
    camera.up.copy(across[1]);camera.lookAt(other.copy(camera.position).add(down));
    Object.assign(camera,{left:-(u1-u0)/2,right:(u1-u0)/2,bottom:-(v1-v0)/2,top:(v1-v0)/2,near:0,far:w1-w0});
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
    matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);back.copy(matrix).invert();
  };
  // Where everything is that the light could have to do with. What bends as it goes is never twice the same.
  let last=null, turns=0;
  const state=()=>{
    const now=[...lamp.matrixWorld.elements,...lamp.target.matrixWorld.elements];
    scene.traverseVisible(mesh=>{
      if(!mesh.isMesh||!(clear.has(mesh)||mesh.receiveShadow||mesh.castShadow))return;
      const {attributes:{position},index}=mesh.geometry;
      now.push(mesh.id,mesh.geometry.id,...[mesh.material].flat().map(({id})=>id),position.version,position.count,index?.version??0,mesh.instanceMatrix?.version??0,mesh.isSkinnedMesh||mesh.morphTargetInfluences?.length?++turns:0,...mesh.matrixWorld.elements);
    });
    return now;
  };
  let gone=false;
  return {
    /** The picture of what falls: for each unit the lamp sends, seen along its light. */
    texture:gathered.texture,
    /** The uniforms of `FROM_LAMP`. */
    set:told,
    /** The picture is no longer there: the next `update` takes it again, whether something moved or not. */
    forget(){last=null;},
    /** Follows the light again, if the lamp, a body or what they light has moved since. */
    update(){
      if(gone)fail('disposed');
      if(!bodies.length)return;
      scene.updateMatrixWorld();lamp.updateMatrixWorld();lamp.target.updateMatrixWorld();
      const now=state();
      if(last?.length===now.length&&last.every((value,k)=>value===now[k]))return;
      last=now;dress();
      taker.session(()=>{
        down.setFromMatrixPosition(lamp.target.matrixWorld).sub(place.setFromMatrixPosition(lamp.matrixWorld)).normalize();
        // Across the light, along the axis of the world that is most so: beams that line up with what they fall on.
        const axis=[Math.abs(down.x),Math.abs(down.y),Math.abs(down.z)];
        across[0].set(0,0,0).setComponent(axis[0]<=axis[1]&&axis[0]<=axis[2]?0:axis[2]<=axis[1]?2:1,1).addScaledVector(down,-down.getComponent(axis[0]<=axis[1]&&axis[0]<=axis[2]?0:axis[2]<=axis[1]?2:1)).normalize();
        across[1].crossVectors(down,across[0]).normalize();
        // The camera looks along the light with `across[1]` up: its right is the light by that.
        across[0].crossVectors(down,across[1]).normalize();
        uniforms.cbDown.value.copy(down);
        const whole=empty(), lit=[];
        for(const {mesh} of bodies)extent(mesh,whole);
        for(const at of [0,1]){const middle=(whole[at][0]+whole[at][1])/2, half=(whole[at][1]-whole[at][0])/2*SPREAD;whole[at]=[middle-half,middle+half];}
        scene.traverseVisible(mesh=>{if(mesh.isMesh&&!clear.has(mesh)&&(mesh.receiveShadow||mesh.castShadow)){lit.push(mesh);whole[2]=extent(mesh,empty()).map((row,at)=>at===2?[Math.min(row[0],whole[2][0]),Math.max(row[1],whole[2][1])]:row)[2];}});
        const slack=1e-3*(whole[2][1]-whole[2][0])+1e-6;
        whole[2]=[whole[2][0]-slack,whole[2][1]+slack];
        aim(map,whole,uniforms.cbMap.value,uniforms.cbMapBack.value);
        uniforms.cbTexelSize.value.set((whole[0][1]-whole[0][0])/size,(whole[1][1]-whole[1][0])/size);
        renderer.shadowMap.autoUpdate=false;
        taker.alone(ground,map,lit,'ground');
        taker.alone(shade,map,meshes,'near');
        const color=renderer.getClearColor(new Color()), alpha=renderer.getClearAlpha();
        renderer.setClearColor(black,0);
        for(const target of [gathered,farther]){renderer.setRenderTarget(target);renderer.clear();}
        renderer.autoClear=false;
        for(const {mesh,clear:{ior,tint,share,keeps}} of bodies){
          if(!mesh.visible)continue;
          // The beams go past its sides, by one.
          const seen=extent(mesh,empty()), wide=[0,1,2].map(at=>(at<2?1/(grid-2):1e-3)*(seen[at][1]-seen[at][0])+1e-6);
          const box=seen.map(([low,high],at)=>[low-wide[at],high+wide[at]]);
          aim(eye,box,uniforms.cbEye.value,uniforms.cbEyeBack.value);
          // A shape that is known is crossed where its sides are, and any other where two pictures of it show them.
          const solid=solidOf(mesh.geometry);
          renderer.autoClear=true;
          if(solid){uniforms.cbBody.value.copy(mesh.matrixWorld).invert();uniforms.cbHalf.value.set(...solid.half);}
          else{taker.alone(near,eye,[mesh],'near');taker.alone(far,eye,[mesh],'far');}
          renderer.autoClear=false;
          follows.children[0].material=followed(solid?.name??'');
          if(!mesh.geometry.boundingSphere)mesh.geometry.computeBoundingSphere();
          sphere.copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
          uniforms.cbBall.value.set(...sphere.center.toArray(),sphere.radius);
          // How many texels a beam covers before it comes to the body.
          const covers=(box[0][1]-box[0][0])*(box[1][1]-box[1][0])/grid**2/(uniforms.cbTexelSize.value.x*uniforms.cbTexelSize.value.y);
          uniforms.cbIor.value=ior;uniforms.cbAbsorbs.value.copy(keeps);uniforms.cbTint.value.copy(tint).multiplyScalar(share);
          renderer.setRenderTarget(corners);renderer.render(follows,map);
          renderer.setRenderTarget(joined);renderer.render(joins,map);
          for(const [target,finer] of [[gathered,1],[farther,AROUND*size/farther.width]]){
            cbOut.value=target.width;cbFiner.value=finer;cbCell.value=covers/finer**2;
            renderer.setRenderTarget(target);renderer.render(falls,map);
          }
        }
        renderer.setClearColor(color,alpha);
      });
    },
    dispose(){
      if(gone)return;gone=true;
      for(const {mesh,cast} of bodies)mesh.castShadow=cast;
      for(const [material,own] of dressed)undress(material,own);
      for(const own of [screen,beams,...Object.values(following),joining,falling,corners,joined,taker])own.dispose();
    },
  };
}
