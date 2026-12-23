// Clear bodies drawn by following the light through them.
//
// Three shows what is behind a clear body through one thickness for the whole of it, and nothing of the scene in its
// faces. Here every fragment follows its own ray, as the tracer does: bent where it comes in, led through the body to
// its far side, bent again where it leaves, then on to what stands behind; and what a face sends back is looked for
// in the scene. What the liquid keeps is counted along the way that was really gone through.
//
// A rasteriser can only look at pictures, so three are taken before each frame, all without the clear bodies: the
// scene from the eye, with its depth; the scene from the eye's place behind the mirror that the body's flat face
// makes, or all around a body that has none; and the sides of the bodies, but for those whose shape is known
// (`clear-solids.js`). A ray meets what a picture shows as if it were flat there, and looks again from where that leads:
// exact on flat things after one look. Where a picture shows the sky, the sky is worked out for the way of the ray.
import {
  BufferGeometry, Color, CubeCamera, LinearMipmapLinearFilter, Matrix4, OrthographicCamera, PerspectiveCamera, Plane, Sphere, Vector2, Vector3, Vector4, WebGLCubeRenderTarget,
} from 'three';
import {FACING,PLACED,PLACES,SIDES,clearOf,evenly,meeting,photographer,swap} from './clear-light.js';
import {solidOf} from './clear-solids.js';
import {skyGlsl} from './sky.js';

const fail=message=>{throw new TypeError('clear bodies: '+message);};
/** A mirror shows a little more than the eye sees: rough water sends some of its rays out of the picture. */
const MARGIN=1.25;

const FOLLOWING=`
varying vec3 cbWorld;
uniform sampler2D cbScene, cbSceneDepth, cbNear, cbNearDepth, cbFar, cbFarDepth, cbMirror, cbMirrorDepth;
uniform samplerCube cbAround;
uniform mat4 cbEye, cbEyeBack, cbGlass, cbGlassBack;
uniform vec4 cbPlane, cbBall;
uniform vec3 cbAbsorbs, cbEmpty;
uniform float cbIor, cbShare, cbPixel, cbDisc;

${FACING}
${meeting('Scene', 'cbSceneDepth', 'cbEye', 'cbEyeBack')}
#ifdef CB_MIRROR
${meeting('Mirror', 'cbMirrorDepth', 'cbGlass', 'cbGlassBack')}
#endif
${SIDES}// What a picture shows there. Where that is the sky, it is worked out for the way of the ray and not for that of the eye;
// 'disc' is whether the sun shows in it.
vec3 cbShown(vec4 seen, vec3 along, float disc) {
  #ifdef CB_SKY
    if (seen.a <= 0.) return skyLight(along, disc);
  #endif
  return seen.rgb;
}
// How large a pixel is where 'p' is.
float cbPixelAt(vec3 p) { return cbPixel * (cbEye * vec4(p, 1.)).w; }
// The light that comes to a face of the body from outside, along a ray followed backwards.
vec3 cbSentFrom(vec3 from, vec3 along, float disc) {
  #ifdef CB_MIRROR
    if (dot(cbPlane.xyz, along) > 0.) {
      vec2 at;
      vec3 face;
      cbMirrorMeet(from, along, at, face);
      #ifdef CB_AROUND
        if (any(lessThan(at, vec2(0.))) || any(greaterThan(at, vec2(1.)))) return cbShown(textureCube(cbAround, along), along, disc);
      #endif
      return cbShown(texture2D(cbMirror, at), along, disc);
    }
  #endif
  #ifdef CB_AROUND
    return cbShown(textureCube(cbAround, along), along, disc);
  #else
    return cbShown(vec4(cbEmpty, 0.), along, disc);
  #endif
}
#ifdef CB_FACETS
uniform uvec4 cbEven[CB_FACETS];
uniform float cbRough;
uint cbMixed(uint h) {
  h = (h ^ (h >> 16)) * 0x7feb352du;
  h = (h ^ (h >> 15)) * 0x846ca68bu;
  return h ^ (h >> 16);
}
// One of the facets that a face shows towards 'eye' (Dupuy and Benyoub, 2023), the same as the tracer's in the same pixel.
vec3 cbFacet(vec3 n, vec3 eye, int which, int faces, uint pixel) {
  uvec2 at = faces % 2 == 0 ? cbEven[which].xy : cbEven[which].zw, moved = uvec2(cbMixed(pixel ^ cbMixed(uint(2 * faces))), cbMixed(pixel ^ cbMixed(uint(2 * faces + 1))));
  vec2 u = vec2(at + moved) / 4294967296.;
  float s = n.z + .3 * n.x + .17 * n.y < 0. ? -1. : 1., a = -1. / (s + n.z), b = n.x * n.y * a;
  vec3 x = vec3(1. + s * n.x * n.x * a, s * b, -s * n.x), y = vec3(b, s + n.y * n.y * a, -n.y);
  vec3 seen = normalize(vec3(dot(eye, x) * cbRough, dot(eye, y) * cbRough, dot(eye, n)));
  float turn = 6.283185307179586 * u.x, up = (1. - u.y) * (1. + seen.z) - seen.z, across = sqrt(max(0., 1. - up * up));
  vec3 h = seen + vec3(across * cos(turn), across * sin(turn), up);
  return normalize(x * h.x * cbRough + y * h.y * cbRough + n * max(h.z, 0.));
}
// A flat piece of the scene, as one ray found it: where, which way it looks, and in which picture. None: the light is the same that way.
struct CbFlat { vec3 at, face; bool any; };
float cbReach(vec3 point, vec3 face, vec3 from, vec3 along) {
  float falls = dot(along, face);
  return abs(falls) < 1e-5 ? -1. : dot(point - from, face) / falls;
}
vec3 cbRead(sampler2D picture, mat4 view, CbFlat flat_, vec3 from, vec3 along, vec2 else_, float disc) {
  float far = flat_.any ? cbReach(flat_.at, flat_.face, from, along) : -1.;
  if (far <= 0.) return cbShown(texture2D(picture, else_), along, disc);
  vec4 shown = view * vec4(from + along * far, 1.);
  vec2 at = shown.xy / shown.w * .5 + .5;
  return cbShown(texture2D(picture, at), along, disc);
}
vec3 cbAbove(CbFlat above, vec3 from, vec3 along, vec2 else_, float disc) {
  #ifdef CB_MIRROR
    if (dot(cbPlane.xyz, along) > 0.) return cbRead(cbMirror, cbGlass, above, from, along, else_, disc);
  #endif
  #ifdef CB_AROUND
    return cbShown(textureCube(cbAround, along), along, disc);
  #else
    return cbShown(vec4(cbEmpty, 0.), along, disc);
  #endif
}
// One stretch of the way of a smooth ray in the body: the side it comes to, or what stands in the liquid, and what is beyond.
struct CbLeg { vec3 at, side; CbFlat beyond; vec2 look; int kind; };
const int CB_LEGS = 4, CB_TURNED = 12, CB_FAR = 0, CB_SEEN = 1, CB_STANDS = 2;
CbFlat cbBeyond(int kind, vec3 from, vec3 along, inout vec2 at) {
  vec3 face = -along;
  float met = -1.;
  if (kind == CB_FAR) met = cbSceneMeet(from, along, at, face);
  #ifdef CB_MIRROR
    else if (dot(cbPlane.xyz, along) > 0.) met = cbMirrorMeet(from, along, at, face);
  #endif
  return CbFlat(from + along * met, face, met >= 0.);
}
// Through the facets of a rough body. They go from side to side as the ray of a smooth one does, or to where the sides are when
// that is known, and see the same flat things.
void cbFacets(vec3 d, vec3 n, vec3 into, vec3 tint, out vec3 through, out vec3 back) {
  ivec2 size = textureSize(cbScene, 0), place = ivec2(gl_FragCoord.xy);
  uint pixel = cbMixed(uint(place.x) ^ cbMixed(uint(size.y - 1 - place.y) ^ cbMixed(0u)));
  vec3 along, bent, face, look, here = into;
  vec2 at = vec2(.5), aboveAt = vec2(.5);
  CbFlat above = cbBeyond(CB_SEEN, into, reflect(d, n), aboveAt);
  CbLeg legs[CB_LEGS];
  int count = 0;
  cbFace(d, n, 1., cbIor, along);
  for (int leg = 0; leg < CB_LEGS; leg++) {
    float far;
    bool near = cbLeave(here, along, far, face);
    float met = cbSceneMeet(here, along, at, look);
    count++;
    if (cbStands(met, far, cbPixelAt(here))) {
      legs[leg] = CbLeg(here + along * met, look, CbFlat(here + along * met, look, true), at, CB_STANDS);
      break;
    }
    here += along * far;
    // Past the critical angle the facets still let some out: about straight on.
    if (cbFace(along, face, cbIor, 1., bent) >= 1.) bent = normalize(along - .9 * dot(along, face) * face);
    int kind = near ? CB_SEEN : CB_FAR;
    CbFlat beyond = cbBeyond(kind, here, bent, at);
    legs[leg] = CbLeg(here, face, beyond, at, kind);
    along = reflect(along, face);
  }
  through = back = vec3(0.);
  for (int which = 0; which < CB_FACETS; which++) {
    vec3 h = cbFacet(n, -d, which, 0, pixel), left = tint;
    here = into;
    float kept = cbFace(d, h, 1., cbIor, along);
    if (kept < 1. && dot(along, n) >= 0.) kept = cbFace(d, n, 1., cbIor, along);
    vec3 away = reflect(d, h);
    if (dot(away, n) <= 0.) away = reflect(d, n);
    back += kept * cbAbove(above, here, away, aboveAt, cbDisc);
    left *= 1. - kept;
    for (int leg = 0; leg < CB_TURNED; leg++) {
      // Light that facets keep turning back goes on between the last two sides.
      CbLeg to = legs[leg < count ? leg : max(0, count - 2 + (leg - count) % 2)];
      float way = max(0., cbReach(to.at, to.side, here, along));
      #ifdef CB_SOLID
        if (to.kind != CB_STANDS) to.kind = cbLeave(here, along, way, to.side) ? CB_SEEN : CB_FAR;
      #endif
      here += along * way;
      left *= exp(-cbAbsorbs * way);
      if (to.kind == CB_STANDS) { through += left * cbRead(cbScene, cbEye, to.beyond, here - along * way, along, to.look, 1.); break; }
      h = cbFacet(to.side, -along, which, leg + 1, pixel);
      kept = cbFace(along, h, cbIor, 1., bent);
      if (kept < 1. && dot(bent, to.side) >= 0.) kept = cbFace(along, to.side, cbIor, 1., bent);
      if (kept < 1.) through += left * (1. - kept) * (to.kind == CB_FAR ? cbRead(cbScene, cbEye, to.beyond, here, bent, to.look, 1.) : cbAbove(to.beyond, here, bent, to.look, 1.));
      left *= kept;
      if (max(left.r, max(left.g, left.b)) < 1e-3) break;
      away = reflect(along, h);
      along = dot(away, to.side) > 0. ? away : reflect(along, to.side);
    }
  }
  through /= float(CB_FACETS);
  back /= float(CB_FACETS);
}
#endif
void cbLight(vec3 normal, vec3 tint, out vec3 through, out vec3 back) {
  vec3 d = isOrthographic ? -vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z) : normalize(cbWorld - cameraPosition);
  vec3 n = normalize((vec4(normal, 0.) * viewMatrix).xyz);
  if (dot(d, n) > -1e-3) { n = normalize(cross(dFdx(cbWorld), dFdy(cbWorld))); n = dot(d, n) > 0. ? -n : n; }
  vec3 here = cbWorld, along, bent, face, look;
  #ifdef CB_SOLID
    here += d * cbCross(here, d, -1., face);
    #if !defined(USE_NORMALMAP) && !defined(USE_BUMPMAP)
      n = face;
    #endif
  #endif
  #ifdef CB_FACETS
    cbFacets(d, n, here, tint, through, back);
    return;
  #endif
  float kept = cbFace(d, n, 1., cbIor, along);
  back = kept * cbSentFrom(here, reflect(d, n), cbDisc);
  through = vec3(0.);
  // What is still in the body, from face to face: some leaves at each.
  vec3 left = tint * (1. - kept);
  for (int leg = 0; leg < 12; leg++) {
    float far;
    vec2 at;
    bool near = cbLeave(here, along, far, face);
    // Something that stands in the liquid is met before its side.
    float met = cbSceneMeet(here, along, at, look);
    if (cbStands(met, far, cbPixelAt(here))) {
      through += left * exp(-cbAbsorbs * met) * cbShown(texture2D(cbScene, at), along, 1.);
      return;
    }
    here += along * far;
    left *= exp(-cbAbsorbs * far);
    kept = cbFace(along, face, cbIor, 1., bent);
    if (kept < 1.) {
      vec3 light;
      if (near) light = cbSentFrom(here, bent, 1.);
      else { cbSceneMeet(here, bent, at, look); light = cbShown(texture2D(cbScene, at), bent, 1.); }
      through += left * (1. - kept) * light;
    }
    left *= kept;
    if (max(left.r, max(left.g, left.b)) < 1e-3) return;
    along = reflect(along, face);
  }
}`;
const LIT=`
{
  vec3 cbThrough, cbBack;
  cbLight(normal, diffuseColor.rgb, cbThrough, cbBack);
  totalDiffuse = mix(totalDiffuse, cbThrough, cbShare);
  // What a sky lights it with from all around is in those rays already.
  totalSpecular += (cbBack - reflectedLight.indirectSpecular) * cbShare;
}`;
/**
 * The flat faces of a mesh in its own frame: of the triangles turned within 30° of each axis, their area, their plane,
 * and how far they stray from it against their own size. A face that strays more than a fiftieth is no mirror. `whole`
 * is the area of all the triangles.
 */
export function flatFaces(geometry){
  const position=geometry?.getAttribute?.('position');
  if(!(geometry instanceof BufferGeometry)||!position)fail('expected a geometry');
  const index=geometry.index, count=index?index.count:position.count, corner=[new Vector3(),new Vector3(),new Vector3()], side=new Vector3(), normal=new Vector3();
  const groups=[0,1,2,3,4,5].map(k=>({axis:new Vector3().setComponent(k>>1,k&1?-1:1),area:0,normal:new Vector3(),centre:new Vector3(),members:[]}));
  let whole=0;
  for(let k=0;k+2<count;k+=3){
    corner.forEach((v,c)=>v.fromBufferAttribute(position,index?index.getX(k+c):k+c));
    normal.subVectors(corner[1],corner[0]).cross(side.subVectors(corner[2],corner[0]));
    const area=normal.length()/2;
    if(!(area>0))continue;
    whole+=area;
    const group=groups.find(({axis})=>axis.dot(normal)>2*area*Math.cos(Math.PI/6));
    if(!group)continue;
    group.area+=area;group.normal.addScaledVector(normal,.5);
    for(const v of corner){group.centre.addScaledVector(v,area/3);group.members.push(v.clone());}
  }
  const flat=groups.filter(({area})=>area>0).map(({area,normal,centre,members})=>{
    normal.normalize();centre.divideScalar(area);
    const strays=Math.sqrt(members.reduce((sum,v)=>sum+normal.dot(side.subVectors(v,centre))**2,0)/members.length)/Math.sqrt(area);
    return {normal,centre,area,strays};
  }).filter(({strays})=>strays<.02);
  return Object.assign(flat,{whole});
}

/** The eye behind a mirror: an ordinary camera that sees the scene as the mirror shows it, a little wider. */
function mirrored(camera,plane){
  const {normal:n,constant:c}=plane, turn=new Matrix4().set(
    1-2*n.x*n.x,-2*n.x*n.y,-2*n.x*n.z,-2*n.x*c, -2*n.x*n.y,1-2*n.y*n.y,-2*n.y*n.z,-2*n.y*c, -2*n.x*n.z,-2*n.y*n.z,1-2*n.z*n.z,-2*n.z*c, 0,0,0,1);
  const flip=new Matrix4().makeScale(-1,1,1), glass=camera.isOrthographicCamera?new OrthographicCamera():new PerspectiveCamera();
  glass.matrixAutoUpdate=glass.matrixWorldAutoUpdate=false;
  glass.matrixWorldInverse.copy(flip).multiply(camera.matrixWorldInverse).multiply(turn);
  glass.matrixWorld.copy(glass.matrixWorldInverse).invert();
  glass.projectionMatrix.makeScale(1/MARGIN,1/MARGIN,1).multiply(flip).multiply(camera.projectionMatrix).multiply(flip);
  glass.projectionMatrixInverse.copy(glass.projectionMatrix).invert();
  Object.assign(glass,{near:camera.near,far:camera.far});glass.layers.mask=camera.layers.mask;
  return glass;
}

/**
 * Draws the clear meshes of a scene by following the light through them. Each has a `MeshPhysicalMaterial` with some
 * transmission, of which it takes the index, the tint, the absorption and the share; its `thickness` is not used. Call
 * `update()` before each frame; `dispose()` gives the meshes their materials back.
 */
export function createClearBodies(renderer,scene,camera,meshes,{around=128,facets=16,sky=null}={}){
  if(!renderer?.isWebGLRenderer||!scene?.isScene||!camera?.isCamera||!Array.isArray(meshes))fail('expected a WebGL renderer, a scene, a camera and meshes');
  if(!Number.isInteger(around)||around<16||around>1024)fail('around is 16 to 1024 texels');
  if(!Number.isInteger(facets)||facets<1||facets>256||facets&(facets-1))fail('facets is a power of two up to 256');
  for(const mesh of meshes)if(!mesh?.isMesh||!mesh.material?.isMeshPhysicalMaterial||!(mesh.material.transmission>0))fail('a clear mesh has one physical material that lets light through');
  const taker=photographer(renderer,scene), seen=taker.picture(), near=taker.picture({exact:true}), far=taker.picture({exact:true}), size=new Vector2(), mirrors=[];
  const shared={cbScene:{value:seen.texture},cbSceneDepth:{value:seen.depthTexture},cbNear:{value:near.texture},cbNearDepth:{value:near.depthTexture},cbFar:{value:far.texture},cbFarDepth:{value:far.depthTexture},
    cbEye:{value:new Matrix4()},cbEyeBack:{value:new Matrix4()},cbPixel:{value:0},cbEmpty:{value:new Color()},cbDisc:{value:1},...sky?.material.uniforms};
  const bodies=meshes.map(mesh=>{
    const given=mesh.material, clear=clearOf(given), own=given.clone();
    // Drawn with the opaque things: Three takes no picture of its own for it.
    Object.assign(own,{transmission:0,thickness:0,attenuationDistance:Infinity,transparent:false});
    const uniforms={...shared,cbIor:{value:clear.ior},cbShare:{value:clear.share},cbAbsorbs:{value:clear.keeps},cbPlane:{value:new Vector4()},cbBall:{value:new Vector4()},
      cbMirror:{value:null},cbMirrorDepth:{value:null},cbGlass:{value:new Matrix4()},cbGlassBack:{value:new Matrix4()},cbAround:{value:null},cbBody:{value:new Matrix4()},cbHalf:{value:new Vector3()}};
    // Smoother than this the tracer follows a face as a clean cut, and so do we.
    const rough=clear.rough>.045, body={mesh,given,own,uniforms,shows:'',cube:null};
    if(rough)Object.assign(uniforms,{cbRough:{value:clear.rough**2},cbEven:{value:evenly(facets)}});
    own.onBeforeCompile=(shader,...rest)=>{
      given.onBeforeCompile(shader,...rest);
      Object.assign(shader.uniforms,uniforms);
      const defines=[...body.shows.split(' ').filter(Boolean),'CB_LOOKS '+(body.shows.includes('CB_SHEET')?3:8),...(rough?['CB_FACETS '+facets]:[]),...(sky?['CB_SKY']:[])];
      swap(shader,'vertexShader','#include <common>','#include <common>'+PLACES);
      swap(shader,'vertexShader','#include <project_vertex>',PLACED);
      swap(shader,'fragmentShader','#include <lights_physical_pars_fragment>','#include <lights_physical_pars_fragment>\n'+defines.map(name=>'#define '+name+'\n').join('')+(sky?skyGlsl(sky):'')+FOLLOWING);
      swap(shader,'fragmentShader','#include <transmission_fragment>',LIT);
    };
    const key=given.customProgramCacheKey();
    own.customProgramCacheKey=()=>key+'/clear body/'+body.shows+(rough?facets:'')+(sky?.material.uniforms.skySun?'/day':sky?'/slope':'');
    mesh.material=own;
    return body;
  });
  const normal=new Vector3(), centre=new Vector3(), toEye=new Vector3(), sphere=new Sphere();
  // Of the flat faces that look at the eye, the widest from there is the mirror. Whatever else is seen needs what is all around.
  const looks=({mesh})=>{
    const {geometry,matrixWorld}=mesh, shape=shapeOf(geometry);
    if(mesh.isInstancedMesh){mesh.computeBoundingSphere();sphere.copy(mesh.boundingSphere);}else{if(!geometry.boundingSphere)geometry.computeBoundingSphere();sphere.copy(geometry.boundingSphere);}
    sphere.applyMatrix4(matrixWorld);
    let plane=null, most=0;
    const scale=matrixWorld.getMaxScaleOnAxis();
    if(!mesh.isInstancedMesh)for(const face of shape.flat){
      normal.copy(face.normal).transformDirection(matrixWorld);centre.copy(face.centre).applyMatrix4(matrixWorld);
      if(camera.isOrthographicCamera)camera.getWorldDirection(toEye).negate();else toEye.setFromMatrixPosition(camera.matrixWorld).sub(centre).normalize();
      const shown=normal.dot(toEye)*face.area*scale*scale;
      if(shown>most){most=shown;plane=new Plane().setFromNormalAndCoplanarPoint(normal,centre);}
    }
    // A sheet shows nothing but its flat face; a block has others, and a ball has none.
    const sheet=plane!==null&&shape.thin;
    return {plane,sheet,around:!sheet||shape.leans>.02,solid:mesh.isInstancedMesh?null:shape.solid};
  };
  const fit=target=>{if(target.width!==size.x||target.height!==size.y)target.setSize(size.x,size.y);return target;};
  let gone=false;
  return {
    /** Takes the pictures that the next frame looks at, from where the camera now is. */
    update(){
      if(gone)fail('disposed');
      if(!bodies.length)return;
      taker.session(()=>{
        renderer.getDrawingBufferSize(size);
        scene.updateMatrixWorld();if(camera.parent===null)camera.updateMatrixWorld();
        shared.cbEye.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);shared.cbEyeBack.value.copy(shared.cbEye.value).invert();
        shared.cbPixel.value=2/(size.y*camera.projectionMatrix.elements[5]);
        shared.cbEmpty.value.copy(scene.background?.isColor?scene.background:renderer.getClearColor(taker.clear));
        // Where a lamp stands for the sun, its highlight on a face is the disc that is seen there.
        shared.cbDisc.value=sky&&scene.environment?0:1;
        const cuts=renderer.clippingPlanes;
        let unknown;
        if(sky)sky.material.uniforms.cover.value=0;
        try{
          // Out of sight, but still there for the lamps that cast shadows.
          for(const {mesh} of bodies)mesh.material=taker.ghost;
          taker.shoot(fit(seen),camera);
          renderer.shadowMap.autoUpdate=false;
          let used=0;
          unknown=[];
          for(const body of bodies){
            const {plane,sheet,around:needs,solid}=looks(body), {uniforms,mesh}=body, shows=[plane&&'CB_MIRROR',needs&&'CB_AROUND',sheet&&'CB_SHEET',...(solid?['CB_SOLID',solid.name]:[])].filter(Boolean).join(' ');
            if(solid){uniforms.cbBody.value.copy(mesh.matrixWorld).invert();uniforms.cbHalf.value.set(...solid.half);}else unknown.push(mesh);
            uniforms.cbBall.value.set(...sphere.center.toArray(),sphere.radius);
            if(shows!==body.shows){body.shows=shows;body.own.needsUpdate=true;}
            if(plane){
              const mirror=fit(mirrors[used]??=taker.picture()), glass=mirrored(camera,plane);used++;
              renderer.clippingPlanes=[...cuts,plane];
              taker.shoot(mirror,glass);
              renderer.clippingPlanes=cuts;
              uniforms.cbPlane.value.set(...plane.normal.toArray(),plane.constant);uniforms.cbMirror.value=mirror.texture;uniforms.cbMirrorDepth.value=mirror.depthTexture;
              uniforms.cbGlass.value.multiplyMatrices(glass.projectionMatrix,glass.matrixWorldInverse);uniforms.cbGlassBack.value.copy(uniforms.cbGlass.value).invert();
            }
            if(needs){
              body.cube??=new CubeCamera(camera.near,camera.far,new WebGLCubeRenderTarget(around,{type:taker.light,generateMipmaps:true,minFilter:LinearMipmapLinearFilter}));
              body.cube.position.copy(sphere.center);
              taker.aim(body.cube.renderTarget);
              body.cube.update(renderer,scene);
              uniforms.cbAround.value=body.cube.renderTarget.texture;
            }
          }
        }finally{if(sky)sky.material.uniforms.cover.value=1;for(const {mesh,own} of bodies)mesh.material=own;}
        if(unknown.length)for(const [target,which] of [[near,'near'],[far,'far']])taker.alone(fit(target),camera,unknown,which);
      });
    },
    dispose(){
      if(gone)return;gone=true;
      for(const {mesh,given,own,cube} of bodies){if(mesh.material===own)mesh.material=given;own.dispose();cube?.renderTarget.dispose();}
      taker.dispose();
    },
  };
}

const shapes=new WeakMap();
// What the flat faces of a geometry say of it, looked at again when its points have moved.
function shapeOf(geometry){
  const {position,normal}=geometry.attributes, version=[position.uuid,position.version,geometry.index?.version].join();
  if(shapes.get(geometry)?.version!==version){
    const flat=flatFaces(geometry), whole=flat.whole, [first,second]=[...flat].sort((a,b)=>b.area-a.area), n=new Vector3();
    let leans=0;
    if(normal)for(let k=0;k<normal.count;k++){
      n.fromBufferAttribute(normal,k);
      const upright=Math.max(-1,...flat.map(face=>face.normal.dot(n)));
      if(upright>.5)leans=Math.max(leans,Math.sqrt(Math.max(0,1-upright*upright)));
    }
    // `thin`: two flat faces back to back hold nearly all of it. `leans`: the sine of the most that a point leans from them.
    shapes.set(geometry,{version,flat,leans,solid:solidOf(geometry),thin:second!==undefined&&first.normal.dot(second.normal)<-.95&&first.area+second.area>.9*whole});
  }
  return shapes.get(geometry);
}
