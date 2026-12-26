import * as T from 'three';
import {lathe} from './metalwork.js';
import {lighting} from './optics.js';

// A repeatable source of submillimetre tooling marks, filtered in texture space.
function grain(){
  const data=new Uint8Array(512*512);
  let seed=127;
  for(let i=0;i<data.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    data[i]=seed>>>24;
  }
  const map=new T.DataTexture(data,512,512,T.RedFormat);
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.generateMipmaps=true;
  map.magFilter=T.LinearFilter;
  map.minFilter=T.LinearMipmapLinearFilter;
  map.anisotropy=4;
  map.needsUpdate=true;
  return map;
}

// Analytic reflections of the gold hands. Intersect the reflected ray
// with the underside of each moving blade. The roughness cone broadens
// the footprint with distance and attenuates sub-pixel highlights.
const localLight=/* glsl */`
uniform vec4 handAxes;
vec3 reflectHand(vec3 light,vec3 p,vec3 ray,vec2 axis,float z,float w,float len,float spread){
  float t=(z-p.z)/max(.09,ray.z);
  vec2 hit=p.xy+t*ray.xy;
  float along=dot(hit,axis);
  float side=abs(dot(hit,vec2(-axis.y,axis.x)));
  float width=mix(.27,w,smoothstep(-2.35,2.6,along))*(1.-clamp((along-2.6)/(len-2.6),0.,1.));
  float blur=.045+max(0.,t)*spread;
  float cover=strip(side,width,blur)*smoothstep(-2.35-blur,-2.35+blur,along);
  cover*=smoothstep(0.,.12,t)*smoothstep(.07,.2,ray.z)*width/(width+.6*blur);
  return mix(light,vec3(.11,.055,.018),cover);
}`;

const reflection=/* glsl */`
  vec3 n=normalize((vec4(normal,0.)*viewMatrix).xyz);
  vec3 eyeVector=(vec4(vViewPosition,0.)*viewMatrix).xyz;
  vec3 w=cameraPosition-eyeVector;
  vec3 v=normalize(eyeVector);
  vec3 r=reflect(-v,n);
  float rough=material.roughness;

  vec3 p=localPosition;
  // Parallel hairlines stay attached to the rotating blanks. The barrel
  // and bezel carry circular machining marks instead.
  vec2 st=length(p.xy)>21. ? vec2(p.x*.018,length(p.xy)*.19) : vec2(.011*p.x,.19*p.y);
  float line=texture2D(finishNoise,st+vec2(.07,.1)*p.z).r-.5;
  float grain=texture2D(finishNoise,p.xy*.145).r-.5;
  // Circular graining on the recessed plate and Geneva stripes across
  // the top bridges. Vary reflection direction as well as albedo.
  float tool=0.;
  if(p.z< -2.35 && n.z>.92){
    vec2 grid=p.xy/.94;
    grid.x+=.5*floor(grid.y);
    vec2 disk=fract(grid)-.5;
    float phase=length(disk)*62.;
    tool=.146*dot(normalize(disk+.0001),normalize(v.xy+.0001))+
         .09*sin(phase)*(1.-smoothstep(.6,3.,fwidth(phase)));
  }
  if(p.z>.42 && p.z<1.12 && n.z>.975 && length(p.xy)<17.6){
    float stripe=fract(.59*p.x+.17*p.y+.004*p.y*p.y);
    tool=.17*(stripe-.5)+.07*sin(6.283*stripe);
  }
  // Stretch the lobe across the direction of brushing. The milling
  // direction rotates with each part instead of sliding across its face.
  vec2 across=length(p.xy)>21. ? normalize(w.xy) : millAxis;
  float spread=rough*rough;
  vec2 blur=.012+spread*(.47+1.24*abs(across));
  vec2 tilt=across*(line*.071+tool*.09)+vec2(-across.y,across.x)*grain*.019;
  vec3 ray=normalize(r+vec3(tilt,0.));
  vec3 card=studio(w,ray,blur);
  if(w.z<2.18&&ray.z>.07&&dot(w.xy,w.xy)<315.){
    // Occlusion and reflected gold from the inside of the chapter ring.
    float inside=length(w.xy+ray.xy*(max(0.,1.44-w.z)/ray.z));
    card=mix(card,vec3(.16,.095,.044),smoothstep(17.18,17.92,inside));
    card=reflectHand(card,w,ray,handAxes.zw,2.18,.65,20.55,spread);
    card=reflectHand(card,w,ray,handAxes.xy,1.79,.97,14.4,spread);
  }
  float grazing=pow(1.-clamp(dot(n,v),0.,1.),5.);
  vec3 f0=mix(vec3(.04),diffuseColor.rgb,metalnessFactor);
  float cavity=mix(.22,1.,smoothstep(-2.6,1.42,p.z));
  float surface=1.+rough*(.68*line+.33*grain);
  outgoingLight+=mix(f0,vec3(1.),grazing)*card*cavity*surface*(1.-.6*rough);
  outgoingLight*=1.+grain*.11+line*.11+tool;

  #include <opaque_fragment>
`;

export function finishes(){
  const noise=grain(),handAxes=new T.Vector4();
  // Corundum is a dielectric. Use uncoated Fresnel reflection and a
  // tinted return from a polished backing under the stone. The path
  // length is a slab approximation, independent of edge refraction.
  const ruby=new T.MeshStandardMaterial({color:0x480310,roughness:.13,metalness:0});
  ruby.onBeforeCompile=shader=>{
    shader.fragmentShader=lighting+'\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 n=normalize((vec4(normal,0.)*viewMatrix).xyz);
      vec3 delta=(vec4(vViewPosition,0.)*viewMatrix).xyz;
      vec3 w=cameraPosition-delta;
      vec3 v=normalize(delta);
      vec3 path=refract(-v,n,1./ior);
      float ci=clamp(dot(n,v),0.,1.);
      float ct=clamp(-dot(n,path),.001,1.);
      float rs=(ci-ior*ct)/(ci+ior*ct);
      float rp=(ior*ci-ct)/(ior*ci+ct);
      float f=.5*(rs*rs+rp*rp);
      vec3 reflection=studio(w,reflect(-v,n),vec2(.01));
      float depth=w.z<0. ? .385 : .24;
      vec3 trans=exp(-vec3(2.3,12.,7.6)*(2.*depth/ct));
      vec3 backing=studio(w,reflect(path,vec3(0.,0.,1.)),vec2(.085));
      outgoingLight+=f*reflection+(1.-f)*(1.-f)*trans*(.117+.38*backing);
      #include <opaque_fragment>
    `);
  };
  function metal(color,roughness,metalness=.89){
    const material=new T.MeshStandardMaterial({color,roughness,metalness});
    material.onBeforeCompile=shader=>{
      shader.uniforms.handAxes={value:handAxes};
      shader.uniforms.finishNoise={value:noise};
      shader.vertexShader='varying vec3 localPosition; varying vec2 millAxis;\n'+shader.vertexShader
        .replace('#include <begin_vertex>','#include <begin_vertex>\nlocalPosition=position; millAxis=modelMatrix[1].xy;');
      shader.fragmentShader='varying vec3 localPosition; varying vec2 millAxis;\nuniform sampler2D finishNoise;\n'+lighting+localLight+'\n'+
        shader.fragmentShader.replace('#include <opaque_fragment>',reflection);
    };
    return material;
  }
  const materials={
    brass:metal(0xd3a458,.292), gold:metal(0xffce84,.154), copper:metal(0xcc7540,.29),
    steel:metal(0xbfc6ca,.24), smoke:metal(0x677180,.31), dark:metal(0x4a535c,.46),
    spring:metal(0x50729a,.31), blue:metal(0x0b2548,.22,.78), red:metal(0xd94826,.28,.35), ruby
  };
  return {materials,noise,handAxes};
}

export function desktop(noise){
  const material=new T.ShaderMaterial({
    uniforms:{tex:{value:noise}},
    vertexShader:`
      varying vec2 p;
      void main(){
        p=position.xy;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 p;
      uniform sampler2D tex;
      void main(){
        float coarse=texture2D(tex,p*.00075).r;
        float nap=texture2D(tex,p*vec2(.034,.091)).r;
        float fine=texture2D(tex,p*.042+nap*.005).r;
        float shade=smoothstep(22.,31.,length(p-vec2(2.,-2.)));
        float spot=exp(-length(p-vec2(-31.,17.))*.038);
        vec3 col=vec3(.027,.046,.069)*(.15+2.25*spot)*(.72+.5*coarse)*(.25+.96*fine+.52*nap);
        gl_FragColor=vec4(col*(.06+.94*shade),1.);
      }`
  });
  const mesh=new T.Mesh(new T.PlaneGeometry(600,600),material);
  mesh.position.z=-5.74;
  mesh.renderOrder=20;
  return mesh;
}

// The steep rolled lip is real geometry. The shallow optical cap is
// evaluated together with the focus pass in lens.js.
export function crystalLip(){
  const surface=lathe([[22.36,2.42],[22.33,2.59],[22.27,2.76],[22.13,2.97],
    [21.97,3.12],[21.77,3.2],[21.52,3.246]],192);
  return new T.Mesh(surface,new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`
      varying vec3 p,n;
      void main(){
        p=position;n=normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:lighting+`
      varying vec3 p,n;
      void main(){
        vec3 v=normalize(cameraPosition-p);
        vec3 normal=normalize(n);
        float a=clamp(dot(normal,v),0.,1.);
        vec3 F=reflectance(a,sqrt(1.-(1.-a*a)/(ior*ior)));
        float weight=max(F.r,max(F.g,F.b));
        vec3 reflected=studio(p,reflect(-v,normal),vec2(.014));
        gl_FragColor=vec4(reflected*F/weight,weight);
      }`
  }));
}
