import {leafTransmissionGLSL} from './plant-light.js';
import {shootShape} from './shoot-shape.js';
import {barkGLSL} from './bough.js';
import * as THREE from 'three';

// A centimetre-scale surface field shared by understory and canopy.
// Each layer stores (encoded tangent normal XY, tissue, coverage).
// Premultiply ALL attributes by coverage for hardware mip filtering.
// Low tissue values are lignified stems, then veins, mature lamina
// and finally the pale new growth. Holes have no optical properties.
const size=768,area=size*size;
const tau=Math.PI*2;
const clamp=x=>Math.max(0,Math.min(1,x));
let field,models;
function bake(shapes){
  let model;
  const data=new Uint8ClampedArray(area*5*4);
  let base=0,seed;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  function paint(x,y,a,s,t,m){
    if(x<2||x>=size-2||y<0||y>=size-2||a<=0)return;
    const k=4*(base+x+y*size),w=255*a;
    data[k]=data[k]*(1-a)+w*(.5+.5*s);
    data[k+1]=data[k+1]*(1-a)+w*(.5+.5*t);
    data[k+2]=data[k+2]*(1-a)+w*m;
    data[k+3]=data[k+3]*(1-a)+w;
  }
  // Rasterise transverse sections along the dominant axis. A fascicle
  // is two curved, tapered blades sharing a sheath and a growth age.
  function shaft(x,y,a,l,w,end,curve,tissue,roll=0){
    const c=Math.cos(a),s=Math.sin(a);
    const vertical=Math.abs(s)>Math.abs(c);
    const axis=vertical?s:c,cross=vertical?c:s;
    const u=vertical?y:x,v=vertical?x:y;
    const n=Math.ceil(Math.abs(l*axis)),sign=axis<0?-1:1;
    for(let i=0;i<=n;i++){
      const p=Math.round(u)+i*sign,t=clamp((p-u)/(l*axis));
      const centre=v+cross*l*t+(vertical?-curve:curve)*t*t/axis;
      const radius=w+(end-w)*t,r=(radius+.5)/Math.abs(axis);
      for(let j=Math.ceil(centre-r);j<=centre+r;j++){
        const d=(j-centre)*axis*(vertical?-1:1);
        const f=clamp(radius+.5-Math.abs(d));
        const ridge=.68*d/(radius+.4)+roll*(t-.35);
        paint(vertical?j:p,vertical?p:j,f,-s*ridge,c*ridge,tissue*(.86+.14*t));
      }
    }
  }
  function blade(x,y,a,l,r,slender,age){
    const c=Math.cos(a),s=Math.sin(a);
    const flex=(rand()-.5)*.49,lean=(rand()-.5)*1.44,roll=(rand()-.5)*1.08;
    const veins=6+Math.floor(rand()*3),fold=.22+.24*rand();
    model?.blade(x,y,a,l,r,age,veins,fold,flex,roll);
    const length=l*.84,petiole=l-length;
    shaft(x,y,a,petiole+.85,.95,.55,0,.17);
    x+=c*petiole;y+=s*petiole;
    const ex=x+c*length,ey=y+s*length;
    const left=Math.max(2,Math.floor(Math.min(x,ex)-r*1.35));
    const right=Math.min(size-3,Math.ceil(Math.max(x,ex)+r*1.35));
    const bot=Math.max(2,Math.floor(Math.min(y,ey)-r*1.35));
    const top=Math.min(size-3,Math.ceil(Math.max(y,ey)+r*1.35));
    for(let j=bot;j<=top;j++)for(let i=left;i<=right;i++){
      const t=((i-x)*c+(j-y)*s)/length;
      if(t<0||t>=1)continue;
      const d=(j-y)*c-(i-x)*s-r*flex*(4*t*(1-t));
      const h=Math.abs(d),side=d<0?-1:1;
      const phase=(t-.42*h/length+.035*side)*veins;
      const corrugation=Math.abs(phase-Math.round(phase));
      const scallop=Math.abs(3*phase-Math.round(3*phase));
      const profile=slender?4*t*(1-t):2.78*Math.sqrt(t)*(1-t)*(.93+.24*t);
      const width=r*profile*(1-(slender?.026:.145)*corrugation-.07*scallop);
      const opacity=clamp(width+.55-h);
      if(!opacity)continue;
      const mid=clamp(.65+.013*length*(1-t)-h);
      const vein=clamp(.88-corrugation*length/veins)*(.71-.32*t);
      const across=lean+roll*(t-.5)+side*(fold+.12*Math.sin(tau*phase)-.47*h/r);
      const along=.41*(t-.44)+flex*d/r;
      const inv=1/Math.sqrt(1+across*across+along*along);
      const pigment=(age+.13*t+.042*side+.072*(rand()-.5))*(1-.65*Math.max(mid,vein));
      paint(i,j,opacity,(c*along-s*across)*inv,(s*along+c*across)*inv,Math.max(.18,pigment));
    }
  }
  function broadleaf(slender){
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
  function shoot(x,y,angle,l,young,pine){
    const c=Math.cos(angle),s=Math.sin(angle);
    const pigment=.33+.2*rand()+(young?.28:0);
    model?.bud(x,y,angle,l,young,pigment);
    shaft(x,y,angle,l,1.9,.7,0,.09);
    const n=Math.round(l*(pine?.41:.91));
    for(let i=0;i<n;i++){
      const t=(i+rand()*.85)/n,side=i%2?1:-1;
      const bx=x+c*l*t,by=y+s*l*t;
      const spread=(pine?.93:1.28)*(1-.6*t);
      const a=angle+side*spread*(.46+.76*rand());
      const m=clamp(pigment+.105*t+.12*(rand()-.5)+(young?.16:0));
      if(pine){
        const len=(45+43*rand())*(1-.21*t),bend=(rand()-.5)*len*.27;
        const div=.047+.164*rand();
        for(const sign of [-1,1])shaft(bx,by,a+sign*div,len*(.84+.25*rand()),
          1.02,.16,bend+sign*len*.021,m,(rand()-.5)*.93);
      }else{
        const len=(12+23*rand())*(1-.25*t);
        shaft(bx,by,a,len,.93+.94*rand(),.59,(rand()-.5)*len*.29,m,(rand()-.5)*.94);
      }
    }
  }
  function conifer(pine){
    model?.stem(384,1,Math.PI/2,649,4,1,0,.076);
    shaft(384,1,Math.PI/2,649,4,1,0,.076);
    const branches=pine?14:17;
    for(let i=0;i<branches;i++){
      const t=(i+rand()*.59)/branches,sign=i%2?1:-1,y=45+569*t;
      const dx=sign*(177+102*rand())*(1-.76*t),dy=(79+114*rand())*(1-.57*t);
      const a=Math.atan2(dy,dx);
      model?.stem(384,y,a,Math.hypot(dx,dy),2.1,.64,0,.073);
      shaft(384,y,a,Math.hypot(dx,dy),2.1,.64,0,.073);
      const count=pine?6:9;
      for(let j=0;j<count;j++){
        const u=(j+.24+.68*rand())/count;
        const angle=a+(j%2?1:-1)*(.44+.81*rand());
        const l=(pine?38+27*rand():45+61*rand())*(1-.54*t);
        shoot(384+dx*u,y+dy*u,angle,l,u>.74&&rand()<.52,pine);
      }
    }
    for(let i=-1;i<=1;i++)shoot(384,598+i*9,Math.PI/2+.63*i,pine?65:104,rand()>.21,pine);
  }
  // The regional stand, the meadow and lakeside trees share the same
  // organ models. Give willow and the second spruce shoot their own layer.
  for(let layer=0;layer<5;layer++){
    model=shapes&&layer<4?shootShape(layer,size):null;
    seed=5481+layer*9356;base=layer*area;
    if(layer===1||layer===3)broadleaf(layer===3);
    else conifer(layer===2);
    if(model)shapes.push(model.finish());
  }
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
  const texture=new THREE.DataArrayTexture(field,size,size,5);
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.anisotropy=2;
  texture.needsUpdate=true;
  if(library)library.foliar=texture;
  return texture;
}

// Area-filtered mask for the distant crown projections. Preserve the
// existing packed bark format, with pine, broadleaf, fir in R, G, B.
export function crownCoverage(pixels,width){
  prepare();
  for(let family=0;family<3;family++){
    const scale=family===1?.71:family===2?.52:.57;
    const k=family*area*4+3;
    for(let j=0;j<width;j++)for(let i=0;i<width;i++){
      const x=Math.floor((i+.25)*size/width),x1=Math.floor((i+.75)*size/width);
      const y=size*Math.floor((j+.25)*size/width),y1=size*Math.floor((j+.75)*size/width);
      pixels[4*(j*width+i)+2-family]=scale*.25*(field[k+4*(y+x)]+field[k+4*(y+x1)]
        +field[k+4*(y1+x)]+field[k+4*(y1+x1)]);
    }
  }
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
