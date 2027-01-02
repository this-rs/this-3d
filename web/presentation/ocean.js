import * as THREE from 'three';
import {createTrail,cruise,sampleMotion} from './sea-trail.js';
import {createBoat} from './sea-boat.js';
import {createSwell,createRelease} from './swell.js';
import {cloudVolume,rippleMap} from './sea-noise.js';
import {createCoast} from './sea-coast.js';
import {shelfMap} from './sea-floor.js';
import {foamMap} from './sea-foam.js';
import {rippleFrame,foamFrame,updatePhases} from './sea-phases.js';
import {screenVertex,bakeSky,bakeCoast} from './sea-sky.js';
import {backdrop,seaVertex,seaFragment,focusVertex,focusFragment,sprayVertex,sprayFragment} from './sea-water.js';

const skies={
  sunset:{elevation:.054,cover:.073,light:[1.35,.455,.115],haze:[.86,.34,.15],zenith:[.025,.063,.151],water:[.012,.057,.073]},
  day:{elevation:.39,cover:.024,light:[.91,.85,.77],haze:[.62,.75,.91],zenith:[.038,.164,.46],water:[.011,.058,.081]},
  squall:{elevation:.21,cover:.263,light:[.108,.114,.135],haze:[.216,.251,.302],zenith:[.058,.113,.154],water:[.004,.031,.048]},
};
const modes=['beauty','surface','foam','breaking','bed'];

function launchSites(count){
  let seed=87383;
  const random=()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const data=new Float32Array(count*3);
  for(let i=0;i<data.length;i+=3){
    const theta=2*Math.PI*random(),radius=1.5+14*random();
    data[i]=radius*Math.sin(theta);
    data[i+1]=radius*Math.cos(theta);
    data[i+2]=random();
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(data,3));
  return geometry;
}

// Reject entire strips outside the camera before running 32 history steps
// per vertex. A ring may cross the view boundary by the sum of all possible
// horizontal wave excursions. The wake changes height only.
function cropRings(geometry){
  const {widthSegments:cols,heightSegments:rows}=geometry.parameters;
  const buffer=geometry.index,all=buffer.array.slice();
  buffer.setUsage(THREE.DynamicDrawUsage);
  let lastAngle,lastMargin;
  return (camera,excursion)=>{
    const tangent=Math.tan(THREE.MathUtils.degToRad(camera.fov)*.5);
    const pitch=Math.abs(camera.rotation.x);
    const half=Math.atan2(camera.aspect*tangent,Math.cos(pitch)-tangent*Math.sin(pitch));
    // Round outwards to keep the same index buffer for small camera changes.
    const angle=Math.ceil(half*32)/32,margin=Math.ceil(excursion*8)/8;
    if(angle===lastAngle&&margin===lastMargin)return;
    lastAngle=angle;
    lastMargin=margin;
    let length=0;
    for(let i=0;i<rows;i++){
      // Lower bound for the smaller of the two radii in seaVertex.
      const radius=.42+19*(1-(i+1)/rows);
      const bound=angle+Math.asin(Math.min(1,margin/radius));
      const skip=Math.max(0,Math.floor(cols*(.5-bound/3.05))-1);
      const start=6*(i*cols+skip),count=6*(cols-2*skip);
      buffer.array.set(all.subarray(start,start+count),length);
      length+=count;
    }
    buffer.needsUpdate=true;
    geometry.setDrawRange(0,length);
  };
}

/** Draw an ocean at the caller's current drawing-buffer resolution. */
export function createOceanView({renderer,quality='high'}){
  if(!renderer?.isWebGLRenderer||!['low','high'].includes(quality))throw new TypeError('Expected WebGLRenderer and low or high quality');
  const high=quality==='high';
  const camera=new THREE.PerspectiveCamera(44,1,.05,12500);
  const scene=new THREE.Scene();
  const coast=createCoast(),vapour=cloudVolume(),ripples=rippleMap();
  const lather=foamMap(),shelf=shelfMap();
  const resolution=high?320:192;
  const focus=new THREE.WebGLRenderTarget(resolution,resolution,{depthBuffer:false});
  const panorama=new THREE.WebGLRenderTarget(high?3072:1536,high?768:384,{
    depthBuffer:false,generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter
  });
  const size=coast.texture.image;
  const coastLight=new THREE.WebGLRenderTarget(size.width/(high?1:2),size.height/(high?2:4),{
    depthBuffer:false,generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter
  });
  const vectors=()=>Array.from({length:24},()=>new THREE.Vector4());
  const state={
    vessel:new THREE.Vector4(1.28,-11.67,5/13,-12/13),boatSpeed:0,boatActive:false,
    turbulence:null,trailActive:false,crestSpray:false,motion:new Float32Array(2*34),
    releaseMap:null,hasRelease:false,
    hullDepth:null,hullMatrix:new THREE.Matrix4(),hullImage:null,mirrorDepth:null,mirrorMatrix:new THREE.Matrix4(),
    sections:null,worldToHull:new THREE.Matrix4(),
    sprayClock:new THREE.Vector4(),ripplePhase:rippleFrame.create(),foamPhase:foamFrame.create(),
    bedOffset:new THREE.Vector2(),gridShift:new THREE.Vector2(),waterline:0,
    coastOffset:new THREE.Vector2(),coastLight:coastLight.texture,
    coast:coast.texture,vapour,ripples,panorama:panorama.texture,
    lather,shelf,clarity:.82,caustics:null,texelsPerMetre:resolution/32,
    focused:false,atmosphereStrength:1,
    sun:new THREE.Vector3(),sunlight:new THREE.Vector3(),zenith:new THREE.Vector3(),
    water:new THREE.Vector3(),haze:new THREE.Vector3(),cloudCover:0,
    size:new THREE.Vector2(),rayMatrix:new THREE.Matrix4(),
    wave:vectors(),phase:vectors(),mode:0,wind:0,yaw:0,
  };
  const uniforms=Object.fromEntries(Object.entries(state).map(([k,value])=>[k,{value}]));
  const plane=new THREE.PlaneGeometry(2,2);
  function screen(fragmentShader){
    const material=new THREE.ShaderMaterial({uniforms,vertexShader:screenVertex,fragmentShader,
      defines:{CLOUD_STEPS:high?48:24,BED_STEPS:high?5:3},depthTest:false,depthWrite:false,toneMapped:false});
    const mesh=new THREE.Mesh(plane,material);
    mesh.frustumCulled=false;
    return mesh;
  }
  const sky=screen(bakeSky),terrain=screen(bakeCoast),background=screen(backdrop);
  const depth=renderer.getContext().getContextAttributes().depth;
  // 237 × 273 vertices in the larger grid still use 16-bit indices.
  const geometry=new THREE.PlaneGeometry(1,1,high?236:180,high?272:184);
  const crop=cropRings(geometry);
  const material=new THREE.ShaderMaterial({uniforms,vertexShader:seaVertex,fragmentShader:seaFragment,
    defines:{BED_STEPS:high?5:3},side:THREE.DoubleSide,toneMapped:false});
  const ocean=new THREE.Mesh(geometry,material);
  ocean.frustumCulled=false;
  const spray=new THREE.Points(launchSites(high?44000:14000),new THREE.ShaderMaterial({
    uniforms,vertexShader:sprayVertex,fragmentShader:sprayFragment,
    transparent:true,depthWrite:false,toneMapped:false,
  }));
  spray.frustumCulled=false;
  scene.add(background,ocean,spray);


  let launch,trail,release,trailTime,trailSpeed;
  const trailLog=[];
  function updateTrail(time,speed,course){
    // A paused orbit changes the camera, not the wash in boat coordinates.
    // Compare values since the host can edit the same log in place.
    const count=course?.length??0;
    if(trailTime===time&&trailSpeed===speed&&trailLog.length===2*count&&
       (!course||course.every(({time,speed},i)=>trailLog[i*2]===time&&trailLog[i*2+1]===speed)))return;
    if(!trail){
      trail=createTrail(high);
      const texture=new THREE.DataTexture(trail.data,trail.width,trail.height);
      texture.minFilter=texture.magFilter=THREE.LinearFilter;
      uniforms.turbulence.value=texture;
    }
    uniforms.trailActive.value=trail.update(time,speed,course);
    uniforms.turbulence.value.needsUpdate=true;
    if(!release&&count>1&&course[1].time<=time){
      release=createRelease();
      uniforms.releaseMap.value=new THREE.DataTexture(release.data,release.width,release.height,
        THREE.RedFormat,THREE.FloatType);
    }
    uniforms.hasRelease.value=!!release&&count>1&&release.update(time,course);
    if(uniforms.hasRelease.value)uniforms.releaseMap.value.needsUpdate=true;
    trailTime=time;
    trailSpeed=speed;
    trailLog.length=count*2;
    for(let i=0;i<count;i++){
      trailLog[2*i]=course[i].time;
      trailLog[2*i+1]=course[i].speed;
    }
    focusTime=undefined;
  }
  // Invert the horizontal Gerstner displacement at four support points.
  // Local coordinates avoid losing precision after long voyages.
  function waterHeight(forward,port,frames){
    forward-=state.motion[frames*2+1];
    const lag=frames/60;
    const {x,z:dx,y:z,w:dz}=state.vessel;
    const px=x+forward*dx+port*dz,pz=z+forward*dz-port*dx;
    let u=px,v=pz,y=0;
    for(let j=0;j<4;j++){
      let offsetX=0,offsetZ=0;
      y=0;
      for(let i=0;i<state.wave.length;i++){
        const w=state.wave[i],angle=u*w.x+v*w.y+state.phase[i].x+lag*state.phase[i].w;
        const arc=w.z*w.w*Math.cos(angle);
        offsetX+=w.x*arc;
        offsetZ+=w.y*arc;
        y+=w.z*Math.sin(angle);
      }
      u=px-offsetX;
      v=pz-offsetZ;
    }
    return y;
  }
  // Brief response to the last 0.18 s of hull loading. Reconstruct the
  // same pitch and roll at any replay rate, including reverse scrubbing.
  function support(forward,port){
    return .54*waterHeight(forward,port,0)+.32*waterHeight(forward,port,5)+.14*waterHeight(forward,port,11);
  }
  function placeBoat(visible){
    if(visible&&!launch){
      launch=createBoat(uniforms,high);
      uniforms.sections.value=launch.sections;
      uniforms.hullImage.value=launch.mirror.texture;
      uniforms.mirrorDepth.value=launch.mirror.depth;
      uniforms.mirrorMatrix.value=launch.mirror.projection;
      scene.add(launch.mesh);
      uniforms.hullDepth.value=launch.shadow.depth;
      uniforms.hullMatrix.value=launch.shadow.projection;
    }
    if(launch)launch.mesh.visible=visible;
    if(!visible)return;
    const {vessel}=state;
    const bow=support(2,0),stern=support(-2,0);
    const starboard=support(0,-.9),port=support(0,.9);
    const speed=.54*state.motion[0]+.32*state.motion[10]+.14*state.motion[22];
    const plane=speed*speed/(45+speed*speed);
    const height=.25*(bow+stern+starboard+port)+.032*plane;
    uniforms.waterline.value=height;
    launch.mesh.position.set(vessel.x,height,vessel.y);
    launch.mesh.rotation.set(-Math.atan2(bow-stern,4)-.094*plane,
      Math.atan2(vessel.z,vessel.w),Math.atan2(port-starboard,1.8),'YXZ');
    launch.update(renderer,camera.position);
    // The boat's shadow pass has already updated the world matrix.
    state.worldToHull.copy(launch.mesh.matrixWorld).invert();
  }

  const grid=high?152:92;
  const beam=new THREE.Mesh(new THREE.PlaneGeometry(1,1,grid,grid),new THREE.ShaderMaterial({
    uniforms,vertexShader:focusVertex,fragmentShader:focusFragment,
    transparent:true,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,
    depthTest:false,depthWrite:false,toneMapped:false,forceSinglePass:true,
  }));
  beam.frustumCulled=false;
  const clear=new THREE.Color();
  let cachedWeather,focusTime,lastDistance,lastOrbit,field,excursion,disposed=false;
  const invalidate=()=>{cachedWeather=focusTime=undefined;};
  renderer.domElement.addEventListener('webglcontextrestored',invalidate);
  function projectSun(time){
    const target=renderer.getRenderTarget(),alpha=renderer.getClearAlpha();
    renderer.getClearColor(clear);
    try{
      renderer.setRenderTarget(focus);
      renderer.setClearColor(0,0);
      if(!renderer.autoClear||!renderer.autoClearColor)renderer.clearColor();
      renderer.render(beam,camera);
    }finally{
      renderer.setClearColor(clear,alpha);
      renderer.setRenderTarget(target);
    }
    focusTime=time;
  }
  function illuminate(weather){
    const {elevation,cover,light,haze,zenith,water}=skies[weather];
    const c=Math.cos(elevation);
    state.sun.set(.25708*c,Math.sin(elevation),-.96639*c).normalize();
    state.sunlight.fromArray(light);
    state.haze.fromArray(haze);
    state.zenith.fromArray(zenith);
    state.water.fromArray(water);
    uniforms.cloudCover.value=cover;
    const target=renderer.getRenderTarget();
    try{
      renderer.setRenderTarget(panorama);
      renderer.render(sky,camera);
      renderer.setRenderTarget(coastLight);
      renderer.render(terrain,camera);
    }finally{
      renderer.setRenderTarget(target);
    }
    cachedWeather=weather;
    focusTime=undefined;
  }

  return {
    render({time=0,wind=10,cameraHeight=2.7,boat=false,boatSpeed=7,boatDistance,boatCourse,boatOrbit=0,
      clarity=.82,atmosphere=1,weather='sunset',mode='beauty',yaw=0,pitch=-.06}={}){
      if(disposed)throw new Error('Ocean view disposed');
      if(!Object.hasOwn(skies,weather)||!modes.includes(mode)||![time,yaw,pitch,boatOrbit].every(Number.isFinite)||
        (boatDistance!==undefined&&(!Number.isFinite(boatDistance)||boatDistance<0||boatDistance>14e7))||
        !Number.isFinite(cameraHeight)||cameraHeight<2||cameraHeight>12||
        typeof boat!=='boolean'||!Number.isFinite(boatSpeed)||boatSpeed<0||boatSpeed>14||
        !Number.isFinite(clarity)||clarity<0||clarity>1||
        !Number.isFinite(atmosphere)||atmosphere<0||atmosphere>1||
        time<0||time>1e7||Math.abs(pitch)>.48)throw new RangeError('Invalid ocean view');
      if(!field||wind!==uniforms.wind.value){
        field=createSwell({wind});
        excursion=field.waves.reduce((sum,w)=>sum+w.amplitude*w.steepness,0);
        // Even with all crests aligned, the vertical acceleration term in
        // production() must exceed .22 g. Leave a margin for shader rounding.
        const acceleration=field.waves.reduce((sum,w)=>sum+w.amplitude*w.omega*w.omega,0);
        uniforms.crestSpray.value=acceleration>=.21*9.81;
        focusTime=undefined;
        uniforms.wind.value=wind;
        field.waves.forEach(({kx,kz,amplitude,steepness,omega},i)=>{
          state.wave[i].set(kx,kz,amplitude,steepness/Math.hypot(kx,kz));
          state.phase[i].set(0,Math.cos(.125*omega),Math.sin(.125*omega),omega);
        });
      }
      const path=cruise(time,boatSpeed,boatCourse);
      const speed=boat?path.speed:0,distance=boat?(boatDistance??path.distance):0;
      if(boat)updateTrail(time,speed,boatCourse);
      else{
        if(uniforms.hasRelease.value)focusTime=undefined;
        uniforms.hasRelease.value=false;
        uniforms.trailActive.value=false;
        trailTime=undefined;
      }
      sampleMotion(state.motion,time,speed,boat?boatCourse:undefined);
      // Orbit the launch while keeping the hull, bed and wave phases fixed
      // in the same world frame. The camera remains the local origin.
      const orbit=boat?boatOrbit%(2*Math.PI):0;
      const c=Math.cos(orbit),s=Math.sin(orbit);
      state.vessel.x=1.28*c+11.67*s;
      state.vessel.y=1.28*s-11.67*c;
      const offsetX=1.28-state.vessel.x,offsetZ=-11.67-state.vessel.y;
      if(orbit!==lastOrbit)focusTime=undefined;
      lastOrbit=orbit;
      if(uniforms.boatSpeed.value!==speed||distance!==lastDistance)focusTime=undefined;
      lastDistance=distance;
      uniforms.boatActive.value=boat;
      uniforms.boatSpeed.value=speed;
      const {z:dx,w:dz}=state.vessel;
      state.bedOffset.set(dx*distance+offsetX,dz*distance+offsetZ);
      // A voyage can run for millions of metres inside this local bay.
      // Keep full parallax over the first 32 m and recenter smoothly after.
      const track=distance<=32?distance:32+32*Math.tanh((distance-32)/32);
      state.coastOffset.set(dx*track+offsetX,dz*track+offsetZ);
      field.waves.forEach(({kx,kz,omega,phase},i)=>{
        state.phase[i].x=(phase-time*omega+distance*(kx*dx+kz*dz)+kx*offsetX+kz*offsetZ)%(2*Math.PI);
      });
      updatePhases(state,time,wind);
      uniforms.clarity.value=clarity;
      uniforms.mode.value=modes.indexOf(mode);
      yaw=yaw%(2*Math.PI)+orbit;
      uniforms.yaw.value=yaw;
      renderer.getDrawingBufferSize(state.size);
      camera.aspect=state.size.x/state.size.y;
      camera.fov=Math.min(68,Math.max(44,THREE.MathUtils.radToDeg(2*Math.atan(.38/camera.aspect))));
      camera.position.set(0,cameraHeight+.12*Math.max(0,wind-13),0);
      camera.rotation.set(pitch,-yaw,0,'YXZ');
      crop(camera,excursion);
      camera.updateProjectionMatrix();
      state.rayMatrix.makeRotationFromEuler(camera.rotation).multiply(camera.projectionMatrixInverse);
      if(weather!==cachedWeather||atmosphere!==uniforms.atmosphereStrength.value){
        uniforms.atmosphereStrength.value=atmosphere;
        illuminate(weather);
      }
      // Only direct daylight produces distinct caustics in these presets.
      // The other skies and flat water use mean illumination.
      const focused=mode==='beauty'&&weather==='day'&&
        (wind>0||speed>0||uniforms.hasRelease.value||uniforms.trailActive.value)&&clarity>0;
      if(focused&&focusTime!==time)projectSun(time);
      uniforms.focused.value=focused;
      uniforms.caustics.value=focused?focus.texture:null;
      // Draw the sky last only when the destination can reject fragments
      // behind water. An offscreen target can differ from the canvas.
      const hasDepth=renderer.getRenderTarget()?.depthBuffer??depth;
      placeBoat(boat&&mode==='beauty');
      ocean.visible=mode!=='bed';
      // The wash outlives the airborne particles. The shader looks up the
      // speed at birth in the even slots, including after an engine stop.
      spray.visible=hasDepth&&mode==='beauty'&&(uniforms.crestSpray.value||
        (boat&&state.motion.some((v,i)=>i%2===0&&v>.72)));
      background.material.depthTest=hasDepth;
      background.renderOrder=hasDepth?1:-1;
      renderer.render(scene,camera);
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      renderer.domElement.removeEventListener('webglcontextrestored',invalidate);
      launch?.dispose();
      uniforms.turbulence.value?.dispose();
      uniforms.releaseMap.value?.dispose();
      for(const item of [coast,vapour,ripples,lather,shelf,focus,beam.geometry,beam.material,
        panorama,sky.material,coastLight,terrain.material,background.material,plane,geometry,material,spray.geometry,spray.material])item.dispose();
    },
  };
}
