// Clear bodies drawn by following the light through them.
//
// Three shows what is behind a clear body through one thickness for the whole of it, and nothing of the scene in its
// faces. Here every fragment follows its own ray, as the tracer does: bent where it comes in, led through the body to
// its far side, bent again where it leaves, then on to what stands behind; and what a face sends back is looked for
// in the scene. What the liquid keeps is counted along the way that was really gone through.
//
// A rasteriser can only look at pictures, so three are taken before each frame, all without the clear bodies: the
// scene from the eye, with its depth; the scene from the eye's place behind the mirror that the body's flat face
// makes, or all around a body that has none; and the far sides of the bodies. A ray meets what a picture shows as if
// it were flat there, and looks again from where that leads: exact on flat things after one look.
import {
  BackSide, BufferGeometry, Color, CubeCamera, DepthTexture, FloatType, FrontSide, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshBasicMaterial,
  NearestFilter, OrthographicCamera, PerspectiveCamera, Plane, ShaderMaterial, Sphere, UnsignedByteType, Vector2, Vector3, Vector4, WebGLCubeRenderTarget, WebGLRenderTarget,
} from 'three';

const fail=message=>{throw new TypeError('clear bodies: '+message);};
/** The layer that shows the far sides of the bodies alone, for the time of one picture. */
const LAYER=30;
/** A mirror shows a little more than the eye sees: rough water sends some of its rays out of the picture. */
const MARGIN=1.25;

const PLACES=`
varying vec3 cbWorld;`;
const PLACED=`
#include <project_vertex>
{
  vec4 cbPlace = vec4(transformed, 1.);
  #ifdef USE_BATCHING
    cbPlace = batchingMatrix * cbPlace;
  #endif
  #ifdef USE_INSTANCING
    cbPlace = instanceMatrix * cbPlace;
  #endif
  cbWorld = (modelMatrix * cbPlace).xyz;
}`;
const FOLLOWING=`
varying vec3 cbWorld;
uniform sampler2D cbScene, cbSceneDepth, cbNear, cbNearDepth, cbFar, cbFarDepth, cbMirror, cbMirrorDepth;
uniform samplerCube cbAround;
uniform mat4 cbEye, cbEyeBack, cbGlass, cbGlassBack;
uniform vec4 cbPlane;
uniform vec3 cbAbsorbs, cbEmpty;
uniform float cbIor, cbShare;

vec3 cbPlaceOf(mat4 back, ivec2 at, vec2 size, float depth) {
  vec4 p = back * vec4((vec2(at) + .5) / size * 2. - 1., depth * 2. - 1., 1.);
  return p.xyz / p.w;
}
ivec2 cbTexel(mat4 view, vec3 p, ivec2 last) {
  vec4 shown = view * vec4(p, 1.);
  return clamp(ivec2((shown.xy / shown.w * .5 + .5) * vec2(last + 1)), ivec2(0), last);
}
// What one face sends back of the light that comes along d, and the way the rest is bent (Snell, Fresnel, unpolarised).
float cbFace(vec3 d, vec3 n, float from, float to, out vec3 bent) {
  bent = d;
  if (from == to) return 0.;
  float ratio = from / to, near = clamp(-dot(d, n), 0., 1.), left = 1. - ratio * ratio * (1. - near * near);
  if (left <= 0.) return 1.;
  float far = sqrt(left), s = (from * near - to * far) / (from * near + to * far), p = (to * near - from * far) / (to * near + from * far);
  bent = normalize(ratio * d + (ratio * near - far) * n);
  return .5 * (s * s + p * p);
}
// How far the ray goes before it meets what the picture shows, −1 when nothing is ahead of it. 'at' is where to look.
float cbMeet(sampler2D depths, mat4 view, mat4 back, vec3 from, vec3 along, out vec2 at) {
  ivec2 last = textureSize(depths, 0) - 1;
  vec2 size = vec2(last + 1);
  float far = 0.;
  bool met = false;
  for (int look = 0; look < 3; look++) {
    ivec2 t = clamp(cbTexel(view, from + along * far, last), ivec2(1), max(last - 1, ivec2(1)));
    float depth = texelFetch(depths, t, 0).r;
    at = (vec2(t) + .5) / size;
    if (depth >= 1.) return -1.;
    vec3 here = cbPlaceOf(back, t, size, depth), side[2];
    for (int k = 0; k < 2; k++) {
      ivec2 step = k == 0 ? ivec2(1, 0) : ivec2(0, 1);
      float ahead = texelFetch(depths, t + step, 0).r, behind = texelFetch(depths, t - step, 0).r;
      side[k] = abs(ahead - depth) < abs(behind - depth) ? cbPlaceOf(back, t + step, size, ahead) - here : here - cbPlaceOf(back, t - step, size, behind);
    }
    vec3 face = normalize(cross(side[0], side[1]));
    float falls = dot(along, face);
    if (abs(falls) < 1e-4) break;
    far = dot(here - from, face) / falls;
    met = far > 0.;
    far = max(far, 0.);
  }
  vec4 shown = view * vec4(from + along * far, 1.);
  at = shown.xy / shown.w * .5 + .5;
  return met ? far : -1.;
}
// The plane that a side of the body has where the ray has come to, met further on than 'far' was: false when it is not left there.
bool cbSide(sampler2D faces, sampler2D depths, vec3 from, vec3 along, inout float far, inout vec3 face) {
  ivec2 last = textureSize(depths, 0) - 1, t = cbTexel(cbEye, from + along * max(far, 0.), last);
  float depth = texelFetch(depths, t, 0).r;
  if (depth >= 1.) return false;
  vec3 n = normalize(texelFetch(faces, t, 0).xyz);
  float falls = dot(along, n);
  if (falls < 1e-4) return false;
  float next = max(0., dot(cbPlaceOf(cbEyeBack, t, vec2(last + 1), depth) - from, n) / falls);
  if (far >= 0. && next >= far) return false;
  far = next;
  face = -n;
  return true;
}
// How far the ray goes in the body and the face it comes to: of the planes it would leave by, the nearest. True for one that the eye sees.
bool cbLeave(vec3 from, vec3 along, out float far, out vec3 face) {
  bool near = false;
  far = -1.;
  face = -along;
  for (int look = 0; look < 4; look++) {
    bool behind = cbSide(cbFar, cbFarDepth, from, along, far, face), before = cbSide(cbNear, cbNearDepth, from, along, far, face);
    if (before) near = true; else if (behind) near = false; else if (look > 0) break;
  }
  far = max(far, 0.);
  return near;
}
// The light that comes to a face of the body from outside, along a ray followed backwards.
vec3 cbSentFrom(vec3 from, vec3 along) {
  #ifdef CB_MIRROR
    if (dot(cbPlane.xyz, along) > 0.) {
      vec2 at;
      cbMeet(cbMirrorDepth, cbGlass, cbGlassBack, from, along, at);
      return texture2D(cbMirror, at).rgb;
    }
  #endif
  #ifdef CB_AROUND
    return textureCube(cbAround, along).rgb;
  #else
    return cbEmpty;
  #endif
}
void cbLight(vec3 normal, vec3 tint, out vec3 through, out vec3 back) {
  vec3 d = isOrthographic ? -vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z) : normalize(cbWorld - cameraPosition);
  vec3 n = normalize((vec4(normal, 0.) * viewMatrix).xyz);
  if (dot(d, n) > -1e-3) { n = normalize(cross(dFdx(cbWorld), dFdy(cbWorld))); n = dot(d, n) > 0. ? -n : n; }
  vec3 here = cbWorld, along, bent, face;
  float kept = cbFace(d, n, 1., cbIor, along);
  back = kept * cbSentFrom(here, reflect(d, n));
  through = vec3(0.);
  // What is still in the body, from face to face: some leaves at each.
  vec3 left = tint * (1. - kept);
  for (int leg = 0; leg < 5; leg++) {
    float far;
    vec2 at;
    bool near = cbLeave(here, along, far, face);
    // Something that stands in the liquid is met before its side.
    float met = cbMeet(cbSceneDepth, cbEye, cbEyeBack, here, along, at);
    if (met >= 0. && met < far * (1. - 1e-4)) {
      through += left * exp(-cbAbsorbs * met) * texture2D(cbScene, at).rgb;
      return;
    }
    here += along * far;
    left *= exp(-cbAbsorbs * far);
    kept = cbFace(along, face, cbIor, 1., bent);
    if (kept < 1.) {
      vec3 light;
      if (near) light = cbSentFrom(here, bent);
      else { cbMeet(cbSceneDepth, cbEye, cbEyeBack, here, bent, at); light = texture2D(cbScene, at).rgb; }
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
  totalSpecular += cbBack * cbShare;
}`;
const swap=(shader,stage,from,to)=>{
  if(!shader[stage].includes(from))fail('this version of Three has no '+from);
  shader[stage]=shader[stage].replace(from,to);
};

const faces=side=>new ShaderMaterial({side,
  vertexShader:`varying vec3 face;
void main() {
  mat4 placed = modelMatrix;
  #ifdef USE_INSTANCING
    placed = placed * instanceMatrix;
  #endif
  face = transpose(inverse(mat3(placed))) * normal;
  gl_Position = projectionMatrix * viewMatrix * placed * vec4(position, 1.);
}`,
  fragmentShader:'varying vec3 face;\nvoid main() { gl_FragColor = vec4(normalize(face), 1.); }'});

/**
 * The flat faces of a mesh in its own frame: of the triangles turned within 30° of each axis, their area, their plane,
 * and how far they stray from it against their own size. A face that strays more than a fiftieth is no mirror.
 */
export function flatFaces(geometry){
  const position=geometry?.getAttribute?.('position');
  if(!(geometry instanceof BufferGeometry)||!position)fail('expected a geometry');
  const index=geometry.index, count=index?index.count:position.count, corner=[new Vector3(),new Vector3(),new Vector3()], side=new Vector3(), normal=new Vector3();
  const groups=[0,1,2,3,4,5].map(k=>({axis:new Vector3().setComponent(k>>1,k&1?-1:1),area:0,normal:new Vector3(),centre:new Vector3(),members:[]}));
  for(let k=0;k+2<count;k+=3){
    corner.forEach((v,c)=>v.fromBufferAttribute(position,index?index.getX(k+c):k+c));
    normal.subVectors(corner[1],corner[0]).cross(side.subVectors(corner[2],corner[0]));
    const area=normal.length()/2;
    if(!(area>0))continue;
    const group=groups.find(({axis})=>axis.dot(normal)>2*area*Math.cos(Math.PI/6));
    if(!group)continue;
    group.area+=area;group.normal.addScaledVector(normal,.5);
    for(const v of corner){group.centre.addScaledVector(v,area/3);group.members.push(v.clone());}
  }
  return groups.filter(({area})=>area>0).map(({area,normal,centre,members})=>{
    normal.normalize();centre.divideScalar(area);
    const strays=Math.sqrt(members.reduce((sum,v)=>sum+normal.dot(side.subVectors(v,centre))**2,0)/members.length)/Math.sqrt(area);
    return {normal,centre,area,strays};
  }).filter(({strays})=>strays<.02);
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
export function createClearBodies(renderer,scene,camera,meshes,{around=128}={}){
  if(!renderer?.isWebGLRenderer||!scene?.isScene||!camera?.isCamera||!Array.isArray(meshes))fail('expected a WebGL renderer, a scene, a camera and meshes');
  if(!Number.isInteger(around)||around<16||around>1024)fail('around is 16 to 1024 texels');
  const light=renderer.extensions.has('EXT_color_buffer_float')||renderer.extensions.has('EXT_color_buffer_half_float')?HalfFloatType:UnsignedByteType;
  const picture=(samples=0)=>{
    const target=new WebGLRenderTarget(1,1,{type:light,samples,minFilter:LinearFilter,magFilter:LinearFilter});
    target.depthTexture=new DepthTexture(1,1,FloatType);
    return target;
  };
  const seen=picture(4), near=picture(), far=picture(), ghost=new MeshBasicMaterial({colorWrite:false,depthWrite:false,depthTest:false}), front=faces(FrontSide), back=faces(BackSide), size=new Vector2(), clear=new Color(), mirrors=[];
  for(const {texture} of [near,far])texture.minFilter=texture.magFilter=NearestFilter;
  const shared={cbScene:{value:seen.texture},cbSceneDepth:{value:seen.depthTexture},cbNear:{value:near.texture},cbNearDepth:{value:near.depthTexture},cbFar:{value:far.texture},cbFarDepth:{value:far.depthTexture},
    cbEye:{value:new Matrix4()},cbEyeBack:{value:new Matrix4()},cbEmpty:{value:new Color()}};
  const bodies=meshes.map(mesh=>{
    const given=mesh?.material;
    if(!mesh?.isMesh||!given?.isMeshPhysicalMaterial||!(given.transmission>0))fail('a clear mesh has one physical material that lets light through');
    // Drawn with the opaque things: Three takes no picture of its own for it.
    const own=given.clone(), distance=given.attenuationDistance, keeps=channel=>distance<Infinity?-Math.log(given.attenuationColor[channel])/distance:0;
    Object.assign(own,{transmission:0,thickness:0,attenuationDistance:Infinity,envMapIntensity:0,transparent:false});
    const uniforms={...shared,cbIor:{value:given.ior},cbShare:{value:given.transmission},cbAbsorbs:{value:new Vector3(keeps('r'),keeps('g'),keeps('b'))},
      cbPlane:{value:new Vector4()},cbMirror:{value:null},cbMirrorDepth:{value:null},cbGlass:{value:new Matrix4()},cbGlassBack:{value:new Matrix4()},cbAround:{value:null}};
    const body={mesh,given,own,uniforms,flat:mesh.isInstancedMesh?[]:flatFaces(mesh.geometry),shows:'',cube:null};
    own.onBeforeCompile=(shader,...rest)=>{
      given.onBeforeCompile(shader,...rest);
      Object.assign(shader.uniforms,uniforms);
      swap(shader,'vertexShader','#include <common>','#include <common>'+PLACES);
      swap(shader,'vertexShader','#include <project_vertex>',PLACED);
      swap(shader,'fragmentShader','#include <lights_physical_pars_fragment>','#include <lights_physical_pars_fragment>\n'+body.shows.split(' ').filter(Boolean).map(name=>'#define '+name+'\n').join('')+FOLLOWING);
      swap(shader,'fragmentShader','#include <transmission_fragment>',LIT);
    };
    const key=given.customProgramCacheKey();
    own.customProgramCacheKey=()=>key+'/clear body/'+body.shows;
    mesh.material=own;
    return body;
  });
  // The clear colour is told again before each picture: a picture holds light, the page holds what a screen shows.
  const shoot=(target,eye)=>{
    renderer.setRenderTarget(target);
    renderer.setClearColor(renderer.getClearColor(clear),renderer.getClearAlpha());
    renderer.render(scene,eye);
  };
  const normal=new Vector3(), centre=new Vector3(), toEye=new Vector3(), sphere=new Sphere(), planes=[];
  // Of the flat faces that look at the eye, the widest from there is the mirror. Whatever else is seen needs what is all around.
  const looks=body=>{
    const {mesh,flat}=body;
    if(!mesh.geometry.boundingSphere)mesh.geometry.computeBoundingSphere();
    sphere.copy(mesh.isInstancedMesh?(mesh.computeBoundingSphere(),mesh.boundingSphere):mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
    let best=null, most=0;
    const scale=mesh.matrixWorld.getMaxScaleOnAxis();
    for(const face of flat){
      normal.copy(face.normal).transformDirection(mesh.matrixWorld);centre.copy(face.centre).applyMatrix4(mesh.matrixWorld);
      if(camera.isOrthographicCamera)camera.getWorldDirection(toEye).negate();else toEye.setFromMatrixPosition(camera.matrixWorld).sub(centre).normalize();
      const shown=normal.dot(toEye)*face.area*scale*scale;
      if(shown>most){most=shown;best=new Plane().setFromNormalAndCoplanarPoint(normal,centre);}
    }
    // A sheet shows nothing but its flat face; a block has others, and a ball has none.
    const sheet=best&&flat.reduce((sum,{area})=>sum+area,0)>.9*areaOf(mesh.geometry)&&thin(mesh.geometry,flat);
    return {plane:best,around:!sheet};
  };
  let gone=false;
  return {
    /** Takes the pictures that the next frame looks at, from where the camera now is. */
    update(){
      if(gone)fail('disposed');
      if(!bodies.length)return;
      const target=renderer.getRenderTarget(), face=renderer.getActiveCubeFace(), level=renderer.getActiveMipmapLevel(), shadows=renderer.shadowMap.autoUpdate, cuts=renderer.clippingPlanes;
      const mask=camera.layers.mask, background=scene.background, over=scene.overrideMaterial, clears=renderer.autoClear;
      renderer.autoClear=true;
      renderer.getDrawingBufferSize(size);
      scene.updateMatrixWorld();if(camera.parent===null)camera.updateMatrixWorld();
      for(const each of [seen,near,far])if(each.width!==size.x||each.height!==size.y)each.setSize(size.x,size.y);
      shared.cbEye.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);shared.cbEyeBack.value.copy(shared.cbEye.value).invert();
      shared.cbEmpty.value.copy(background?.isColor?background:renderer.getClearColor(clear));
      try{
        // Out of sight, but still there for the lamps that cast shadows.
        for(const {mesh} of bodies)mesh.material=ghost;
        shoot(seen,camera);
        renderer.shadowMap.autoUpdate=false;
        let used=0;
        for(const body of bodies){
          const {plane,around:needs}=looks(body), {uniforms}=body, shows=[plane&&'CB_MIRROR',needs&&'CB_AROUND'].filter(Boolean).join(' ');
          if(shows!==body.shows){body.shows=shows;body.own.needsUpdate=true;}
          if(plane){
            const mirror=mirrors[used]??=picture(4), glass=mirrored(camera,plane);used++;
            if(mirror.width!==size.x||mirror.height!==size.y)mirror.setSize(size.x,size.y);
            planes[0]=plane;renderer.clippingPlanes=[...cuts,plane];
            shoot(mirror,glass);
            renderer.clippingPlanes=cuts;
            uniforms.cbPlane.value.set(...plane.normal.toArray(),plane.constant);uniforms.cbMirror.value=mirror.texture;uniforms.cbMirrorDepth.value=mirror.depthTexture;
            uniforms.cbGlass.value.multiplyMatrices(glass.projectionMatrix,glass.matrixWorldInverse);uniforms.cbGlassBack.value.copy(uniforms.cbGlass.value).invert();
          }
          if(needs){
            body.cube??=new CubeCamera(camera.near,camera.far,new WebGLCubeRenderTarget(around,{type:light,generateMipmaps:true,minFilter:LinearMipmapLinearFilter}));
            body.cube.position.copy(sphere.center);
            renderer.setRenderTarget(body.cube.renderTarget);
            renderer.setClearColor(renderer.getClearColor(clear),renderer.getClearAlpha());
            body.cube.update(renderer,scene);
            uniforms.cbAround.value=body.cube.renderTarget.texture;
          }
        }
        for(const {mesh,own} of bodies){mesh.material=own;mesh.layers.enable(LAYER);}
        camera.layers.set(LAYER);scene.background=null;
        for(const [target,only] of [[near,front],[far,back]]){scene.overrideMaterial=only;shoot(target,camera);}
      }finally{
        for(const {mesh,own} of bodies){mesh.material=own;mesh.layers.disable(LAYER);}
        camera.layers.mask=mask;scene.background=background;scene.overrideMaterial=over;
        renderer.clippingPlanes=cuts;renderer.shadowMap.autoUpdate=shadows;renderer.autoClear=clears;
        renderer.setRenderTarget(target,face,level);
        renderer.setClearColor(renderer.getClearColor(clear),renderer.getClearAlpha());
      }
    },
    dispose(){
      if(gone)return;gone=true;
      for(const {mesh,given,own,cube} of bodies){if(mesh.material===own)mesh.material=given;own.dispose();cube?.renderTarget.dispose();}
      for(const target of [seen,near,far,...mirrors]){target.depthTexture.dispose();target.dispose();}
      for(const material of [ghost,front,back])material.dispose();
    },
  };
}

const areas=new WeakMap();
function areaOf(geometry){
  if(!areas.has(geometry)){
    const position=geometry.getAttribute('position'), index=geometry.index, count=index?index.count:position.count, [a,b,c]=[new Vector3(),new Vector3(),new Vector3()];
    let sum=0;
    for(let k=0;k+2<count;k+=3){
      [a,b,c].forEach((v,at)=>v.fromBufferAttribute(position,index?index.getX(k+at):k+at));
      sum+=b.sub(a).cross(c.sub(a)).length()/2;
    }
    areas.set(geometry,sum);
  }
  return areas.get(geometry);
}
/** Two flat faces, back to back, hold nearly all of it. */
function thin(geometry,flat){
  const most=[...flat].sort((a,b)=>b.area-a.area).slice(0,2);
  return most.length===2&&most[0].normal.dot(most[1].normal)<-.95&&most[0].area+most[1].area>.9*areaOf(geometry);
}
