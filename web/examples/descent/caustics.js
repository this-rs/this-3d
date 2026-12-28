import * as T from 'three';
import {lakeSurface,windOptics} from './wake-surface.js';

// Trace equal-area sun samples through the same normal field used for
// reflection, including the wake. Count where they arrive on the bottom.
// The chart is in sun coordinates: the undeflected rays map to themselves.
// A receiver off the bed picks up the pattern along its solar light path.
export const causticLight=/* glsl */`
uniform sampler2D flux;
uniform vec3 fluxChart;
uniform vec2 solarOffset;
float focusedSun(vec3 world){
  if(sun.y<=0.)return 1.;
  vec2 uv=(world.xz-world.y*solarOffset-fluxChart.xy)*fluxChart.z;
  float edge=smoothstep(.35,.47,max(abs(uv.x),abs(uv.y)));
  float energy=texture2D(flux,.5+uv).r*5.;
  float fade=(1.-edge)*smoothstep(.02,.85,-world.y)*(1.-smoothstep(8.,18.,-world.y));
  return mix(1.,clamp(energy,.19,3.8),.83*fade);
}`;

const project=/* glsl */`
uniform sampler2D field,bathymetry;
uniform vec3 sun,waterSpans,fluxChart;
${lakeSurface}
// One solar source covers a square of side 1/16 m on the surface.
// The source is isotropic so there is no split grazing footprint.
vec4 dayWaterWaves(sampler2D source,vec2 p,mat2 dp,vec2 period){
  return textureGrad(source,p/period,dp[0]/period,dp[1]/period);
}
${windOptics}
uniform vec2 solarOffset;
varying vec2 landing;
varying float energy;
float depthAt(vec2 p){
  float a=textureLod(bathymetry,p/waterSpans.x+.5,0.).x;
  return a*a*waterSpans.z;
}
void main(){
  vec2 source=fluxChart.xy+position.xy/fluxChart.z;
  float depth=depthAt(source);
  vec4 water=lakeSample(source);
  float breaking=smoothstep(.011,.14,length(water.xy)+.72*water.a);
  vec2 slope=windFacets(source,mat2(1./16.),breaking)+water.xy;
  depth=max(0.,depth+water.z);
  vec3 ray=refract(-sun,normalize(vec3(slope.x,1.,slope.y)),1./1.333);
  vec2 direction=ray.xz/max(.27,-ray.y);
  float receiver=depthAt(source+direction*depth);
  receiver=depthAt(source+direction*receiver);
  vec2 tile=position.xy+(direction+solarOffset)*receiver*fluxChart.z;
  gl_Position=vec4(tile*2.,0.,1.);
  gl_PointSize=3.;
  landing=(tile+.5)*SIDE;
  energy=.2*smoothstep(.0,.13,depth);
}`;
const deposit=/* glsl */`
varying vec2 landing;
varying float energy;
void main(){
  // Quadratic B-spline, unit total energy for every subpixel offset.
  vec2 d=abs(gl_FragCoord.xy-landing);
  vec2 w=mix(.75-d*d,.5*(1.5-d)*(1.5-d),step(vec2(.5),d));
  gl_FragColor=vec4(energy*w.x*w.y,0.,0.,1.);
}`;

export function createCaustics(uniforms) {
  const size=320,step=1/16,span=size*step;
  const target=new T.WebGLRenderTarget(size,size,{depthBuffer:false,
    minFilter:T.LinearMipmapLinearFilter,generateMipmaps:true});
  const axis=new T.Vector2();
  const chart=new T.Vector3(0,0,1/span);
  const light={sun:uniforms.sun,flux:{value:target.texture},fluxChart:{value:chart},solarOffset:{value:axis}};
  const geometry=new T.BufferGeometry(),positions=new Float32Array(size*size*3);
  for(let i=0;i<size*size;i++){
    positions[i*3]=(i%size+.5)/size-.5;
    positions[i*3+1]=(Math.floor(i/size)+.5)/size-.5;
  }
  geometry.setAttribute('position',new T.BufferAttribute(positions,3));
  const pass=new T.ShaderMaterial({vertexShader:project,fragmentShader:deposit,
    uniforms:{...uniforms,fluxChart:light.fluxChart,solarOffset:light.solarOffset},
    defines:{SIDE:size.toFixed(1)},transparent:true,blending:T.AdditiveBlending,depthWrite:false,depthTest:false});
  const rays=new T.Points(geometry,pass);
  rays.frustumCulled=false;
  function update(renderer,camera,x,z,depth) {
    // At night receivers use diffuse light only. Never project a stale
    // pattern from the opposite side of the planet into the lake.
    const sun=light.sun.value;
    if(sun.y<=0)return;
    axis.set(sun.x,sun.z).multiplyScalar(1/Math.sqrt(1.333**2-1+sun.y**2));
    chart.x=Math.round((x+axis.x*depth)/step)*step;
    chart.y=Math.round((z+axis.y*depth)/step)*step;
    renderer.setRenderTarget(target);
    renderer.render(rays,camera);
    renderer.setRenderTarget(null);
  }
  return {light,update,rays,target,dispose(){pass.dispose();geometry.dispose();target.dispose();}};
}
