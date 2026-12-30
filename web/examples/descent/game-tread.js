// The explorer's three moving rings carry only the unresolved material
// height. The tile beneath stays the authority for game physics and rays.
import {Frustum, InterleavedBufferAttribute, Matrix4, Mesh, Vector4} from 'three';
import {worldFrame} from './world.js';
import {createTread} from './tread.js';
import {createTracks,printGLSL,farPrintGLSL} from './tracks.js';
import {createFootLoads} from './foot-loads.js';

export function gameTread({latitude,longitude,nadir,surface,available,material,scene,renderer,weather,mass}){
  const origin=worldFrame(latitude,longitude);
  if(!nadir)origin.home=false;
  const datum=Math.max(0,origin.height(0,0));
  const tread=createTread(surface,origin.seed,{origin,datum,pigments:true});
  // Retain a bounded history for this play session. The actor uses the
  // same bed indentation as the vertex shader, independently of zoom.
  const tracks=createTracks(origin,(x,z)=>surface(x,z)==null?NaN:datum+tread.height(x,z),
    {renderer,capacity:2048,snowAt:()=>weather?.pack??0});
  const contact=(x,z)=>tread.contact(x,z,undefined,tracks.depthAt);
  const loads=createFootLoads({groundAt:contact,onLoad:tracks.onLoad,refresh:tracks.update,mass});
  let covered=weather?.accumulation??0;
  const soles=[{},{}];
  const appuis={
    contact,reset:loads.reset,
    update(x,z,base,elapsed,speed,scale,feet){
      // Nadir's rig reports its contacts in skeleton metres, with Y
      // relative to the soles. A raised stage cannot stamp the bed below.
      for(let i=0;i<2;i++){
        const s=Object.assign(soles[i],feet[i]);
        for(const key of ['heel','ball']){
          const p=feet[i][key];
          s[key]={x:scale*p.x,y:base+scale*p.y,z:scale*p.z};
        }
        if(s.printX!==undefined){s.printX*=scale;s.printZ*=scale;}
      }
      loads.update({x,z,elapsed,speed,grounded:true,support:1},soles);
    },
  };
  const {geometry}=tread;
  const slopes=geometry.getAttribute('slopeLevel');
  geometry.setAttribute('normal',new InterleavedBufferAttribute(slopes.data,3,slopes.offset));
  const mesh=new Mesh(geometry,material.clone());
  mesh.name='Nadir · relief de marche';
  mesh.visible=false;
  mesh.receiveShadow=true;
  mesh.raycast=()=>{};
  scene.add(mesh);
  const chart=new Vector4(0,0,0,0),frustum=new Frustum(),clip=new Matrix4();
  function update(camera){
    chart.z=0;
    mesh.visible=false;
    const eye=camera.position;
    const snow=weather?.accumulation??0;
    tracks.update(eye.x,eye.z,Math.max(0,snow-covered));
    covered=snow;
    tracks.upload();
    const floor=surface(eye.x,eye.z);
    if(floor==null||Math.abs(eye.y-floor)>=6)return null;
    // Keep an oblique third-person view centred between eye and feet.
    // Snap to the same quarter metre used by createTread's strip cache.
    camera.updateMatrixWorld();
    const m=camera.matrixWorld.elements;
    const look=Math.min(3,Math.max(0,eye.y-floor)/Math.max(.15,m[9]));
    const x=Math.round(4*(eye.x-m[8]*look))/4,z=Math.round(4*(eye.z-m[10]*look))/4;
    if(!available(x,z,6))return null;
    const center=tread.move(x,z);
    chart.set(center.x,center.z,center.half,Math.abs(eye.y-floor));
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    tread.select(frustum);
    mesh.visible=true;
    return center;
  }
  return {mesh,chart,update,tracks,appuis,dispose(){
    tracks.dispose();
    mesh.removeFromParent();
    geometry.dispose();
    mesh.material.dispose();
  }};
}

// Use a single world-space cut in the ordinary tile shader, including
// when a game runs without a stencil attachment. The ring has its own
// inward-facing skirt. Retire the centimetre relief continuously aloft.
export function installTread(shader,chart,near,tracks){
  shader.uniforms.nadirPatch={value:chart};
  if(tracks){
    Object.assign(shader.uniforms,tracks.uniforms);
    const local=near?'#define TREAD\n'+printGLSL:'';
    shader.fragmentShader=local+farPrintGLSL+shader.fragmentShader
      .replace('normal=mat3(viewMatrix)*groundNormal;',`
        float cut=printDepth(p.xz);
        diffuseColor.rgb*=bedImprint(p.xz,cut,groundNormal);
        normal=mat3(viewMatrix)*groundNormal;`);
    if(near)shader.vertexShader=local+shader.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed.y-=sinkAt(position.xz);');
  }
  if(near){
    shader.vertexShader='uniform vec4 nadirPatch;\nattribute vec4 treadOffset;\n'+shader.vertexShader
      .replace('#include <beginnormal_vertex>',`#include <beginnormal_vertex>
        float retreat=smoothstep(3.,6.,nadirPatch.w);
        objectNormal.xz-=retreat*treadOffset.yz;`)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        transformed.y-=retreat*treadOffset.x;`);
  }else{
    shader.fragmentShader='uniform vec4 nadirPatch;\n'+shader.fragmentShader
      .replace('#include <clipping_planes_fragment>',`#include <clipping_planes_fragment>
        vec2 gap=abs(vMatiereP.xz-nadirPatch.xy);
        if(max(gap.x,gap.y)<nadirPatch.z)discard;`);
  }
}
