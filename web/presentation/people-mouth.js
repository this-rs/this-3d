import {faceSunGLSL} from './people-sun.js';
import {MathUtils,Mesh,Vector3,Vector4} from 'three';

// Measure the opening through which light reaches the lining. Both
// People face LODs share these UV landmarks. Keep the samples in
// pre-skinning space, as for oralPoint, so jaw and smile shapes move
// the aperture without applying the head rotation twice.
export function createLipWindow(face){
  const {uv,position}=face?.geometry?.attributes??{};
  const centre=new Vector4(0,0,0,0),shape=new Vector4(0,0,0,0);
  const uniforms={lipCentre:{value:centre},lipShape:{value:shape},lipLift:{value:0}};
  const fallback={uniforms,update(){}};
  if(!uv||!position||uv.count!==position.count)return fallback;
  const samples=[[512,546],[512,618],[434,580],[590,580]].map(([u,v])=>{
    let best=100,index=-1;
    for(let i=0;i<uv.count;i++){
      const x=uv.getX(i)*1024-u,y=uv.getY(i)*1024-v;
      const d=x*x+y*y;
      if(d<best){best=d;index=i;}
    }
    return {index,p:new Vector3()};
  });
  if(samples.some(s=>s.index<0))return fallback;
  const [{p:a},{p:b},{p:left},{p:right}]=samples;
  function update(){
    for(const {index,p} of samples)
      Mesh.prototype.getVertexPosition.call(face,index,p).multiplyScalar(1000);
    const width=Math.abs(right.x-left.x)*.5;
    // At full gape the exported jaw draws the upper lip down by
    // ~3 mm. Compensate that motion at the central upper rim only.
    // Preserve contact on consonants and the seal on a rounded vowel.
    const gape=face.morphTargetInfluences?.[face.morphTargetDictionary?.['jaw-open']]??0;
    uniforms.lipLift.value=2.95*MathUtils.smoothstep(gape,.17,.88)*MathUtils.smoothstep(a.y-b.y,4,19);
    a.y+=uniforms.lipLift.value;
    const y=.5*(a.y+b.y),z=.5*(a.z+b.z);
    centre.set(.5*(right.x+left.x),y,z,width);
    shape.set(Math.max(0,.5*(a.y-b.y)),.5*(right.y+left.y)-y,
      .5*(right.y-left.y)*Math.sign(right.x-left.x),.5*(right.z+left.z)-z);
  }
  return {uniforms,update};
}

// People living_mouth in crates/people/gpu/surface.wgsl. The GLB carries
// an estimate of the open mouth's visible hemisphere in COLOR_0.w.
// It is occlusion data, not translucency. _KIND is mouth::Matter.
const oralVaryings='varying vec3 oralPoint,oralForward,oralUp; varying float oralKind;\n';
const mouthLight=oralVaryings+faceSunGLSL+/* glsl */`
uniform float lipOpening;
uniform vec4 lipCentre,lipShape;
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
    // Sample the curved slit instead of assuming every source is
    // aligned with the enamel. Allow the corners to rise asymmetrically.
    bool measured=lipCentre.w>5.;
    float width=measured?lipCentre.w:18.;
    float x=oralPoint.x-lipCentre.x;
    float u=clamp(x/width,-1.,1.);
    float depth=max(1.,(measured?lipCentre.z+lipShape.w*u*u:111.)-oralPoint.z);
    vec2 ray=vec2(dot(l,cross(up,forward)),dot(l,up))*depth/max(facing,.045);
    u=clamp((x+ray.x)/width,-1.,1.);
    float y=measured?oralPoint.y-lipCentre.y-u*(u*lipShape.y+lipShape.z):0.;
    float gap=measured?lipShape.x:14.*lipOpening;
    vec2 intercept=(ray+vec2(x,y))/vec2(width,.26+gap);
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
// The measured sky exposure of the lower molars can be only 10%.
// Their light is mostly reflected by the lining. Preserve the measured
// solid angle there, rather than broadening it as on a thin incisor.
float depthMM=max(0.,(lipCentre.w>5.?lipCentre.z:111.)-oralPoint.z);
float recess=smoothstep(12.,50.,depthMM)*(1.-smoothstep(.15,.43,sees));
float aperture=saturate(mix(sees,sqrt(sees),(.34+.42*enamel)*(1.-recess))*admission);
aperture*=1.-.52*recess*enamel;
// The front of a moving tongue can approach the incisors well beyond
// its baked occlusion sample. Approximate a diffuse return from the
// opposing enamel. The root and a closed mouth receive no correction.
float returnLight=tongue*smoothstep(.07,.67,lipOpening)*(.08+.27*smoothstep(42.,90.,oralPoint.z));
aperture+=returnLight*(1.-aperture);
float scale=length(fwidth(oralPoint));
float closeUp=1.-smoothstep(.20,.85,scale);
vec2 p=oralPoint.xy+vec2(.26,.86)*oralPoint.z;
vec2 dorsal=oralPoint.xz+oralPoint.y*vec2(.19,-.53);
vec2 cell=mat2(.91,.42,-.42,.91)*dorsal*1.08;
float grain=oralGrain(floor(cell));
vec2 centre=.5+.38*(vec2(grain,oralGrain(floor(cell)+13.))-.5);
float surfaceR=length(fract(cell)-centre);
float fine=1.-smoothstep(.45,1.58,length(fwidth(dorsal)));
float papilla=fine*tongue*(1.-smoothstep(.085,.35,surfaceR))*(.31+.69*grain);
float sulcus=tongue*exp(-.49*oralPoint.x*oralPoint.x)*(1.-smoothstep(48.,96.,oralPoint.z));
float stria=sin(oralPoint.y*5.2+.67*sin(p.x*3.1))*closeUp;
roughnessFactor=clamp(.29-.046*enamel+.18*tongue+.036*stria-.07*papilla,.19,.56);
diffuseColor.rgb*=1.+papilla*vec3(.27,.12,.08)-.19*sulcus;
float relief=.081*papilla+enamel*.006*stria-.23*sulcus;
vec3 dx=dFdx(-vViewPosition)*1000.,dy=dFdy(-vViewPosition)*1000.;
vec3 sx=cross(dy,normal),sy=cross(normal,dx);
float det=dot(dx,sx);
vec3 slope=(dFdx(relief)*sx+dFdy(relief)*sy)*sign(det)/max(1.e-6,abs(det));
normal=normalize(normal-slope*inversesqrt(1.+6.*dot(slope,slope)));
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
        reflectedLight.indirectDiffuse*=mix(vec3(1.),vec3(1.,.51,.39),recess*enamel);
        reflectedLight.indirectSpecular*=aperture*aperture;`);
  };
}
