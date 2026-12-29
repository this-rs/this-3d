import {faceSunGLSL} from './people-sun.js';

// People living_mouth in crates/people/gpu/surface.wgsl. The GLB carries
// an estimate of the open mouth's visible hemisphere in COLOR_0.w.
// It is occlusion data, not translucency. _KIND is mouth::Matter.
const oralVaryings='varying vec3 oralPoint,oralForward,oralUp; varying float oralKind;\n';
const mouthLight=oralVaryings+faceSunGLSL+/* glsl */`
uniform float lipOpening;
float oralGrain(vec2 p){
  vec3 h=fract(p.xyx*vec3(.1031,.11369,.13787));
  h+=dot(h,h.yzx+19.19);
  return fract((h.x+h.y)*h.z);
}
void mouthDirect(IncidentLight light,vec3 p,vec3 n,vec3 v,vec3 cc,PhysicalMaterial m,inout ReflectedLight lit){
  // The actual moving lips decide whether a ray reaches this tooth.
  // Never apply the diffuse cavity approximation to an unblocked sun ray.
  vec3 l=light.direction;
  light.color*=faceSun(n,light.direction).rgb;
  // A shop window or a lamp has no head-space sun map. Estimate whether
  // its ray can exit the mouth through the lip ellipse. Near incisors
  // admit a wider cone than the deep lining. Dimensions are millimetres.
  if(faceBlend<=0.||dot(l,mat3(viewMatrix)*faceDirectionWorld)<.99999){
    vec3 forward=normalize(oralForward),up=normalize(oralUp);
    float facing=dot(l,forward);
    float depth=max(4.,111.-oralPoint.z);
    vec2 ray=vec2(dot(l,cross(up,forward)),dot(l,up))*depth/max(facing,.045);
    vec2 intercept=(ray+vec2(oralPoint.x,0.))/vec2(18.,.38+14.*lipOpening);
    light.color*=smoothstep(.06,.27,facing)*(1.-smoothstep(.64,1.18,length(intercept)));
  }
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
// A hairline slit can reveal individual subpixel samples of the teeth.
// The solid angle available to the enamel vanishes as the lips seal.
admission*=mix(.045,1.,smoothstep(.005,.105,lipOpening));
float aperture=saturate(mix(sees,sqrt(sees),.34+.42*enamel)*admission);
// The front of a moving tongue can approach the incisors well beyond
// its baked occlusion sample. Approximate a diffuse return from the
// opposing enamel. The root and a closed mouth receive no correction.
float returnLight=.14*tongue*smoothstep(.07,.67,lipOpening)*smoothstep(70.,96.,oralPoint.z);
aperture+=returnLight*(1.-aperture);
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
    shader.vertexShader=oralVaryings+'attribute float _kind;\n'+
      shader.vertexShader.replace('#include <morphtarget_vertex>',`$&
        oralPoint=transformed*1000.;
        oralKind=_kind;`)
        .replace('#include <skinnormal_vertex>',`$&
          mat3 oralFrame=normalMatrix;
          #ifdef USE_SKINNING
            oralFrame*=mat3(skinMatrix);
          #endif
          oralUp=oralFrame[1];
          oralForward=oralFrame[2];`);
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
