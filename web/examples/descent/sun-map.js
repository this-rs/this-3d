import * as THREE from 'three';

// What the trees around the eye leave of the sun, seen from the sun: a
// depth for each six centimetres. They stand still, so it is drawn again
// only when one has walked out of its middle.
const reach=64,size=2048,deep=190,keep=9;

export const sunMapGLSL=/* glsl */`
  uniform highp sampler2DShadow sunMap;
  uniform mat4 sunMatrix;
  uniform vec4 sunCentre;
  float sunTap(vec3 q){return texture(sunMap,q);}
  // x: the share of the sun that gets there. y: how far this is known.
  vec2 throughTrees(vec3 p,float off,float wide){
    float known=sunCentre.w*(1.-smoothstep(.80,.98,length(p-sunCentre.xyz)/${reach.toFixed(1)}));
    if(known<=0.)return vec2(1.,0.);
    vec3 q=(sunMatrix*vec4(p,1.)).xyz;
    q.z-=off/${(2*deep).toFixed(1)};
    if(wide<=0.)return vec2(sunTap(q),known);
    // The sun is a disc: what is ten metres up has an edge ten
    // centimetres wide.
    float r=wide/${(2*reach).toFixed(1)};
    float s=sunTap(q)*2.;
    s+=sunTap(q+vec3(r,.4*r,0.))+sunTap(q+vec3(-.4*r,r,0.))+sunTap(q+vec3(-r,-.4*r,0.))+sunTap(q+vec3(.4*r,-r,0.));
    return vec2(s/6.,known);
  }
`;

// For a plant of the ground, once for each: near the eye the spots of
// sun between the leaves, and further the broad shade of the forest.
export const undergrowthGLSL=/* glsl */`
  #ifdef CANOPY
    ${sunMapGLSL}
    uniform sampler2D forestMap;
    float undergrowth(vec3 p){
      float broad=texture(forestMap,p.xz/1024.+.5).r;
      vec2 near=throughTrees(p+vec3(0.,.12,0.),.12,.16);
      return .50+.50*mix(broad*broad,near.x,near.y);
    }
  #else
    float undergrowth(vec3 p){return 1.;}
  #endif
`;

export function createSunMap(sun,renderer){
  const depth=new THREE.DepthTexture(size,size,THREE.UnsignedIntType);
  depth.compareFunction=THREE.LessEqualCompare;
  depth.minFilter=depth.magFilter=THREE.LinearFilter;
  const target=new THREE.WebGLRenderTarget(size,size,{depthTexture:depth,generateMipmaps:false});
  const camera=new THREE.OrthographicCamera(-reach,reach,reach,-reach,0,2*deep);
  const uniforms={sunMap:{value:depth},sunMatrix:{value:new THREE.Matrix4()},sunCentre:{value:new THREE.Vector4()}};
  const bias=new THREE.Matrix4().set(.5,0,0,.5,0,.5,0,.5,0,0,.5,.5,0,0,0,1);
  const scene=new THREE.Scene(),centre=uniforms.sunCentre.value;
  const eye=new THREE.Vector3(),step=2*reach/size;
  let stale=true;
  // A comparing sampler must never meet a texture that does not exist:
  // clear it once, long before there is anything to draw in it.
  function clear(){
    stale=true;
    centre.w=0;
    // What a lost context makes is dead, and is not to be kept: the one
    // that comes back asks again.
    if(renderer.getContext?.().isContextLost())return;
    const prior=renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.setRenderTarget(prior);
  }
  clear();
  // Here and not in the view: a context can go while the view around this
  // is still being made, and what it held would be deleted from the next.
  function forget(){target.dispose();depth.dispose();}
  renderer.domElement?.addEventListener('webglcontextlost',forget);
  renderer.domElement?.addEventListener('webglcontextrestored',clear);
  // `release` is for the time of a lost context: it goes on listening for
  // the one that comes back. `dispose` is for good.
  return {uniforms,scene,target,release:forget,
    // `cast` puts what may throw a shadow into the scene.
    update(at,cast){
      if(sun.y<.03){centre.w=0;return false;}
      if(!stale&&centre.w&&eye.distanceToSquared(at)<keep*keep)return false;
      stale=false;
      eye.copy(at);
      camera.up.set(0,1,0);
      camera.position.copy(at).addScaledVector(sun,deep);
      camera.lookAt(at);
      camera.updateMatrixWorld();
      // Whole texels, or every step would make the edges crawl.
      const m=camera.matrixWorld.elements,x=at.x*m[0]+at.y*m[1]+at.z*m[2],y=at.x*m[4]+at.y*m[5]+at.z*m[6];
      const dx=Math.round(x/step)*step-x,dy=Math.round(y/step)*step-y;
      camera.position.addScaledVector(scratch.set(m[0],m[1],m[2]),dx).addScaledVector(scratch.set(m[4],m[5],m[6]),dy);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();
      centre.set(at.x,at.y,at.z,1);
      uniforms.sunMatrix.value.multiplyMatrices(bias,camera.projectionMatrix).multiply(camera.matrixWorldInverse);
      cast(camera,reach);
      const prior=renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene,camera);
      renderer.setRenderTarget(prior);
      return true;
    },
    dispose(){
      renderer.domElement?.removeEventListener('webglcontextlost',forget);
      renderer.domElement?.removeEventListener('webglcontextrestored',clear);
      forget();
    }};
}
const scratch=new THREE.Vector3();
