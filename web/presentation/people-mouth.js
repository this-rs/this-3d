import {faceSunGLSL} from './people-sun.js';

// People living_mouth in crates/people/gpu/surface.wgsl. The GLB carries
// an estimate of the open mouth's visible hemisphere in COLOR_0.w.
// It is occlusion data, not translucency. _KIND is mouth::Matter.
const mouthLight=faceSunGLSL+/* glsl */`
uniform float lipOpening;
varying vec3 oralPoint;
varying float oralKind;
float oralGrain(vec2 p){
  vec3 h=fract(p.xyx*vec3(.1031,.11369,.13787));
  h+=dot(h,h.yzx+19.19);
  return fract((h.x+h.y)*h.z);
}
void mouthDirect(IncidentLight light,vec3 p,vec3 n,vec3 v,vec3 cc,PhysicalMaterial m,inout ReflectedLight lit){
  // The actual moving lips decide whether a ray reaches this tooth.
  // Never apply the diffuse cavity approximation to an unblocked sun ray.
  light.color*=faceSun(n,light.direction).rgb;
  RE_Direct_Physical(light,p,n,v,cc,m,lit);
}
#undef RE_Direct
#define RE_Direct mouthDirect
`;

const surface=/* glsl */`
float sees=pow(saturate(diffuseColor.a),1.15);
diffuseColor.a=1.;
float enamel=step(2.5,oralKind);
float tongue=step(1.5,oralKind)-enamel;
// Enamel returns skylight through a much longer scattering path than
// the lining. Attenuate by visible solid angle even at a narrow smile.
float admission=mix(.21+.24*enamel,1.05,smoothstep(.015,.61,lipOpening));
float aperture=saturate(mix(sees,sqrt(sees),.34+.42*enamel)*admission);
float scale=length(fwidth(oralPoint));
float closeUp=1.-smoothstep(.20,.85,scale);
vec2 p=oralPoint.xy+vec2(.26,.86)*oralPoint.z;
float grain=oralGrain(floor(p*1.63));
float surfaceR=length(fract(p*1.63)-.5);
float papilla=closeUp*tongue*(1.-smoothstep(.09,.5,surfaceR))*(.45+.55*grain);
float stria=sin(oralPoint.y*5.2+.67*sin(p.x*3.1))*closeUp;
roughnessFactor=clamp(.29-.046*enamel+.18*tongue+.036*stria-.07*papilla,.19,.56);
diffuseColor.rgb*=1.+papilla*vec3(.1,-.12,-.14);
float relief=.046*papilla+enamel*.006*stria;
vec3 dx=dFdx(-vViewPosition)*1000.,dy=dFdy(-vViewPosition)*1000.;
vec3 sx=cross(dy,normal),sy=cross(normal,dx);
float det=dot(dx,sx);
normal=normalize(normal-(dFdx(relief)*sx+dFdy(relief)*sy)*sign(det)/max(1.e-6,abs(det)));
`;

export function dressMouth(material,field){
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,field);
    shader.vertexShader='attribute float _kind; varying vec3 oralPoint; varying float oralKind;\n'+
      shader.vertexShader.replace('#include <begin_vertex>',`$&
        oralPoint=position*1000.;
        oralKind=_kind;`);
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <lights_physical_pars_fragment>','$&\n'+mouthLight)
      .replace('#include <normal_fragment_maps>','$&\n'+surface)
      .replace('#include <aomap_fragment>',`$&
        // Indirect light bounced by oral tissue is warmer, especially
        // in the recesses. No additional emission in shadow.
        reflectedLight.indirectDiffuse*=aperture*mix(vec3(1.,.66,.56),vec3(1.),max(.75*enamel,aperture));
        reflectedLight.indirectSpecular*=aperture*aperture;`);
  };
}
