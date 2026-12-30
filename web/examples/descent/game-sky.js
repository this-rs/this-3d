// The same planetary air mass as the explorer, rendered once for all
// views, surface reflections and indirect lighting in a play session.
import {HalfFloatType,Matrix3,Mesh,OrthographicCamera,PlaneGeometry,RepeatWrapping,
  Scene,ShaderMaterial,Vector2,Vector3,Vector4,WebGLRenderTarget} from 'three';
import {daylightGLSL} from '../../src/daylight.js';
import {lightSpectrum} from '../../src/light-spectrum.js';
import {atmosphere,cloudDetail,weatherField,weatherGLSL} from './weather.js';
import {createCloudColumns} from './software-clouds.js';
import {radius} from './site.js';

export const panoramaGLSL=/* glsl */`
uniform sampler2D nadirSky;
vec4 nadirAir(vec3 r){
  float u=atan(r.x,-r.z)/6.28318530718+.5;
  float v=asin(clamp(r.y,0.,1.))/1.57079632679;
  return texture2D(nadirSky,vec2(u,v));
}
`;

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

export function createGameSky(renderer,basis){
  const axes=new Matrix3().fromArray(basis),air=atmosphere();
  const weather=weatherField(),cloudDensity=cloudDetail();
  const columns=createCloudColumns({weather,cloudDensity});
  const hdr=renderer.extensions.has('EXT_color_buffer_float');
  const height=hdr?192:128;
  const target=new WebGLRenderTarget(4*height,height,{depthBuffer:false,
    ...(hdr?{type:HalfFloatType}:{}),wrapS:RepeatWrapping});
  const world=new Scene(),eye=new OrthographicCamera(-1,1,1,-1,.1,10);
  eye.position.set(0,2,0);
  const u={...air.uniforms,planetBasis:{value:axes},weather:{value:weather},cloudDensity:{value:cloudDensity},
    cloudPixelAngle:{value:Math.PI/(2*height)},stormCell:{value:new Vector4(0,0,0,0)},
    stormState:{value:new Vector4(0,0,0,0)},chargeSite:{value:new Vector2()},
    dayObscuration:{value:0},sun:{value:new Vector3()},moonDirection:{value:new Vector3()},
    moonRadius:{value:0},solarEclipse:{value:0},moonlight:{value:0},
    solarTint:{value:new Vector3()},skyTint:{value:new Vector3()},lunarTint:{value:new Vector3()}};
  const sheet=new Mesh(new PlaneGeometry(2,2),new ShaderMaterial({
    uniforms:u,depthTest:false,depthWrite:false,toneMapped:false,
    vertexShader:'varying vec2 chart; void main(){chart=uv; gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:panorama,
  }));
  sheet.frustumCulled=false;
  world.add(sheet);
  const beam=new Vector3();
  let stamp,transmission=1;
  function update(sky,seconds){
    const time=41200+seconds;
    const sun=u.sun.value;
    // The panorama follows the simulation, including pauses and jumps.
    // A turn of the player's head never requires a second volume pass.
    const delta=1-sun.dot(beam.fromArray(sky.sun));
    if(stamp!==undefined&&Math.abs(time-stamp)<5&&delta<.00075&&
      Math.abs(u.solarEclipse.value-sky.solarEclipse)<.018&&
      Math.abs(u.moonlight.value-sky.moonlight)<.05)return false;
    stamp=undefined;
    sun.fromArray(sky.sun);
    u.moonDirection.value.fromArray(sky.moon);
    u.moonlight.value=sky.moonlight;
    u.solarEclipse.value=sky.solarEclipse;
    const spectrum=lightSpectrum(sky);
    for(const key of ['solarTint','lunarTint','skyTint'])u[key].value.fromArray(spectrum[key]);
    air.update(time,axes);
    transmission=beamTransmission(columns,axes,sun.y>0?sun:u.moonDirection.value,time);
    const previous=renderer.getRenderTarget();
    try{
      renderer.setRenderTarget(target);
      renderer.render(world,eye);
      stamp=time;
    }finally{renderer.setRenderTarget(previous);}
    return true;
  }
  return {update,density:cloudDensity,texture:target.texture,get transmission(){return transmission;},dispose(){
    sheet.geometry.dispose();sheet.material.dispose();weather.dispose();cloudDensity.dispose();target.dispose();
  }};
}
