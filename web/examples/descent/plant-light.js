import {localSun} from '../../src/solar-position.js';
import {MathUtils,Vector3,Vector4} from 'three';

// The light gaps that shaped a mature stand are part of the site. Hold
// both the sweep direction and the orientation of its response fixed.
export const growingSun=Object.freeze(new Vector3(...localSun()));

// Near vegetation is authored in display RGB. Bake one colour multiplier
// per material when the site is lit. Preserve the reference afternoon,
// cool the diffuse floor at dusk and warm the low direct light.
export function plantLight({y}){
  const smooth=MathUtils.smoothstep;
  const sky=smooth(y,-.16,.12),beam=smooth(y,0,.12);
  const gold=beam*(1-smooth(y,.08,growingSun.y)),high=smooth(y,growingSun.y,.95);
  return {value:new Vector4(
    .095+.53*sky+.375*beam+.18*gold+.08*high,
    .143+.58*sky+.277*beam-.14*gold+.12*high,
    .235+.60*sky+.165*beam-.40*gold+.17*high,
    beam)};
}

// These local materials work in display space. Keep the unshadowed
// colour for dry weather and scale only the solar part of their fill.
// Collect each shared uniform once, outside the render loop. The eye
// opens in a wood: what is not exposed by `dayDisplay` is opened here.
export function plantWeather(scene){
  const lights=new Map();
  scene.traverse(object=>{
    const uniforms=object.material?.uniforms,v=uniforms?.plantDay?.value;
    if(v&&!lights.has(v))lights.set(v,{lit:v.clone(),own:!uniforms.dayExposure});
  });
  let last=0,open=1;
  return (obscuration,exposure=1)=>{
    if(last===obscuration&&open===exposure)return;
    last=obscuration;open=exposure;
    // A display value goes as the light to the power 1/2.2.
    const wide=exposure**(1/2.2);
    for(const [v,{lit,own}] of lights){
      const cover=obscuration*lit.w,k=own?wide:1;
      v.set(k*lit.x*(1-.35*cover),k*lit.y*(1-.28*cover),k*lit.z*(1-.18*cover),lit.w*(1-obscuration));
    }
  };
}

// Projected crown samples are discrete discs. Beyond five tree heights
// they separate into spots. Fade the directional component as the sun
// sets while keeping ambient contact at the root.
export function crownShadow({y}){
  return {inverse:1/Math.max(.2,y),strength:MathUtils.smoothstep(y,0,.12)};
}

// Shared by the geometric shoots and filtered leaf cards. Grazing light
// through the blade travels further through tissue than at noon.
export const leafTransmissionGLSL=/* glsl */`
  vec3 leafTransmission(float height){
    float gold=1.-smoothstep(.08,.36,height);
    return mix(vec3(.34,.52,.084),vec3(.49,.46,.046),gold);
  }
`;
