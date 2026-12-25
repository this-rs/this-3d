import {pedestrians} from './pedestrians.js';
import {beamTexture,dippedBeam,projectLights} from './lighting.mjs';
import {optics} from './optics.mjs';
import {wheelSpray} from './spray.js';
import * as T from 'three';
import {city} from './city.js';
import {car} from './cars.js';
import {props} from './props.js';
import {fleet,traffic} from './traffic.mjs';
import asphalt from './road.frag.js';
import {cockpit} from './cockpit.js';

export const value=x=>({value:x});
function randomness(){
  let s=32091586;
  return ()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return(s>>>0)/4294967296};
}
function texture(){
  const data=new Uint8Array(256*256*4),rand=randomness();
  for(let i=0;i<data.length;i++)data[i]=rand()*256;
  const t=new T.DataTexture(data,256,256);
  t.wrapS=t.wrapT=T.RepeatWrapping;
  t.magFilter=t.minFilter=T.LinearFilter;t.needsUpdate=true;
  return t;
}
export function target(w,h,mips=false,depth=true){
  return new T.WebGLRenderTarget(w,h,{depthBuffer:depth,type:T.HalfFloatType,generateMipmaps:mips,
    minFilter:mips?T.LinearMipmapLinearFilter:T.LinearFilter});
}
function showers(){
 const rng=randomness(),xyz=[];
 for(let i=0;i<5300;i++){
   const x=(rng()-.5)*16,y=rng()*9,z=-rng()*32-1.6;
   xyz.push(x,y,z,x,y,z);
 }
 const geom=new T.BufferGeometry();
 geom.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
 const u={t:value(0)};
 const mat=new T.ShaderMaterial({uniforms:u,transparent:true,blending:T.AdditiveBlending,depthWrite:false,
   vertexShader:`uniform float t;varying float intensity;
    void main(){
      vec3 p=position;
      float v=.79+.35*fract(p.x*224.74);
      float y=mod(position.y-8.5*t*v,9.);
      p.y=y+(.12+.09*fract(p.z*54.1))*mod(float(gl_VertexID),2.);
      p.x+=.107*p.y+.028*sin(2.4*t+p.z);
      intensity=(.009+.047*pow(fract(p.z*54.1),5.))*(1.-smoothstep(8.,29.,-p.z));
      gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    }`,fragmentShader:`varying float intensity;void main(){gl_FragColor=vec4(.8,.87,1.,intensity);}`});
 const mesh=new T.LineSegments(geom,mat);mesh.frustumCulled=false;
 return {mesh,update:t=>{u.t.value=t}};
}
export function world(gl,w,h){
 const stage=new T.Scene(),group=new T.Group();
 const camera=new T.PerspectiveCamera(optics.vertical,16/9,optics.near,optics.far);
 const cabin=new T.Scene(),eye=new T.PerspectiveCamera(48,16/9,.01,6);
 const rear=target(384,96,true);
 const interior=cockpit(rear.texture);
 cabin.add(interior.root);
 stage.background=new T.Color(0x252229);
 stage.fog=new T.FogExp2(0x403733,.010);
 stage.add(group);
 const block=new T.Group();
 block.add(city(),props());group.add(block);
 const hemi=new T.HemisphereLight(0xffefda,0x797581,.54);
 const key=new T.DirectionalLight(0xffdeb7,.31);
 key.position.set(-2,5,4);
 stage.add(hemi,key);
 function bulb(hex,strength,r,x,y,z){
   const b=new T.PointLight(hex,strength,r,2);b.position.set(x,y,z);stage.add(b);return b
 }
 bulb(0xffdb9c,12.4,10,4.67,2.96,-10.52);
 bulb(0xffd5aa,29,17,-1.7,5.62,-17.5);
 bulb(0x9bc1ff,6,6,-6.37,1.92,-12.05);
 const direct=beamTexture(),virtual=beamTexture(true);
 for (const side of [-1,1]){
   const {x,z}=fleet[0];
   bulb(0xff1025,.07,.72,x+side*.747,.862,z+2.365);
   const lamp=dippedBeam(side,direct);
   stage.add(lamp,lamp.target);
 }
 const pass=bulb(0xcfe8ff,3.4,8,-3.15,.98,-10.);
 const back=new T.WebGLCubeRenderTarget(128,{type:T.HalfFloatType,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter});
 const probe=new T.CubeCamera(.08,122,back);probe.position.set(.13,1.21,-7.65);
 probe.update(gl,stage);stage.environment=back.texture;stage.environmentIntensity=.62;
 // The mirror looks towards +Z. Use the same architecture for the next
 // block along the street. Its projection is fixed to the mirror housing.
 // Only the moving vehicles need to be drawn on subsequent frames.
 const behind=new T.PerspectiveCamera(10.2,4,.1,106);
 behind.position.set(.33,1.35,-.49);
 behind.lookAt(-2.12,.65,18);
 const buildings=target(384,96);
 const reverseGround=new T.Mesh(new T.PlaneGeometry(18,96),new T.MeshStandardMaterial({color:0x43434c,roughness:.36}));
 reverseGround.rotation.x=-Math.PI*.5;reverseGround.position.z=48;
 stage.add(reverseGround);
 block.scale.z=-1;block.position.z=3.7;
 gl.setRenderTarget(buildings);gl.render(stage,behind);
 block.scale.z=1;block.position.z=0;
 stage.remove(reverseGround);
 reverseGround.geometry.dispose();reverseGround.material.dispose();
 const people=pedestrians();group.add(people.root);
 const vehicles=fleet.map(spec=>car(spec));
 for(const item of vehicles)group.add(item.root);
 const mirror=target(Math.round(w*.55),Math.round(h*.55),true),exterior=target(w,h,true),inside=target(w,h);
 exterior.depthTexture=new T.DepthTexture(w,h,T.UnsignedIntType);
 const ground=new T.Group();stage.add(ground);
 const cars=fleet.map(()=>new T.Vector4());
 const inputs={cars:value(cars),grain:value(texture()),planar:value(mirror.texture),size:value(new T.Vector2(w,h)),time:value(0)};
 const pavement=new T.ShaderMaterial({uniforms:inputs,vertexShader:`varying vec3 world;
   void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`,
   fragmentShader:asphalt});
 function surface(x,y,z,dx,dz){
   const plane=new T.Mesh(new T.PlaneGeometry(dx,dz),pavement);
   plane.rotation.x=-Math.PI*.5;plane.position.set(x,y,z);ground.add(plane);
 }
 surface(0,0,-49,110,115);
 for(const [a,b] of [[-1,15],[24,96]]){
   surface(4.01,.13,-(a+b)/2,3.65,b-a);
   surface(-8,.13,-(a+b)/2,4.95,b-a);
 }
 const spray=wheelSpray(fleet);stage.add(spray.root);
 const weather=showers();stage.add(weather.mesh);
 const hood={eyeToWorld:value(camera.matrixWorld),projection:value(new T.Matrix4()),noiseMap:inputs.grain,carFront:value(fleet[0].z+2.22)};
 function rearView(poses){
   // Share car models with the main pass. The base image has no depth,
   // so only cars past the mirror and within the two road lanes are drawn.
   const background=stage.background;
   people.root.visible=block.visible=ground.visible=weather.mesh.visible=spray.root.visible=false;
   stage.background=buildings.texture;
   for(const [i,{position:[x,,z]}] of poses.entries()){
     vehicles[i].root.visible=z>0 && z<76 && Math.abs(x)<5;
   }
   gl.setRenderTarget(rear);gl.render(stage,behind);
   stage.background=background;
   people.root.visible=block.visible=ground.visible=weather.mesh.visible=spray.root.visible=true;
 }
 const wetLights=value(Array.from({length:11},()=>new T.Vector3()));
 function reflect(){
   group.scale.y*=-1;
   for(const o of stage.children){
     if(o.isLight)o.position.y*=-1;
     if(o.isSpotLight){
       o.target.position.y*=-1;
       // The virtual source and cutoff must both be reflected.
       o.map=group.scale.y<0?virtual:direct;
     }
   }
 }
 function draw(t,pan=0,outside=false){
   const poses=traffic(t);
   people.update(t);
   for(const [i,{position,rotation}] of poses.entries()){
     const item=vehicles[i],yaw=rotation[1]*Math.PI/180;
     item.root.position.fromArray(position);item.root.rotation.y=yaw;
     item.root.visible=position[2]<3.2&&Math.abs(position[0])<25;
     item.update(t*fleet[i].speed,!!fleet[i].brake);
     cars[i].set(position[0],position[2],-Math.sin(yaw),-Math.cos(yaw));
   }
   const nearest=[1,2,3].map(i=>poses[i].position[2]+2.7).sort((a,b)=>Math.abs(a+6)-Math.abs(b+6))[0];
   pass.position.z=nearest;
   pass.intensity=4.5*Math.exp(-(((nearest+6)/6.)**2));
   camera.position.set(.016*Math.sin(t*1.6)+pan*.10,1.217+.004*Math.cos(t*2.7),.009*Math.sin(t*2.4));
   camera.rotation.set(-.118+.0013*Math.sin(1.7*t),-.068+pan*.099+.0026*Math.cos(1.25*t),.001*Math.sin(t*1.5),'YXZ');
   inputs.time.value=t;
   if(outside){
     camera.position.set(1.86,.697,-1.);
     camera.rotation.set(-.043,.219+pan*.189,0,"YXZ");
   }
   // Reflect the entire above-ground scene, including its light sources,
   // across y=0. The street samples this view in screen coordinates.
   stage.environmentIntensity=.38;
   ground.visible=weather.mesh.visible=spray.root.visible=false;
   reflect();
   gl.setRenderTarget(mirror);gl.render(stage,camera);
   reflect();
   stage.environmentIntensity=.62;
   ground.visible=weather.mesh.visible=spray.root.visible=true;
   gl.setRenderTarget(exterior);weather.update(t);spray.update(t,poses,camera);gl.render(stage,camera);
   if(outside)return;
   projectLights(wetLights.value,camera,poses);
   hood.projection.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
   rearView(poses);
   interior.update(t,pan);
   eye.position.x=.0013*Math.sin(t*1.6)+pan*.025;
   eye.rotation.y=pan*.033;
   gl.setRenderTarget(inside);gl.render(cabin,eye);
 }
 function resize(width,height){
   exterior.setSize(width,height);
   inside.setSize(width,height);
   mirror.setSize(Math.round(width*.55),Math.round(height*.55));
   inputs.size.value.set(width,height);
 }
 return {draw,resize,exterior,inside,hood,wetLights};
}
