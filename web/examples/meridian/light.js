import * as T from 'three';
import {lathe} from './metalwork.js';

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

// Analytic area cards in the studio. Broaden the specular response with
// roughness and move it across the part as the reflected direction changes.
const cards=/* glsl */`
float strip(float x,float width,float blur){
  return 1.-smoothstep(width-blur,width+blur,abs(x));
}
vec3 studio(vec3 r,float b){
  float top=max(0.,r.z);
  vec3 c=vec3(.034,.042,.063)+vec3(.18,.20,.25)*top;
  c+=vec3(2.5,2.4,2.28)*strip(r.x+.47,.21,b)*smoothstep(.09,.48,r.z);
  c+=vec3(1.1,1.35,1.75)*strip(r.y-.67,.13,b)*smoothstep(-.32,.42,r.z);
  c+=vec3(5.,3.7,2.3)*strip(r.x-.78,.071,b)*smoothstep(-.5,.12,r.z);
  c+=vec3(2.6,2.,1.4)*strip(r.y+.8,.13,b)*smoothstep(-.42,.65,r.x);
  return c;
}`;

const reflection=/* glsl */`
  vec3 n=normalize((vec4(normal,0.)*viewMatrix).xyz);
  vec3 v=normalize((vec4(vViewPosition,0.)*viewMatrix).xyz);
  vec3 r=reflect(-v,n);
  float rough=material.roughness;
  vec3 card;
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
  card=studio(normalize(r+vec3(line*.13+tool*.12,grain*.049,0.)),.035+.75*rough*rough);
  float grazing=pow(1.-clamp(dot(n,v),0.,1.),5.);
  vec3 f0=mix(vec3(.04),diffuseColor.rgb,metalnessFactor);
  float cavity=mix(.22,1.,smoothstep(-2.6,1.42,p.z));
  float surface=1.+rough*(.96*line+.53*grain);
  outgoingLight+=mix(f0,vec3(1.),grazing)*card*cavity*surface*(1.-.6*rough);
  outgoingLight*=1.+grain*.11+line*.11+tool;
  // A flag partially masks the long light, giving polished faces a gradient.
  outgoingLight*=.79+.21*sin(.27*p.x+.21*p.y+5.*r.x+1.6*r.y);
  #include <opaque_fragment>
`;

export function finishes(){
  const noise=grain();
  function metal(color,roughness,metalness=.89){
    const material=new T.MeshStandardMaterial({color,roughness,metalness});
    material.onBeforeCompile=shader=>{
      shader.uniforms.finishNoise={value:noise};
      shader.vertexShader='varying vec3 localPosition;\n'+shader.vertexShader
        .replace('#include <begin_vertex>','#include <begin_vertex>\nlocalPosition=position;');
      shader.fragmentShader='varying vec3 localPosition;\nuniform sampler2D finishNoise;\n'+cards+'\n'+
        shader.fragmentShader.replace('#include <opaque_fragment>',reflection);
    };
    return material;
  }
  const materials={
    brass:metal(0xd3a458,.34), gold:metal(0xffce84,.18), copper:metal(0xcc7540,.29),
    steel:metal(0xbfc6ca,.28), smoke:metal(0x677180,.36), dark:metal(0x4a535c,.46),
    spring:metal(0x50729a,.31), blue:metal(0x0b2548,.22,.78), red:metal(0xd94826,.28,.35), ruby:metal(0x760426,.14,.53)
  };
  return {materials,noise};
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
  return mesh;
}

// A weak reflection from a domed, coated cover. Preserve the underlying
// depth for focusing on the hands and the train through the glass.
export function crystal(){
  const surface=lathe([[22.36,2.42],[22.20,2.94],[21.5,3.21],[19,3.42],
    [16,3.61],[12,3.78],[8,3.89],[4,3.96],[0,3.98]],144);
  return new T.Mesh(surface,new T.ShaderMaterial({
    transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    vertexShader:`
      varying vec3 p,n;
      void main(){
        p=position;n=normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:cards+`
      varying vec3 p,n;
      void main(){
        vec3 v=normalize(cameraPosition-p);
        vec3 r=reflect(-v,normalize(n));
        float f=.007+.39*pow(1.-max(0.,dot(normalize(n),v)),5.);
        gl_FragColor=vec4(studio(r,.08)*vec3(.70,.85,1.)*f,1.);
      }`
  }));
}
