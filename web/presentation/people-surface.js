// WebGL adaptations of crates/people/gpu/{surface,light}.wgsl. Keep the
// loader's standard materials, shadows, fog, indirect light and tone mapping.
// RE_Direct receives incident radiance *after* distance and shadow tests.
import {Vector3} from 'three';

const skinLight=/* glsl */`
vec3 pigment,dermis;
float openness;
void skinDirect(IncidentLight light,vec3 p,vec3 n,vec3 v,vec3 cc,PhysicalMaterial m,inout ReflectedLight lit){
  // Let red travel further around the terminator. Diffuse sees a softer
  // normal than the specular interface, never a blurred albedo.
  float cosine=dot(dermis,light.direction);
  vec3 wrap=vec3(.17,.10,.07);
  vec3 into=pow(saturate((cosine+wrap)/(1.+wrap)),1.+wrap);
  float comes=saturate(max(cosine,0.)+2.*openness*openness-.75);
  vec3 diffuse=lit.directDiffuse+light.color*pigment*RECIPROCAL_PI*into*mix(vec3(.23,.16,.13),vec3(1.),comes);
  vec3 specular=lit.directSpecular;
  RE_Direct_Physical(light,p,n,v,cc,m,lit);
  lit.directDiffuse=diffuse;
  lit.directSpecular=mix(specular,lit.directSpecular,.72*comes*openness);
}
#undef RE_Direct
#define RE_Direct skinDirect
`;

const skinDetail=/* glsl */`
pigment=diffuseColor.rgb;
openness=texture2D(aoMap,vAoMapUv).r;
dermis=normalize(mix(nonPerturbedNormal,normal,.58));
// The face atlas spans approximately 30 cm. Fade subpixel pores before
// sampling the jittered lattice so a distant face doesn't shimmer.
#ifdef PEOPLE_FACE
  vec2 cell=mat2(.91,.42,-.42,.91)*vNormalMapUv*240.;
  cell+=.17*sin(cell.yx*.93);
  vec2 footprint=fwidth(cell);
  float detail=1.-smoothstep(.26,.85,max(footprint.x,footprint.y));
  if(detail>0.){
    vec2 h=fract(floor(cell)*vec2(.1031,.1137));
    h+=dot(h,h.yx+33.33);
    vec2 centre=.245+.51*fract((h.x+h.y)*h*vec2(7.31,5.17));
    vec2 d=centre-fract(cell);
    float r=length(d),pore=(1.-smoothstep(.055,.242,r))*detail*fract(h.x*71.);
    normal=normalize(normal+.49*pore*(tbn*vec3(d,0.)));
    roughnessFactor=clamp(roughnessFactor+.1*pore,.22,1.);
    pigment*=1.-.10*pore;
    diffuseColor.rgb=pigment;
  }
#endif
`;

const eyeLight=/* glsl */`
uniform vec3 irisColour;
uniform float lid;
varying vec4 opening;
varying vec2 plane;
varying mat3 eyeFrame;
vec3 eyeBase,cup;
float glint,blur;
void eyeDirect(IncidentLight light,vec3 p,vec3 n,vec3 v,vec3 cc,PhysicalMaterial m,inout ReflectedLight lit){
  float nl=saturate((dot(cup,light.direction)+.16)/1.16);
  vec3 h=normalize(v+light.direction);
  float cone=max(0.,1.-dot(n,h));
  // Integrate a small highlight over the footprint of a fragment.
  float reflection=.004*exp(-cone/blur)/blur;
  lit.directDiffuse+=light.color*eyeBase*RECIPROCAL_PI*nl;
  lit.directSpecular+=light.color*reflection*glint;
}
#undef RE_Direct
#define RE_Direct eyeDirect
`;

const eyeSurface=/* glsl */`
vec3 viewLocal=normalize(transpose(eyeFrame)*vViewPosition);
float r=length(plane);
float fine=length(fwidth(plane));
vec3 cornea=vec3(plane,sqrt(max(60.84-r*r,1.)))/7.8;
vec3 ball=vec3(plane,sqrt(max(144.-r*r,1.)))/12.;
vec3 wet=normalize(mix(cornea,ball,smoothstep(5.2,6.6,r)));
vec3 ray=refract(-viewLocal,normalize(cornea),.7485);
vec2 q=plane+ray.xy*(cornea.z*7.8-4.7)/max(-ray.z,.25);
float radius=length(q);
float angle=atan(q.y,q.x+1.e-6);
float fibres=sin(23.*angle+3.*sin(7.*angle))+.6*sin(41.*angle+1.7*radius);
float day=0.;
#if NUM_HEMI_LIGHTS > 0
  day=saturate(.6*hemisphereLights[0].skyColor.g);
#endif
float pupil=mix(2.16,1.42,day);
float edge=.10+.32*fine;
vec3 iris=irisColour*(1.45+.36*fibres*(1.-smoothstep(.3,1.3,fine)));
iris*=1.-.83*smoothstep(4.4,5.85,radius);
iris=mix(vec3(.0015),iris,smoothstep(pupil-edge,pupil+edge,radius));
vec3 white=mix(vec3(.54,.48,.443),vec3(.50,.29,.24),.65*smoothstep(7.5,11.,r));
float mask=1.-smoothstep(5.5-edge,6.05+edge,r);
float sees=opening.w*(1.-.68*lid);
eyeBase=mix(white,iris,mask)*(.24+.76*smoothstep(.32,.98,sees));
eyeBase*=1.-.44*smoothstep(.55,4.7,plane.y+lid*5.);
diffuseColor.rgb=eyeBase;
normal=normalize(eyeFrame*wet);
cup=normalize(eyeFrame*mix(wet,vec3(-q*.10,1.),mask));
vec3 back=reflect(-viewLocal,wet);
float away=length((back.xy-opening.xy)/vec2(.98,max(sees,.08)))+step(back.z,0.);
glint=(1.-smoothstep(.66,1.16,away))*smoothstep(.12,.62,sees);
blur=.0015+min(.08,.0013*fine*fine);
`;

export function dressSurface(mesh,lid){
  const m=mesh.material,profile=m.userData.this;
  if(profile?.teint&&m.normalMap&&m.aoMap){
    if(m.name==='face')m.defines.PEOPLE_FACE=1;
    m.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader
        .replace('#include <lights_physical_pars_fragment>','$&\n'+skinLight)
        .replace('#include <normal_fragment_maps>','$&\n'+skinDetail);
    };
  }
  const eye=profile?.oeil;
  if(eye?.iris?.length===3&&mesh.geometry.hasAttribute('_seen')){
    const irisColour={value:new Vector3().fromArray(eye.iris)};
    m.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,{lid,irisColour});
      shader.vertexShader=`attribute vec4 _seen;
        varying vec4 opening;
        varying vec2 plane;
        varying mat3 eyeFrame;
      `+shader.vertexShader.replace('#include <begin_vertex>',`$&
        opening=vec4(_seen.xyz*2.-1.,_seen.w);
        plane=position.xy*1000.;
        eyeFrame=mat3(normalize(normalMatrix[0]),normalize(normalMatrix[1]),normalize(normalMatrix[2]));`);
      shader.fragmentShader=shader.fragmentShader
        .replace('#include <lights_physical_pars_fragment>','$&\n'+eyeLight)
        .replace('#include <normal_fragment_maps>','$&\n'+eyeSurface);
    };
  }
}
