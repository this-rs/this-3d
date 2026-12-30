// The same planetary air mass as the explorer, rendered once for all
// views, surface reflections and indirect lighting in a play session.
import {MathUtils,BackSide,BoxGeometry,Color,CubeCamera,HalfFloatType,LinearMipmapLinearFilter,
  LinearSRGBColorSpace,Matrix3,Mesh,OrthographicCamera,PlaneGeometry,PMREMGenerator,RepeatWrapping,
  Scene,ShaderMaterial,Vector2,Vector3,Vector4,WebGLCubeRenderTarget,WebGLRenderTarget} from 'three';
import {daylightGLSL,dayToneGLSL} from '../../src/daylight.js';
export {dayToneGLSL,localAirGLSL,dayDiscsGLSL} from '../../src/daylight.js';
import {lightSpectrum} from '../../src/light-spectrum.js';
import {atmosphere,cloudCeiling,cloudDetail,weatherField,weatherGLSL} from './weather.js';
import {createCloudColumns} from './software-clouds.js';
import {radius} from './site.js';
import {worldFrame} from './world.js';
import {createSnowfall} from './snowfall.js';
import {precipitationAt,precipitationChart,beamObscuration} from './precipitation.js';
import {surfaceWater,setSurfaceStocks,snowDepth,retainedSnow} from './surface-water.js';
import {gameWeatherEpoch} from './sea-flow.js';
export {firstSea,seaSpecification,seaStateFor} from '../../src/ocean.js';
export {connectSeaFlow,seaWindDirection} from './sea-flow.js';
export {planetWater} from './game-hydrology.js';
export {throughWater,breakerLoad} from '../../src/breakers.js';

// Three normalises Lambertian irradiance by pi. Convert the incident
// light from dayLocalSun() before assigning it to the shadow caster.
// The near terrain receives the diffuse part from dayIndirect().
export function incidentLight(day){
  const y=day.sun.value.y;
  if(y<=0)return Math.PI*.073*day.moonlight.value*day.moonTransmission.value;
  const air=1/Math.sqrt(.0013+y*y);
  return Math.PI*2.20*Math.exp(-.085*Math.max(0,air-2.75))*MathUtils.smoothstep(y,-.012,.013)*
    (1-day.dayObscuration.value)*(1-day.solarEclipse.value);
}

// Low quality draws straight to the backbuffer. Fit the same shoulder
// there without a second fullscreen pass or modifying Three globally.
// Render targets stay linear, including mirrors and the HDR composite.
export function gameDisplay(scene){
  const bindings=new Map();
  scene.traverse(node=>{
    if(!node.material)return;
    for(const material of [node.material].flat()){
      if(!material?.toneMapped||material.isRawShaderMaterial||bindings.has(material))continue;
      const {onBeforeCompile,customProgramCacheKey}=material,key=material.customProgramCacheKey();
      bindings.set(material,{onBeforeCompile,customProgramCacheKey});
      material.customProgramCacheKey=()=>key+'/day-tone';
      material.onBeforeCompile=function(shader,renderer){
        onBeforeCompile.call(this,shader,renderer);
        if(!shader.fragmentShader.includes('#include <tonemapping_fragment>'))return;
        shader.fragmentShader=dayToneGLSL+shader.fragmentShader.replace('#include <tonemapping_fragment>',
          '\n#ifdef TONE_MAPPING\ngl_FragColor.rgb=dayTone(gl_FragColor.rgb,toneMappingExposure);\n#endif\n');
      };
      material.needsUpdate=true;
    }
  });
  return ()=>{
    for(const [material,original] of bindings){
      Object.assign(material,original);
      material.needsUpdate=true;
    }
    bindings.clear();
  };
}

export const panoramaGLSL=/* glsl */`
uniform sampler2D nadirSky;
vec4 nadirAir(vec3 r){
  float u=atan(r.x,-r.z)/6.28318530718+.5;
  float v=asin(clamp(r.y,0.,1.))/1.57079632679;
  return texture2D(nadirSky,vec2(u,v));
}
`;

// Only the smoothly varying radiance of the air and ground is indirect
// light. The sun and moon are direct lights, so the sky probe never has
// to resolve their discs. Integrate the panorama itself, without capturing
// and resampling a second, larger cubemap for every change in sunlight.
const samples=48;
function skyKernel(roughness){
  // GGX importance sampling for V=N, restricted to the visible hemisphere.
  // For a half vector H, dot(N,L) = 2*dot(N,H)^2 - 1. The remaining
  // cosine weight gives the diffuse irradiance at roughness one.
  const kernel=new Float32Array(samples*4);
  const alpha2=roughness**4;
  let total=0;
  for(let i=0;i<samples;i++){
    const t=(i+.5)/(samples*(1+alpha2));
    const z=2*(1-t)/(1-(1-alpha2)*t)-1;
    const r=Math.sqrt(1-z*z),angle=i*Math.PI*(3-Math.sqrt(5));
    kernel.set([r*Math.cos(angle),r*Math.sin(angle),z,z],4*i);
    total+=z;
  }
  for(let i=3;i<kernel.length;i+=4)kernel[i]/=total;
  return kernel;
}

const probeFragment=panoramaGLSL+/* glsl */`
uniform vec3 ground;
uniform vec4 kernel[${samples}];
uniform bool sharp;
varying vec3 direction;
vec3 environmentAt(vec3 ray){
  return mix(ground,nadirAir(ray).rgb,smoothstep(-.22,0.,ray.y));
}
void main(){
  vec3 n=normalize(direction);
  vec3 c=vec3(0.);
  if(sharp)c=environmentAt(n);
  else {
    // Orthonormal frame without a pole at the zenith.
    float s=n.z<0.?-1.:1.,a=-1./(s+n.z),b=n.x*n.y*a;
    vec3 u=vec3(1.+s*n.x*n.x*a,s*b,-s*n.x);
    vec3 v=vec3(b,s+n.y*n.y*a,-n.y);
    for(int i=0;i<${samples};i++){
      vec4 k=kernel[i];
      c+=k.w*environmentAt(k.x*u+k.y*v+k.z*n);
    }
  }
  gl_FragColor=vec4(c,1.);
}`;

export function createSkyProbe(renderer,panorama){
  // Keep the six roughness levels of Three's physical materials. A single
  // target serves the full session, including time seeks and eclipses.
  const size=128,maxLod=5;
  const target=new WebGLCubeRenderTarget(size,{depthBuffer:false,generateMipmaps:false,
    minFilter:LinearMipmapLinearFilter,colorSpace:LinearSRGBColorSpace,
    ...(renderer.extensions.has('EXT_color_buffer_float')?{type:HalfFloatType}:{})});
  const kernels=[];
  for(let lod=0;lod<=maxLod;lod++){
    target.texture.mipmaps.push({width:size>>lod,height:size>>lod});
    kernels.push(skyKernel(PMREMGenerator.lodToRoughness(lod,maxLod)));
  }
  target.texture.isPMREMTexture=true;
  target.texture.name='Nadir · sky probe';
  const camera=new CubeCamera(.1,10,target);
  const uniforms={nadirSky:{value:panorama},ground:{value:new Color()},
    kernel:{value:kernels[0]},sharp:{value:true}};
  const mesh=new Mesh(new BoxGeometry(2,2,2),new ShaderMaterial({
    uniforms,side:BackSide,depthTest:false,depthWrite:false,toneMapped:false,
    vertexShader:'varying vec3 direction; void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:probeFragment,
  }));
  mesh.frustumCulled=false;
  return {
    texture:target.texture,
    update(ground){
      uniforms.ground.value.copy(ground);
      const previous=renderer.getRenderTarget(),face=renderer.getActiveCubeFace();
      const mip=renderer.getActiveMipmapLevel(),xr=renderer.xr.enabled;
      try{
        for(let lod=0;lod<=maxLod;lod++){
          uniforms.sharp.value=lod===0;
          uniforms.kernel.value=kernels[lod];
          camera.activeMipmapLevel=lod;
          target.viewport.set(0,0,size>>lod,size>>lod);
          camera.update(renderer,mesh);
        }
      }finally{
        // CubeCamera restores these on success. A failed render must also
        // leave the game's framebuffer available to the fallback lighting.
        renderer.xr.enabled=xr;
        if(renderer.getRenderTarget()!==previous)renderer.setRenderTarget(previous,face,mip);
        target.viewport.set(0,0,size,size);
      }
    },
    dispose(){mesh.material.dispose();mesh.geometry.dispose();target.dispose();},
  };
}

const panorama=daylightGLSL+'float sat(float v){return clamp(v,0.,1.);}\n'+weatherGLSL+/* glsl */`
varying vec2 chart;
void main(){
  float a=6.28318530718*(chart.x-.5),h=1.57079632679*chart.y;
  vec3 ray=vec3(sin(a)*cos(h),sin(h),-cos(a)*cos(h));
  vec4 layer=cloudLayer(ray,60000000.);
  // Keep the solar and lunar discs, eclipses and stars at the full
  // resolution of the eye. Alpha transmits them through this same column.
  gl_FragColor=vec4(layer.rgb+layer.a*daySky(ray,0.),layer.a);
}
`;

// Both renderers use a column at the mean altitude of the bank to
// attenuate the light reflected from waves around the observer.
export function beamTransmission(columns,basis,ray,seconds,x=0,z=0){
  if(ray.y<=0)return 0;
  const chord=6200*(2*radius+6200),rise=radius*ray.y;
  const distance=chord/(rise+Math.sqrt(rise*rise+chord));
  const p=new Vector3(x+ray.x*distance,radius+ray.y*distance,z+ray.z*distance).applyMatrix3(basis);
  const {condensate}=columns.column(p.x,p.y,p.z,seconds);
  return Math.exp(-.00155*condensate/Math.max(.05,ray.y));
}

export function createGameSky(renderer,basis,site={}){
  const degrees=180/Math.PI;
  const origin=worldFrame(site.latitude??Math.atan2(-basis[5],Math.hypot(basis[3],basis[4]))*degrees,
    site.longitude??Math.atan2(basis[3],basis[4])*degrees);
  const landing=Math.max(0,origin.height(0,0));
  const axes=new Matrix3().fromArray(basis),air=atmosphere();
  const weather=weatherField(),cloudDensity=cloudDetail();
  const columns=createCloudColumns({weather,cloudDensity});
  // Ground stocks are integrated at the surface even when the camera
  // is airborne. Reuse the explorer's cloud samples and receiver clock.
  const surface={rainFilm:{value:new Vector3()},frostFilm:{value:new Vector3()},
    freshSnow:{value:new Vector2()},groundSun:{value:new Vector3()}};
  const column=t=>precipitationAt(columns,basis,0,0,landing,t);
  const receiver=surfaceWater(column);
  let deposit;
  surface.pack=surface.accumulation=0;
  const front=precipitationChart(columns,basis),shade={value:0};
  let flakes;
  function precipitation(scene,camera,seconds,width,height,underwater,ground){
    const {x,y,z}=camera.position;
    const time=gameWeatherEpoch+seconds,altitude=landing+y;
    if(underwater||altitude>=cloudCeiling){
      if(flakes)flakes.mesh.visible=false;
      return null;
    }
    const floor=ground?.(x,z)??0;
    const fall=front.update(x,z,landing+(y-floor<7?floor:y),time);
    const rate=fall.rain+fall.snow+fall.hail;
    if(rate>0&&!flakes){
      flakes=createSnowfall({sun:surface.groundSun.value,seed:origin.seed,dayObscuration:shade});
      scene.add(flakes.mesh);
    }
    if(flakes){
      flakes.setScene(null,width,height);
      flakes.update(time,rate,.5*height*camera.projectionMatrix.elements[5],fall);
    }
    return fall;
  }
  const hdr=renderer.extensions.has('EXT_color_buffer_float');
  const height=hdr?192:128;
  const target=new WebGLRenderTarget(4*height,height,{depthBuffer:false,
    ...(hdr?{type:HalfFloatType}:{}),wrapS:RepeatWrapping});
  const world=new Scene(),eye=new OrthographicCamera(-1,1,1,-1,.1,10);
  eye.position.set(0,2,0);
  const u={...air.uniforms,planetBasis:{value:axes},weather:{value:weather},cloudDensity:{value:cloudDensity},
    cloudPixelAngle:{value:Math.PI/(2*height)},stormCell:{value:new Vector4(0,0,0,0)},
    stormState:{value:new Vector4(0,0,0,0)},chargeSite:{value:new Vector2()},
    dayObscuration:shade,sun:surface.groundSun,moonDirection:{value:new Vector3()},
    moonRadius:{value:0},solarEclipse:{value:0},moonlight:{value:0},
    solarTint:{value:new Vector3()},skyTint:{value:new Vector3()},lunarTint:{value:new Vector3()}};
  // The pane is cached, while direct light, cloud shadows, wetness
  // and slopes can keep evolving at their own simulation frequency.
  const day=surface.day={sun:u.sun,moonDirection:u.moonDirection,moonlight:u.moonlight,
    solarEclipse:u.solarEclipse,solarTint:u.solarTint,lunarTint:u.lunarTint,skyTint:u.skyTint,
    dayObscuration:shade,moonTransmission:{value:1},showers:{value:front.showers},
    showerBase:{value:5300},showerStrength:{value:0},nadirEyeAltitude:{value:landing},clearance:{value:0}};
  const sheet=new Mesh(new PlaneGeometry(2,2),new ShaderMaterial({
    uniforms:u,depthTest:false,depthWrite:false,toneMapped:false,
    vertexShader:'varying vec2 chart; void main(){chart=uv; gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:panorama,
  }));
  sheet.frustumCulled=false;
  world.add(sheet);
  const beam=new Vector3();
  let stamp,eclipse,lunar,veil,spectrum,transmission=1,requested=height;
  function update(sky,seconds,{x=0,y=2,z=0}={},heightAt){
    const time=gameWeatherEpoch+seconds;
    surface.groundSun.value.fromArray(sky.sun);
    const ground=receiver.update(time,sky.sun[1]);
    setSurfaceStocks(surface,ground,landing);
    surface.pack=snowDepth(ground.soil.snow,ground.temperature);
    if(deposit&&time>deposit.time){
      surface.accumulation+=time-deposit.time>120?
        retainedSnow(column,deposit.time,time,sky.sun[1]):
        snowDepth(Math.max(0,ground.soil.snow-deposit.snow),ground.temperature);
    }
    deposit={time,snow:ground.soil.snow};
    const sun=u.sun.value,moon=u.moonDirection.value.fromArray(sky.moon);
    const altitude=landing+y,floor=heightAt?.(x,z)??0;
    const fall=altitude<cloudCeiling?front.update(x,z,landing+(y-floor<7?floor:y),time):null;
    const base=day.showerBase.value=fall?.base??5300;
    const strength=day.showerStrength.value=fall?Math.max(...front.showers):0;
    day.clearance.value=Math.max(0,y-floor);
    day.nadirEyeAltitude.value=Math.max(0,altitude);
    shade.value=strength>0?beamObscuration(front.showers,base-altitude,sun):0;
    const cover=strength>0?beamObscuration(front.showers,base-altitude,moon):0;
    u.moonlight.value=sky.moonlight*(1-cover)*(1-MathUtils.smoothstep(sun.y,-.16,.025));
    u.solarEclipse.value=sky.solarEclipse;
    spectrum=lightSpectrum(sky);
    for(const key of ['solarTint','lunarTint','skyTint'])u[key].value.fromArray(spectrum[key]);
    // The panorama follows the simulation, including pauses and jumps.
    // Lifting off the terrain changes the atmospheric path. Turning the
    // head in place leaves the preintegrated cloud volume intact.
    if(stamp!==undefined&&Math.abs(time-stamp)<5&&1-sun.dot(beam)<.00075&&
      Math.abs(eclipse-sky.solarEclipse)<.018&&Math.abs(lunar-u.moonlight.value)<.05&&
      Math.abs(veil-shade.value)<.075&&Math.abs(eye.position.y-altitude)<48&&
      Math.hypot(x-eye.position.x,z-eye.position.z)<96)return false;
    stamp=undefined;
    if(requested!==target.height){
      target.setSize(4*requested,requested);
      u.cloudPixelAngle.value=Math.PI/(2*requested);
    }
    beam.copy(sun);
    eye.position.set(x,altitude,z);
    eclipse=sky.solarEclipse;lunar=u.moonlight.value;veil=shade.value;
    air.update(time,axes);
    day.moonTransmission.value=lunar>0&&moon.y>0?beamTransmission(columns,axes,moon,time,x,z):1;
    transmission=sun.y>0?beamTransmission(columns,axes,sun,time,x,z):day.moonTransmission.value;
    const previous=renderer.getRenderTarget();
    try{
      renderer.setRenderTarget(target);
      renderer.render(world,eye);
      stamp=time;
    }finally{renderer.setRenderTarget(previous);}
    return true;
  }
  function setHeight(pixels){
    if(!Number.isFinite(pixels)||pixels<1)throw new RangeError('invalid sky height');
    requested=Math.min(height,Math.floor(pixels));
    // A larger capture needs a sharper sky now. Reuse it until the next
    // cloud update when restoring the smaller live view.
    if(requested<=target.height)return false;
    stamp=undefined;
    return true;
  }
  return {update,setHeight,surface,precipitation,density:cloudDensity,texture:target.texture,get spectrum(){return spectrum;},get transmission(){return transmission;},dispose(){
    flakes?.mesh.removeFromParent();flakes?.dispose();
    sheet.geometry.dispose();sheet.material.dispose();weather.dispose();cloudDensity.dispose();target.dispose();
  }};
}
