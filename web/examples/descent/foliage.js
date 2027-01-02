import {leafTransmissionGLSL} from './plant-light.js';
import {shootShape} from './shoot-shape.js';
import {createBrush} from './brush.js';
import {barkGLSL} from './bough.js';
import * as THREE from 'three';

// A centimetre-scale surface field of the thickets by the lake: a broad
// leaf and a willow. The trees have their own twigs: see twigs.js.
const size=768,area=size*size,kinds=[1,3];
let field,models;
function broadleaf(rand,model,shaft,blade,slender){
  model?.stem(384,1,Math.PI/2,649,4,.9,0,.068);
  shaft(384,1,Math.PI/2,649,4,.9,0,.068);
  const branches=slender?15:13;
  for(let i=0;i<branches;i++){
    const t=(i+rand()*.63)/branches,y=38+549*t,sign=i%2?1:-1;
    const dx=sign*(202+81*rand())*Math.sqrt(1-t*t*.98);
    const dy=(85+146*rand())*(1-.39*t);
    const angle=Math.atan2(dy,dx);
    model?.stem(384,y,angle,Math.hypot(dx,dy),2.2,.58,0,.071);
    shaft(384,y,angle,Math.hypot(dx,dy),2.2,.58,0,.071);
    const count=slender?14:10;
    const season=.32+.18*rand()+.085*t;
    for(let j=0;j<count;j++){
      const u=(j+.37+.48*rand())/count;
      const a=angle+(j%2?1:-1)*(.51+.84*rand());
      const l=Math.min(648-y+(1-u)*40,56+rand()*53)*(1-.18*t);
      blade(384+dx*u,y+dy*u,a,l,l*(slender?.108+.057*rand():.21+.11*rand()),
        slender,season+.21*rand()+.09*u);
    }
  }
  for(let i=0;i<5;i++)blade(384,598+13*i,Math.PI/2+(i%2?1:-1)*(1.12-.25*i),77,slender?12:19,slender,.72);
}
function bake(shapes){
  const data=new Uint8ClampedArray(area*kinds.length*4);
  kinds.forEach((kind,layer)=>{
    let seed=5481+kind*9356;
    const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const model=shapes?shootShape(kind,size):null;
    const {shaft,blade}=createBrush({data:data.subarray(4*layer*area,4*(layer+1)*area),width:size,height:size,rand,model});
    broadleaf(rand,model,shaft,blade,kind===3);
    if(model)shapes.push(model.finish());
  });
  return new Uint8Array(data.buffer);
}

// Only the first flight needs to transfer this field. The unpacked
// example can also generate it locally without a worker.
export function bakeFoliage(){return bake();}

export function bakeCanopy(){
  const shapes=[];
  return {pixels:bake(shapes),shapes};
}
function prepare(baked){
  if(field)return;
  const {pixels,shapes}=baked?.shapes?baked:bakeCanopy();
  field=baked instanceof Uint8Array?baked:pixels;
  models=shapes;
}
export function shootModels(){prepare();return models;}
export function foliageAtlas(library,baked){
  if(library?.foliar)return library.foliar;
  prepare(baked);
  const texture=new THREE.DataArrayTexture(field,size,size,kinds.length);
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.anisotropy=2;
  texture.needsUpdate=true;
  if(library)library.foliar=texture;
  return texture;
}

export const foliageGLSL=/* glsl */`
  ${barkGLSL}
  ${leafTransmissionGLSL}
  uniform highp sampler2DArray foliar;
  varying vec3 shootRay;
  // A local frame from the actual deformed triangle. The sign of the
  // UV determinant also covers mirrored sprouts. All derivatives precede
  // the coverage test, including on the silhouette and along creases.
  vec3 leafLight(vec4 sampleField, vec2 st, vec3 base, vec3 sun, float open, float broad, float opacity){
    vec3 dp=dFdx(shootRay),dq=dFdy(shootRay);
    vec2 du=dFdx(st),dv=dFdy(st);
    if(opacity<.06)discard;
    vec3 field=sampleField.rgb/max(.004,sampleField.a);
    float pixels=max(dot(du,du),dot(dv,dv));
    vec3 filtered=base*(.71+.51*field.b);
    if(pixels>=.0026)return filtered;
    vec3 tx=dp*dv.y-dq*du.y,ty=dq*du.x-dp*dv.x;
    float signUV=du.x*dv.y<du.y*dv.x?-1.:1.;
    vec3 tangent=signUV*tx*inversesqrt(max(dot(tx,tx),1e-26));
    vec3 crossAxis=cross(tangent,signUV*ty);
    vec3 axis=crossAxis*inversesqrt(max(dot(crossAxis,crossAxis),1e-26));
    vec2 tilt=field.xy*2.-1.;
    vec3 n=axis*sqrt(max(.025,1.-dot(tilt,tilt)))+tangent*tilt.x+cross(axis,tangent)*tilt.y;
    vec3 eye=-shootRay*inversesqrt(max(.0001,dot(shootRay,shootRay)));
    if(dot(n,eye)<0.)n=-n;
    float nl=dot(n,sun)*smoothstep(0.,.12,sun.y);
    float forward=max(0.,-dot(eye,sun));
    float through=max(-nl,0.);
    float direct=max(nl,0.);
    float young=smoothstep(.35,.91,field.b);
    float lamina=smoothstep(.16,.42,field.b);
    float wood=1.-smoothstep(.10,.18,field.b);
    // Opposite-side light is filtered through chlorophyll. Thick veins
    // intercept it. Shaded needles retain a cooler waxy upper face.
    vec3 pigment=mix(vec3(.71,.86,.89),vec3(1.32,1.21,.68),young);
    vec3 c=base*pigment*(.72+.17*n.y+open*(.16+.56*direct));
    float transmit=through*(.26+forward*forward*1.04)*(.46+.54*broad);
    c+=leafTransmission(sun.y)*open*lamina*transmit*(.46+.54*young);
    // Keep flushing tips the same colour as their spatial counterparts.
    c+=vec3(.159,.216,.038)*(1.-broad)*smoothstep(.65,.89,field.b)
      *(.49+.51*open)*(.56+.58*direct+.66*transmit);
    c*=.64+.36*lamina;
    vec3 halfVector=eye+sun;
    float glint=max(0.,dot(n,halfVector)*inversesqrt(max(.0001,dot(halfVector,halfVector))));
    glint*=glint;glint*=glint;glint*=glint;glint*=glint;
    // At a distance a texel integrates many orientations. Suppress the
    // unresolved specular lobe instead of leaving flashing white dots.
    float detail=1.-smoothstep(.00006,.0026,pixels);
    c+=vec3(.24,.27,.30)*open*glint*glint*direct*detail;
    c=mix(c,twigLight(direct,open),wood);
    return mix(filtered,c,detail);
  }
`;
