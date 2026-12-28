import {undergrowthGLSL} from './sun-map.js';
import {plantLight} from './plant-light.js';
import * as THREE from 'three';

export const fernRadius=30;

// Aim for whole samples on the 4x MSAA target. WebGL leaves the actual
// alpha-to-coverage mask to the driver. Centre our four transitions at
// .2, .4, .6 and .8, with a fixed screen phase only within ±.044.
// Below .156 the result is always zero, so .15 is safe for early exits.
export const plantCoverage=/* glsl */`
  float plantCoverage(float opacity){
    vec3 h=fract(floor(gl_FragCoord.xyx)*vec3(.1031,.1030,.0973));
    h+=dot(h,h.yzx+33.33);
    float phase=fract((h.x+h.y)*h.z);
    return .25*floor(clamp(5.*opacity+.44*(phase-.5),0.,4.));
  }`;

// Each leaf has a central rachis, paired pinnae and incised edges.
// Red holds coverage and green its premultiplied light response.
function pinnateLeaf(){
  const width=256,height=512,data=new Uint8ClampedArray(width*height*2);
  function stroke(x,y,r,light){
    x*=2;y*=2;r*=2;
    for(let j=Math.max(1,Math.floor(y-r));j<=Math.min(height-2,y+r+1);j++)
      for(let i=Math.max(1,Math.floor(x-r));i<=Math.min(width-2,x+r+1);i++){
        const a=Math.min(1,r+.5-Math.hypot(i-x,j-y));
        if(a<=0)continue;
        const k=2*(j*width+i);
        data[k]+=a*(255-data[k]);
        data[k+1]+=a*(light-data[k+1]);
      }
  }
  for(let y=1;y<254;y++)stroke(64,y,2.1-.006*y,125+.39*y);
  for(let i=0;i<17;i++)for(const side of [-1,1]){
    const phase=i*4.38+side*2.7;
    const y=43+i*12+side*2.7,t=(y-35)/221;
    const run=63*Math.pow(4*t*(1-t),.62)*(1-.32*t)*(.93+.07*Math.sin(phase));
    const turn=.23+.37*t+.13*Math.cos(phase);
    for(let k=0;k<run;k++){
      const s=k/run,x=64+side*k,h=y+k*(turn+.18*s);
      const tone=125+55*s+26*Math.cos(phase);
      if(!(k%3)){
        const lobe=1+5.9*Math.sqrt(4*s*(1-s))*(1-.4*s);
        for(const e of [-1,1])for(let j=0;j<lobe;j++)
          stroke(x+.56*j*side,h+e*j,1.57-1.13*j/lobe,tone+e*27+6*j);
      }
      stroke(x,h,1.17-.61*s,tone+8);
    }
  }
  const map=new THREE.DataTexture(new Uint8Array(data.buffer),width,height,THREE.RGFormat);
  map.generateMipmaps=true;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return map;
}

// Outer fronds unfurl almost horizontally. Younger ones stand upright.
// Three segments per frond keep the arch visible from above and edge-on.
function rosette(){
  const position=[],uv=[],index=[];
  for(let i=0;i<8;i++){
    const a=2.39996*i,c=Math.cos(a),s=Math.sin(a);
    const reach=.68-.055*i+.10*Math.sin(i*3.8);
    const rise=.22+.061*i,arch=.23-.016*i;
    for(let j=0;j<=3;j++){
      const t=j/3,d=reach*t*(.46+.54*t),k=position.length/3;
      const y=rise*t+arch*4*t*(1-t)-.055*(1-t);
      for(const sign of [-1,1]){
        const side=sign*(.169+.043*Math.sin(i*2.1));
        position.push(d*c-side*s,y+side*.41*Math.sin(a+2*t),d*s+side*c);
        uv.push(sign<0?0:1,t);
      }
      if(j)index.push(k-2,k-1,k,k-1,k+1,k);
    }
  }
  const g=new THREE.InstancedBufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

const vertexShader=`
  attribute vec4 foot,axis,tone;
  uniform vec3 sunlight;
  uniform vec4 plantDay;
  varying vec2 st;
  varying vec3 pigment;
  varying float weight;
  ${undergrowthGLSL}
  void main(){
    vec3 delta=foot.xyz-cameraPosition;
    weight=1.-smoothstep(324.,${fernRadius**2}.,dot(delta,delta));
    if(weight<.15){gl_Position=vec4(0.,0.,2.,1.);return;}
    vec3 p=position;
    mat2 plane=mat2(axis.x,axis.y,-axis.y,axis.x);
    vec2 grade=vec2(axis.z,foot.w);
    p.xz=plane*p.xz;
    float stretch=.37+.65*fract(tone.a);
    p.y*=stretch;
    // Transport the leaf normal through the same stretch and shear.
    vec2 slope=plane*normal.xz*stretch-grade*normal.y;
    vec3 n=normalize(vec3(slope.x,normal.y,slope.y));
    float sun=plantDay.w*abs(dot(n,sunlight));
    float height=max(0.,p.y);
    vec3 albedo=vec3(.31,.445,.214)+sun*vec3(.125,.133,.035);
    float back=max(0.,dot(delta,sunlight))*inversesqrt(max(.001,dot(delta,delta)));
    albedo+=vec3(.17,.18,.029)*uv.y*sun*back*back;
    pigment=plantDay.rgb*(tone.rgb+.055)*undergrowth(foot.xyz)*albedo*(.39+.42*uv.y+.69*height);
    p.y+=dot(grade,p.xz);
    st=uv;
    gl_Position=projectionMatrix*viewMatrix*vec4(foot.xyz+p*axis.w,1.);
  }`;
const fragmentShader=`
  ${plantCoverage}
  uniform sampler2D leaf;
  varying vec2 st;
  varying vec3 pigment;
  varying float weight;
  void main(){
    vec2 sampleLeaf=texture2D(leaf,st,-.25).rg;
    float alpha=weight*smoothstep(.10,.74,sampleLeaf.x);
    alpha=plantCoverage(alpha);
    if(alpha==0.)discard;
    gl_FragColor=vec4(pigment*(.31+1.14*sampleLeaf.y/sampleLeaf.x),alpha);
  }`;

// Young ferns use the original meadow cards. For mature stands retain
// the same roots and grow a 3D rosette beneath the distant silhouette.
export function createBracken(group,cells,capacity,library,sun,shadows){
  const map=library?.bracken??pinnateLeaf();
  if(library)library.bracken=map;
  const g=rosette(),stride=12;
  const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(stride*capacity),stride);
  buffer.setUsage(THREE.DynamicDrawUsage);
  ['foot','axis','tone'].forEach((name,i)=>g.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,4,i*4)));
  const mesh=new THREE.Mesh(g,new THREE.ShaderMaterial({vertexShader,fragmentShader,
    uniforms:{leaf:{value:map},sunlight:{value:sun},plantDay:plantLight(sun),...shadows},defines:shadows?{CANOPY:1}:{},side:THREE.DoubleSide,alphaToCoverage:true}));
  g.instanceCount=0;
  mesh.frustumCulled=mesh.visible=false;
  group.add(mesh);
  const runs=[];
  return {
    update(eye,frustum){
      let count=0,end=0,dirty=false;
      for(const cell of cells){
        if(!cell||cell.bounds.distanceToPoint(eye)>=fernRadius||(frustum&&!frustum.intersectsBox(cell.extent)))continue;
        if(!cell.ferns){
          const {data}=cell,list=[];
          // Broad tile 4 starts at 20. Young fronds stop at .37,
          // mature ones start at .44, leaving room for float rounding.
          for(let k=0;k<data.length;k+=stride)if(data[k+11]>=20.42&&data[k+11]<21)
            for(let j=0;j<stride;j++)list.push(data[k+j]);
          cell.ferns=new Float32Array(list);
        }
        const {ferns}=cell;
        if(!ferns.length)continue;
        if(runs[count]!==ferns)dirty=true;
        runs[count++]=ferns;
        if(dirty)buffer.array.set(ferns,end);
        end+=ferns.length;
      }
      runs.length=count;
      if(dirty){
        buffer.clearUpdateRanges();
        buffer.addUpdateRange(0,end);
        buffer.needsUpdate=true;
      }
      mesh.visible=end>0;
      g.instanceCount=end/stride;
    },
    dispose(){if(!library)map.dispose();}
  };
}
