// The light of a lamp that clear bodies gather and spread behind them.
//
// Three takes a clear body that casts a shadow for a black one. Here the lamp's light is cut into thin beams on a square
// grid across its direction, one grid for each clear body, and each corner is followed as the tracer does: bent where it
// comes in, through the body, bent again where it leaves, and on to what it falls on. The beams are then drawn where they
// fall, each with the light it holds over the surface it covers, and added up in a picture that the lit materials look at:
// what falls on them is what comes straight from the lamp, where no clear body stands in the way, and what the picture says.
import {
  AddEquation, BufferAttribute, BufferGeometry, Color, CustomBlending, DoubleSide, Matrix4, Mesh, OneFactor, OrthographicCamera, Scene, ShaderChunk, ShaderMaterial, Sphere, Vector2, Vector3, Vector4,
} from 'three';
import {FACING,PLACED,PLACES,SIDES,clearOf,meeting,photographer,swap} from './clear-light.js';

const fail=message=>{throw new TypeError('caustics: '+message);};
/** How far around the bodies their light is looked for, in sizes of what the lamp sees of them. */
const SPREAD=1.5;

const FALLING=`
uniform sampler2D cbNear, cbNearDepth, cbFar, cbFarDepth, cbGroundDepth;
uniform mat4 cbEye, cbEyeBack, cbMap, cbMapBack;
uniform vec4 cbBall;
uniform vec3 cbAbsorbs, cbTint, cbDown;
uniform vec2 cbStep, cbTexelSize;
uniform float cbIor;
varying vec2 cbFrom;
varying vec3 cbHeld, cbCame, cbLeft;
varying vec2 cbWhole;
#define CB_LOOKS 4
${FACING}
${meeting('Ground','cbGroundDepth','cbMap','cbMapBack')}
${SIDES}
void main() {
  gl_Position = vec4(2., 2., 2., 1.);
  cbFrom = position.xy * cbStep;
  cbHeld = cbCame = cbLeft = vec3(0.);
  cbWhole = vec2(0.);
  ivec2 t = ivec2(position.xy);
  float depth = texelFetch(cbNearDepth, t, 0).r;
  if (depth >= 1.) return;
  vec4 side = texelFetch(cbNear, t, 0);
  vec3 here = cbPlaceOf(cbEyeBack, t, vec2(textureSize(cbNearDepth, 0)), depth), n = normalize(side.xyz), along, bent, face, look;
  if (dot(n, cbDown) > -1e-3) return;
  here += cbDown * side.w / dot(n, cbDown);
  vec2 at;
  vec3 left = cbTint * (1. - cbFace(cbDown, n, 1., cbIor, along));
  // In the shade of something that lets nothing through, there is no light to bend.
  vec4 shown = cbMap * vec4(here, 1.);
  if (texelFetch(cbGroundDepth, cbTexel(cbMap, here, textureSize(cbGroundDepth, 0) - 1), 0).r < shown.z / shown.w * .5 + .5 - 1e-5) left = vec3(0.);
  for (int turn = 0; turn < 3; turn++) {
    float far;
    cbLeave(here, along, far, face);
    float met = cbGroundMeet(here, along, at, look);
    if (cbStands(met, far, max(cbTexelSize.x, cbTexelSize.y))) { here += along * met; left *= exp(-cbAbsorbs * met); face = vec3(1., 0., 0.); cbWhole = vec2(1., turn); break; }
    here += along * far;
    left *= exp(-cbAbsorbs * far);
    float kept = cbFace(along, face, cbIor, 1., bent);
    if (kept < 1.) {
      met = cbGroundMeet(here, bent, at, look);
      if (met < 0.) return;
      here += bent * met;
      left *= 1. - kept;
      cbWhole = vec2(1., turn);
      break;
    }
    along = reflect(along, face);
  }
  if (cbWhole.x == 0.) return;
  shown = cbMap * vec4(here, 1.);
  gl_Position = vec4(shown.xy / shown.w, 0., 1.);
  cbHeld = left;
  cbCame = n;
  cbLeft = face;
}`;
// The corners of a beam are in the varyings: what it covered before the body, over what it covers here.
const HELD=`
uniform vec2 cbTexelSize;
varying vec2 cbFrom;
varying vec3 cbHeld, cbCame, cbLeft;
varying vec2 cbWhole;
void main() {
  // Corners that came through different faces, or turned back inside more or less often, make no beam.
  if (cbWhole.x < .999 || dot(cbCame, cbCame) < .97 || dot(cbLeft, cbLeft) < .97 || abs(fract(cbWhole.y + .5) - .5) > 1e-3) discard;
  vec2 a = dFdx(cbFrom), b = dFdy(cbFrom);
  gl_FragColor = vec4(cbHeld * min(abs(a.x * b.y - a.y * b.x) / (cbTexelSize.x * cbTexelSize.y), 1e4), 1.);
}`;
/** What comes from the lamp to a place, `vec3 cbFromLamp(vec3 place)`, for each unit it sends: straight where no clear body stands in the way, gathered where one bends it. */
export const FROM_LAMP=`
uniform sampler2D cbGathered, cbShadeDepth;
uniform mat4 cbLamp;
vec3 cbFromLamp(vec3 place) {
  vec4 shown = cbLamp * vec4(place, 1.);
  vec3 at = shown.xyz / shown.w * .5 + .5;
  if (any(lessThan(at.xy, vec2(0.))) || any(greaterThan(at.xy, vec2(1.)))) return vec3(1.);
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
  // Where beams are narrower than a texel some fall between two: its neighbours make up for it.
  vec2 half_ = .5 / vec2(last + 1);
  vec3 sum = texture2D(cbGathered, at.xy - half_).rgb + texture2D(cbGathered, at.xy + half_).rgb + texture2D(cbGathered, at.xy + vec2(half_.x, -half_.y)).rgb + texture2D(cbGathered, at.xy + vec2(-half_.x, half_.y)).rgb;
  return vec3(open) + gathers * .25 * sum;
}`;
const SHADED='directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]';

/** A grid of points `side` by `side`, told by their numbers, with two triangles between each four. */
function net(side){
  const points=new Float32Array(3*side*side), indices=new Uint32Array(6*(side-1)**2);
  for(let k=0;k<side*side;k++){points[3*k]=k%side;points[3*k+1]=Math.floor(k/side);}
  for(let j=0,at=0;j<side-1;j++)for(let i=0;i<side-1;i++){
    const a=j*side+i;
    for(const v of [a,a+1,a+side,a+side,a+1,a+side+1])indices[at++]=v;
  }
  return new BufferGeometry().setAttribute('position',new BufferAttribute(points,3)).setIndex(new BufferAttribute(indices,1));
}

/**
 * Lets the clear `meshes` of a scene bend the light of `lamp`, a directional light that casts shadows, on what receives
 * them. Each has a `MeshPhysicalMaterial` with some transmission; the lamp no longer takes them for opaque. `size` is
 * that of the picture of what falls, in texels, and `grid` how many beams a body is cut into, each way. Call `update()`
 * before each frame, and first of all; `dispose()` gives the materials and the shadows back.
 */
export function createCaustics(renderer,scene,lamp,meshes,{size=1024,grid=Math.min(512,size/4)}={}){
  if(!renderer?.isWebGLRenderer||!scene?.isScene||!lamp?.isDirectionalLight||!Array.isArray(meshes))fail('expected a WebGL renderer, a scene, a directional light and meshes');
  if(!Number.isInteger(size)||size<64||size>4096||!Number.isInteger(grid)||grid<16||grid>1024)fail('size is 64 to 4096 texels, and grid 16 to 1024 beams');
  const taker=photographer(renderer,scene), gathered=taker.picture({width:size}), shade=taker.picture({width:size,exact:true}), ground=taker.picture({width:size,exact:true}), near=taker.picture({width:grid,exact:true}), far=taker.picture({width:grid,exact:true});
  const points=net(grid), map=new OrthographicCamera(), eye=new OrthographicCamera(), black=new Color(0);
  const uniforms={cbNear:{value:near.texture},cbNearDepth:{value:near.depthTexture},cbFar:{value:far.texture},cbFarDepth:{value:far.depthTexture},cbGroundDepth:{value:ground.depthTexture},
    cbEye:{value:new Matrix4()},cbEyeBack:{value:new Matrix4()},cbMap:{value:new Matrix4()},cbMapBack:{value:new Matrix4()},cbBall:{value:new Vector4()},cbAbsorbs:{value:new Vector3()},cbTint:{value:new Color()},
    cbDown:{value:new Vector3()},cbStep:{value:new Vector2()},cbTexelSize:{value:new Vector2()},cbIor:{value:1}};
  const beams=new ShaderMaterial({uniforms,vertexShader:FALLING,fragmentShader:HELD,side:DoubleSide,depthTest:false,depthWrite:false,transparent:true,blending:CustomBlending,blendEquation:AddEquation,blendSrc:OneFactor,blendDst:OneFactor});
  const falls=new Mesh(points,beams), page=new Scene();
  falls.frustumCulled=false;page.add(falls);
  const bodies=meshes.map(mesh=>{
    if(!mesh?.isMesh||mesh.isInstancedMesh||!mesh.material?.isMeshPhysicalMaterial||!(mesh.material.transmission>0))fail('a clear mesh has one physical material that lets light through, and no instances');
    const cast=mesh.castShadow;
    mesh.castShadow=false;
    return {mesh,cast,clear:clearOf(mesh.material)};
  });
  const clear=new Set(meshes), told={cbGathered:{value:gathered.texture},cbShadeDepth:{value:shade.depthTexture},cbLamp:uniforms.cbMap}, dressed=new Map();
  // Every material that receives shadows asks what comes from the lamp.
  scene.traverse(mesh=>{
    if(!mesh.isMesh||!mesh.receiveShadow||clear.has(mesh))return;
    for(const material of [mesh.material].flat()){
      if(dressed.has(material)||!material.lights&&!material.isMeshStandardMaterial)continue;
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
      now.push(mesh.id,mesh.geometry.id,position.version,position.count,index?.version??0,mesh.instanceMatrix?.version??0,mesh.isSkinnedMesh||mesh.morphTargetInfluences?.length?++turns:0,...mesh.matrixWorld.elements);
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
      last=now;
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
        renderer.setRenderTarget(gathered);
        const color=renderer.getClearColor(new Color()), alpha=renderer.getClearAlpha();
        renderer.setClearColor(black,0);renderer.clear();
        renderer.autoClear=false;
        for(const {mesh,clear:{ior,tint,share,keeps}} of bodies){
          if(!mesh.visible)continue;
          const seen=extent(mesh,empty()), wide=[0,1,2].map(at=>1e-3*(seen[at][1]-seen[at][0])+1e-6);
          const box=seen.map(([low,high],at)=>[low-wide[at],high+wide[at]]);
          aim(eye,box,uniforms.cbEye.value,uniforms.cbEyeBack.value);
          renderer.autoClear=true;
          taker.alone(near,eye,[mesh],'near');taker.alone(far,eye,[mesh],'far');
          renderer.autoClear=false;
          if(!mesh.geometry.boundingSphere)mesh.geometry.computeBoundingSphere();
          sphere.copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
          uniforms.cbBall.value.set(...sphere.center.toArray(),sphere.radius);
          uniforms.cbStep.value.set((box[0][1]-box[0][0])/grid,(box[1][1]-box[1][0])/grid);
          uniforms.cbIor.value=ior;uniforms.cbAbsorbs.value.copy(keeps);uniforms.cbTint.value.copy(tint).multiplyScalar(share);
          renderer.setRenderTarget(gathered);
          renderer.render(page,map);
        }
        renderer.setClearColor(color,alpha);
      });
      globalThis.cbProbe={renderer,gathered,near,far};
    },
    dispose(){
      if(gone)return;gone=true;
      for(const {mesh,cast} of bodies)mesh.castShadow=cast;
      for(const [material,own] of dressed){Object.assign(material,own);material.needsUpdate=true;}
      points.dispose();beams.dispose();taker.dispose();
    },
  };
}
