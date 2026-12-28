import * as THREE from 'three';
import {createFoliageLight} from '../../src/foliage-light.js';
import {noise,radius,elevation} from './site.js';
import {climate,createPlacement,grade} from './placement.js';
import {instanceWrites} from './meadow.js';
import {createAerialForest} from './aerial-forest.js';
import {growingSeason,niche} from './ecology.js';

function sequence(seed) {
  return ()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
}

// Keep the authored clearing at the trailhead. Elsewhere the planting
// streams use the actual point on the sphere (including at ±180 degrees),
// while moisture and frost change gradually across neighbouring sites.
export function siteHabitat(seed,origin) {
  if(origin?.home||(!origin&&!seed))return null;
  const smooth=THREE.MathUtils.smoothstep;
  const [ex,ey,ez,x,y,z,sx,sy,sz]=origin?.basis??[1,0,0,0,1,0,0,0,1];
  if(origin){
    const dm=k=>Math.round(k*radius*10);
    seed=Math.imul(dm(x),73856093)^Math.imul(dm(y),19349663)^Math.imul(dm(z),83492791);
    seed=Math.imul(seed^(seed>>>16),2246822507)||1;
  }
  // Match the polar cap in biomeGLSL, then let sheltered montane
  // stands survive a little higher than the exposed tree line.
  const polar=(.32*x+.33*y-z)/Math.hypot(.32,.33,1);
  const thaw=1-smooth(polar,.63,.89);
  const u=origin?radius*(x+.41*y):seed*.01,v=origin?radius*(z-.37*y):seed*.013;
  const w=origin?radius*(y-.41*x+.37*z):seed*.027;
  const rain=noise(u/7800,v/7800);
  function moisture(east,south) {
    const a=u+east*(ex+.41*ey)+south*(sx+.41*sy);
    const b=v+east*(ez-.37*ey)+south*(sz-.37*sy);
    const c=w+east*(ey-.41*ex+.37*ez)+south*(sy-.41*sx+.37*sz);
    return THREE.MathUtils.clamp(.5+.13*rain+.29*noise(a/125,b/125)
      +.23*noise((b-.39*a+.6*c)/31,(a+.39*b-.85*c)/31),0,1);
  }
  function trees(h,wet) {
    return thaw*(1-smooth(h+213*(.5-wet),260,670))*(.16+.84*smooth(wet,.19,.68));
  }
  function grass(h) {
    return thaw*(1-smooth(h,510,1080));
  }
  return {seed,thaw,moisture,trees,grass,warmth:growingSeason(z,0)};
}

function map(pixels,size,format=THREE.RedFormat) {
  const t=new THREE.DataTexture(pixels,size,size,format);
  t.generateMipmaps=true;
  t.minFilter=THREE.LinearMipmapLinearFilter;
  t.magFilter=THREE.LinearFilter;
  t.needsUpdate=true;
  return t;
}

// Keep coverage in separate channels so the mip chain never mixes a
// spray with its neighbour. R/G/B hold pine, broadleaf, fir. A is bark.
function needles() {
  const rand=sequence(7262),size=512,pixels=new Uint8Array(size*size*4);
  function stroke(channel,x,y,dx,dy,width,light) {
    const n=Math.ceil(Math.hypot(dx,dy));
    for(let i=0;i<n;i++) {
      const col=Math.floor(x+i*dx/n),row=Math.floor(y+i*dy/n);
      for(let j=row-width;j<=row+width;j++)for(let k=col-width;k<=col+width;k++) {
        if(j<0||j>=size||k<0||k>=size)continue;
        const index=(j*size+k)*4+channel;
        pixels[index]=Math.max(pixels[index],light);
      }
    }
  }
  // Long paired needle bundles are gathered towards the growing ends
  // of a pine twig. Broad leaves occupy separate petioles and retain
  // the crease either side of the main vein, even under filtering.
  function blade(x,y,angle,length,width,tone){
    const c=Math.cos(angle),s=Math.sin(angle);
    for(let i=0;i<length;i++){
      const t=i/length,r=width*Math.sqrt(4*t*(1-t))*(1.16-.38*t);
      for(let j=-r;j<=r;j++){
        const a=Math.round(x+c*i-s*j),b=Math.round(y+s*i+c*j);
        if(a<1||a>=size-1||b<1||b>=size-1)continue;
        const k=4*(a+b*size)+1;
        pixels[k]=Math.max(pixels[k],tone*(Math.abs(j)<.7?1.12:j>0?1:.76));
      }
    }
  }
  for(const broad of [false,true]){
    const ch=+broad;
    stroke(ch,256,2,0,490,2,100);
    for(let i=0;i<16;i++){
      const t=(i+rand()*.63)/16,y=29+451*t,side=i%2?1:-1;
      const dx=side*(130+75*rand())*(1-.73*t),dy=(.93-.54*t)*(70+64*rand());
      stroke(ch,256,y,dx,dy,1,100);
      for(let j=0;j<12;j++){
        const u=(j+.37)/12,x=256+u*dx,z=y+u*dy;
        const angle=Math.atan2(dy,dx)+(j%2?1:-1)*(.46+.74*rand());
        const length=(26+rand()*43)*(1-.37*t);
        if(broad)blade(x,z,angle,length,length*(.15+.16*rand()),114+108*rand());
        else{
          const stem=length*.51;
          stroke(ch,x,z,stem*Math.cos(angle),stem*Math.sin(angle),0,99);
          for(let k=0;k<16;k++){
            const l=length*(.23+.46*rand()),a=angle+(rand()-.5)*2.12;
            const d=stem*(.45+.55*rand());
            stroke(ch,x+d*Math.cos(angle),z+d*Math.sin(angle),l*Math.cos(a),l*Math.sin(a),0,101+121*rand());
          }
        }
      }
    }
  }
  // Leave air between individual needles and entire shoots. The central
  // stalk joins the next spray even in the sparse lower whorls.
  stroke(2,256,2,0,490,2,131);
  for(let i=0;i<18;i++) {
    const t=(i+rand()*.57)/18,sign=i%2?1:-1,origin=38+441*t;
    const dx=sign*197*(1-t)**.60*(.64+.39*rand()),dy=(1-t)*(72+79*rand());
    stroke(2,256,origin,dx,dy,1,145);
    for(let j=0;j<12;j++) {
      const along=(j+rand()*.35)/12,x=256+dx*along,y=origin+dy*along;
      const angle=Math.atan2(dy,dx)+(j%2?1:-1)*(.46+.62*rand());
      const len=(20+41*rand())*(1-t*.55);
      const bright=81+132*rand();
      stroke(2,x,y,len*Math.cos(angle),len*Math.sin(angle),0,bright);
      for(let s=0;s<19;s++) {
        const a=angle+(rand()-.5)*2.91;
        const tip=4+13*rand();
        stroke(2,x+len*Math.cos(angle)*s/19,y+len*Math.sin(angle)*s/19,
          tip*Math.cos(a),tip*Math.sin(a),s<7?1:0,bright+41*rand());
      }
    }
  }
  // Fissures, flakes and small ridges over a continuous trunk colour.
  for(let i=3;i<pixels.length;i+=4)pixels[i]=74+22*rand();
  for(let i=0;i<2900;i++) {
    const x=rand()*512,y=rand()*562-50,u=rand()*10-5,v=8+34*rand();
    stroke(3,x,y,u,v,1,86+79*rand());
    stroke(3,x+1,y+2,u,v*.65,0,119+92*rand());
  }
  const atlas=map(pixels,size,THREE.RGBAFormat);
  atlas.wrapS=atlas.wrapT=THREE.RepeatWrapping;
  atlas.anisotropy=2;
  return atlas;
}

// Six growth habits per family, each from two directions. An array
// keeps each silhouette independent all the way down to the last mip.
// The far pass still needs just two planes and one filtered tap.
const profiles=[
  [134,498,.08,.66,  .02,22], [167,489,.27,.54, .23,17],
  [205,496,.31,.39,-.06,17], [104,475,.23,.69,-.12,23],
  [231,495,.43,.45, .08,15], [153,435,.27,.32,-.23,16],
  [192,485,.50,.42, .04,15], [211,472,.43,.39,-.11,14],
  [239,490,.55,.44, .10,15], [159,467,.44,.47, .12,16],
  [241,479,.54,.42,-.07,15], [197,483,.56,.45,-.03,16],
  [239,494,.15,.57, .04,12], [290,466,.33,.36,-.09,10],
  [269,475,.43,.44, .08,10], [217,487,.19,.52,-.13,13],
  [289,491,.18,.38, .11,11], [252,467,.42,.42,-.10,12],
];
const habits=profiles.length/3;
function envelope(t,belly,taper,family){
  if(family===1){
    const d=(t-belly)/(t<belly?belly:1-belly);
    return Math.max(0,1-d*d)**taper;
  }
  return t<belly?.43+.57*t/belly:((1-t)/(1-belly))**taper;
}

export function crownAtlas() {
  const width=256,height=512,area=width*height;
  const pixels=new Uint8Array(area*profiles.length*2);
  const rand=sequence(852231);
  function stroke(layer,x,y,u,v,r,brightness) {
    const n=Math.ceil(Math.max(Math.abs(u),Math.abs(v)));
    for(let i=0;i<n;i++) {
      const a=Math.floor(x+i*u/n),b=Math.floor(y+i*v/n);
      if(a<=r||b<=r||a>=width-r-1||b>=height-r-1)continue;
      const k=layer*area+a+b*width;
      for(let j=-r;j<=r;j++)for(let h=-r;h<=r;h++) {
        const index=k+j*width+h;
        pixels[index]=Math.max(pixels[index],brightness);
      }
    }
  }
  // Paint sparse, lit crowns in depth order. Keep the gaps between
  // adjacent limbs much wider than a leaf so they survive minification.
  function lobe(layer,cx,cy,r,light,tilt){
    const ry=r*(.73+.54*rand()),lift=rand()-.5;
    for(let j=Math.floor(cy-ry);j<=cy+ry;j++){
      if(j<1||j>=height-1)continue;
      const v=(j-cy)/ry;
      for(let i=Math.floor(cx-r);i<=cx+r;i++){
        if(i<1||i>=width-1)continue;
        const u=(i-cx)/r,depth=1-u*u-v*v;
        if(depth<0)continue;
        const k=layer*area+i+j*width;
        // A shared highlight per packet of leaves plus smaller holes
        // at the tips. Cover and irradiance filter in a single tap.
        const cell=(i>>2)+113*(j>>2);
        const packet=(Math.imul(cell^Math.imul(cell,719),1597334677)>>>0)/4294967296;
        const pore=rand();
        if(depth+.58*packet<.38+.81*pore*pore*pore)continue;
        const sunlit=Math.max(0,.51*Math.sqrt(depth)+.74*v+tilt*u+.21*lift);
        pixels[k]=Math.min(255,light*(.34+.85*sunlit+.39*packet+.23*rand()));
      }
    }
  }
  function roundCrown(layer,base,top,belly,taper,drift){
    const count=21+Math.floor(6*rand()),tilt=rand()>.5?.54:-.54;
    for(let j=0;j<count;j++){
      const t=(j+.75*rand())/count;
      const reach=92*envelope(t,belly,taper,1),angle=2.39996*j+.62*rand();
      const x=128+reach*(drift+Math.cos(angle)*(.61+.32*rand()));
      const y=base+(top-base)*t;
      const root=base-52+(y-base)*.75;
      stroke(layer,128,root,x-128,y-root,1,69);
      const light=(96+75*rand())*(.78+.34*t);
      const r=13+10*rand();
      for(let k=0;k<4;k++){
        const a=angle+k*1.52;
        lobe(layer,x+.76*r*Math.cos(a),y+.86*r*Math.sin(a),(.52+.54*rand())*r,light,tilt);
      }
    }
  }
  // The crown envelope sets where the longest arms grow. Some trees
  // carry their weight low, others lose the skirt or the leading shoot.
  for(let form=0;form<profiles.length;form++) {
    const family=Math.floor(form/habits);
    const [base,top,belly,taper,drift,tiers]=profiles[form];
    for(let view=0;view<2;view++) {
      const layer=form*2+view;
      stroke(layer,128,3,0,base+50,1,102);
      if(family===1){
        roundCrown(layer,base,top,belly,taper,drift);
        continue;
      }
      for(let i=0;i<tiers;i++) {
        const t=(i+rand()*.63)/tiers,y=base+t*(top-base);
        const crown=envelope(t,belly,taper,family);
        const size=(87+19*rand())*crown,arms=(family===2?2:3)+Math.floor(4*rand());
        for(let j=0;j<arms;j++) {
          const angle=2.399*i+6.283*(j+.41*rand())/arms;
          const side=Math.sin(angle);
          const run=(side+drift)*size*(.52+.47*rand());
          const drop=(.45*rand()+.41*t-.55)*size;
          const light=112+92*rand(),origin=y+size*(rand()-.5)*.24;
          if(family===2)stroke(layer,128,origin,run,drop+.19*size,0,80);
          const tips=12+Math.ceil(.11*size);
          for(let k=family===2?Math.floor(.45*tips):0;k<tips;k++) {
            const u=k/tips,x=128+run*u,v=origin+u*(drop+.19*size*u);
            stroke(layer,x,v,run/tips,(drop+.38*size*u)/tips,1,101);
            const span=(8+.28*size)*(.27+.77*rand())*(1.-.49*u);
            const dx=span*(.42*side+(k%2?1:-1)*.52*Math.cos(angle));
            const dy=span*(1.12*rand()+.58*t-.79);
            const brightness=light*(.67+.46*u);
            stroke(layer,x,v,dx,dy,1,brightness);
            for(let s=0;s<8;s++){
              const phase=s/8,l=span*(.25+.41*rand());
              stroke(layer,x+phase*dx,v+phase*dy,l*(rand()-.5),l*(rand()-.55),0,brightness+22*rand());
            }
          }
        }
      }
      // Low scrub in pockets beside the stem. Keep it on the same
      // fading layer, below the first live limbs of the adult tree.
      if(family===0 && form!==2 && form!==5)for(let i=0;i<4;i++) {
        const baseX=24+201*rand(),rise=31+66*rand();
        for(let j=0;j<13;j++) {
          const run=(rand()-.5)*rise*.79,dy=rise*(.42+.57*rand());
          stroke(layer,baseX,66,run,dy,0,117);
          for(let k=0;k<29;k++) {
            const t=.21+.79*rand(),span=(1.15-t)*27;
            stroke(layer,baseX+t*run,66+t*dy,(rand()-.45)*span,rand()*span,1,91+99*rand());
          }
        }
      }
    }
  }
  const atlas=new THREE.DataArrayTexture(pixels,width,height,profiles.length*2);
  atlas.format=THREE.RedFormat;
  atlas.generateMipmaps=true;
  atlas.magFilter=THREE.LinearFilter;
  atlas.minFilter=THREE.LinearMipmapLinearFilter;
  atlas.needsUpdate=true;
  return atlas;
}

// Tapered stems carry irregular whorls of boughs. Offshoots extend
// out of the parent plane, preserving volume when seen from underneath.
// The third texture coordinate distinguishes wood from leaves.
function buildTemplate(near,family=0) {
  const position=[],sample=[],indices=[],rand=sequence(8791),exposure=sequence(5721);
  function point(x,y,z,u,v,kind,light=1) {
    position.push(x,y,z);
    sample.push(u,v,kind,light);
  }
  function quad(a,b,c,d){indices.push(a,b,c,a,c,d);}
  const radial=(a,r,y,u,v,kind)=>point(Math.cos(a)*r,y,Math.sin(a)*r,u,v,kind);
  if(!near) {
    // The projected stem shares the trunk axis through both LODs.
    // The per-tree lean gives the canopy a footprint from above.
    for(let axis=0;axis<2;axis++) {
      const angle=Math.PI*axis/2;
      for(const v of [0,1])for(const u of [0,1]) {
        const r=(u-.5)*.56,y=v*1.16-.16;
        point(r*Math.cos(angle),y,r*Math.sin(angle),u,v,axis);
      }
      const k=axis*4;
      quad(k,k+1,k+3,k+2);
    }
  } else {
    // Lobed buttresses taper into the stem. The ring below the soil
    // closes the root flare on sloping patches without a separate mesh.
    const sides=10;
    for(const [y,r] of [[-.16,.036],[-.008,.046],[.035,.023],[.12,.016],[.4,.011],[.995,.001]]) {
      for(let i=0;i<=sides;i++) {
        const k=position.length/3;
        const angle=i*2*Math.PI/sides;
        const ridge=.7*Math.cos(5*angle)+.3*Math.sin(3*angle);
        const flare=y<=0?.51:y<.05?.27:.08;
        radial(angle,r*(1+flare*ridge),y,i/sides,y*6,3);
        if(k>sides && i>0)quad(k-sides-2,k-sides-1,k,k-1);
      }
    }
    function spray(x,y,z,angle,run,rise,width,roll,kind=2) {
      const k=position.length/3,dx=Math.cos(angle),dz=Math.sin(angle);
      const light=kind===2?.71+.47*exposure():1;
      for(const v of [0,1])for(const u of [-1,1]) {
        const half=u*width*(1-(kind===4 ? .86 : .22)*v),cross=half*Math.cos(roll);
        point(x+run*dx*v-cross*dz,y+rise*v+half*Math.sin(roll),
          z+run*dz*v+cross*dx,.5+.5*u,v,kind,light);
      }
      quad(k,k+1,k+3,k+2);
    }
    for(let i=0;i<16;i++) {
      const tier=(i+.45*rand())/16,arms=3+Math.floor(2.5*rand());
      for(let j=0;j<arms;j++) {
        // The wood and foliage share topology and random branch indices.
        // Change their attachment heights and lengths together so every
        // fork still meets its parent, whichever family owns the stem.
        const base=family===1?.245:family===2?.37:.152;
        const top=family===1?.92:.984;
        const y=base+(top-base)*tier+.051*(rand()-.5)*(1-tier);
        const angle=i*2.399963+(j+.31*rand())*Math.PI*2/arms;
        const length=(.138+.093*rand())*envelope(tier,family===1?.48:.12,
          family===1?.52:family===2?.54:.68,family);
        const live=i>1||rand()<.68,run=length*(live?1:.16+.12*rand());
        const drop=run*((family===1?.07:.2)+.34*rand()-.49*tier);
        const rise=(family===1?.62:family===2?.29:.16)*run+.005*tier;
        const roll=.58+rand()*.45;
        // Taper the wooden base into a hanging spray with upturned tips.
        const fork=live ? .56 : 1;
        const wood=family===1?.0064:.0028;
        spray(0,y,0,angle,run*fork,(rise*fork-drop)*fork,wood*(1-tier)+.0004,.95,4);
        if(!live)continue;
        // Crossing the main spray at a different angle gives it volume
        // when seen edge-on from the trail.
        const sprayWidth=family===2?.19:.35;
        spray(0,y,0,angle,run,rise-drop,sprayWidth*length,roll);
        spray(0,y,0,angle,run,rise-drop,sprayWidth*.97*length,-roll);
        for(let k=0;k<5;k++) {
          const u=family===2?.46+.105*k+.05*rand():.13+.154*k+.07*rand(),sign=k%2?1:-1;
          const len=length*(.44+.28*rand())*(1-.48*u);
          const side=angle+sign*(.62+.62*rand())*(1-.53*u);
          const lift=len*(.59*tier+.99*rand()-(family===1?.36:.91));
          spray(run*u*Math.cos(angle),y+u*(rise*u-drop),run*u*Math.sin(angle),
            side,len,lift,len*(family===2?.36:.51),sign*(rand()*.92+.32));
        }
      }
    }
  }
  return {position:new Float32Array(position),pattern:new Float32Array(sample),index:new Uint16Array(indices)};
}

// Branch topology is invariant across sites. Share immutable CPU arrays
// while giving each live renderer its own disposable geometry.
const templates=[];
function prototype(near){
  const {position,pattern,index}=templates[+near]??=buildTemplate(near);
  const g=new THREE.InstancedBufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(position,3));
  if(near){
    for(const [name,family] of [['broadleaf',1],['pine',2]]){
      const positions=templates[family+1]??=buildTemplate(true,family).position;
      g.setAttribute(name,new THREE.BufferAttribute(positions,3));
    }
  }
  g.setAttribute('pattern',new THREE.BufferAttribute(pattern,4));
  g.setIndex(new THREE.BufferAttribute(index,1));
  return g;
}

// The terrain receiver and the distant crowns share one visibility law.
// Near a walker restore all stems, even at the edge of the baked window.
// This also leaves the entire 56 m transfer from the treeline untouched.
const reach=393,inner=180,horizon=570,nearby=56,edgeEnd=160;
// At .86 through the ramp even an opaque trunk has coverage .0534,
// safely below the .06 fragment cutoff. Reject its whole batch early.
const drawLimit=inner+.86*(horizon-inner);
export const forestWeightGLSL=/* glsl */`
float forestWeight(vec3 root){
  float d=distance(root,cameraPosition);
  float edge=smoothstep(210.,${reach}.,length(root.xz))*smoothstep(${nearby}.,${edgeEnd}.,d);
  return (1.-edge)*(1.-smoothstep(${inner}.,${horizon}.,d));
}
`;

const vertexShader=`
  attribute vec4 root, shape, trait, crown;
  attribute vec4 pattern;
  uniform vec3 light;
  #ifdef STAND
    ${forestWeightGLSL}
  #else
    attribute vec3 broadleaf,pine;
  #endif
  varying vec3 uvKind;
  varying vec4 colour;
  varying float veil;
  void main(){
    uvKind=pattern.xyz;
    // Age changes the length of bare stem independently of tree height.
    // Raise the whorls on the stem, keeping both impostor feet buried.
    bool distant=pattern.z<1.5;
    float family=floor(.5+.5*trait.w);
    float tint=trait.w-2.*family;
    vec3 branch=position;
    float opacity=shape.w;
    #ifdef STAND
      opacity*=forestWeight(root.xyz);
      if(opacity<.0599){gl_Position=vec4(0.,0.,2.,1.);return;}
      // Rotation changes with the tangent chart. The habit must not.
      uvKind.z+=2.*(${habits}.*family+floor(fract(root.w*17.23+tint*7.61)*${habits}.));
    #else
      branch=family==1.?broadleaf:family==2.?pine:position;
      if(pattern.z==2.)uvKind.z=2.-family;
    #endif
    float lift=pattern.z==3. || distant ? 0. : .112*(1.-crown.w)*(1.-branch.y);
    float y=branch.y+lift;
    vec2 side=mat2(shape.x,shape.y,-shape.y,shape.x)*branch.xz;
    // Break the common whorl pattern by twisting mature crowns. The
    // centreline stays fixed, so the twigs remain joined to the stem.
    if(!distant && pattern.z!=3.) {
      float spin=(.24*tint+.33*(crown.w-.5))*(1.-y);
      side=side*(1.-.5*spin*spin)+vec2(-side.y,side.x)*spin;
    }
    float trunk=step(2.5,pattern.z);
    float width=pattern.z==3. ? 1. : trait.x;
    vec2 offset=side*width+trait.yz*y;
    #ifdef STAND
      // Front sprays and the shadowed back of the crown are separated
      // along the line of sight. A vertical cross would put a bright
      // seam down the middle of every crown. Both share one stem.
      vec3 eye=cameraPosition-root.xyz;
      float above=smoothstep(.63,.98,eye.y*inversesqrt(max(.01,dot(eye,eye))));
      // The ground projection of the sight line vanishes at nadir.
      // Blend towards the camera's azimuth without mixing antipodes.
      vec2 facing=vec2(-viewMatrix[2][0],viewMatrix[0][0]);
      vec2 toward=eye.xz*inversesqrt(max(.0001,dot(eye.xz,eye.xz)));
      vec2 dir=normalize(mix(facing,toward,max(0.,dot(facing,toward))*(1.-above)));
      vec2 across=vec2(-dir.y,dir.x);
      float depth=(pattern.z-.5)*.136;
      vec2 spread=across*(position.x+position.z)+dir*(depth+(y-.43)*above*(.43+.09*tint));
      side=spread*(.28*inversesqrt(max(.0001,dot(spread,spread))));
      offset=side*width+trait.yz*y;
    #endif
    vec3 p=root.xyz+vec3(offset.x,y*(1.-.5*crown.w),offset.y)*root.w;
    float reach=length(side);
    float diffuse=dot(side,light.xz)/max(reach,.012);
    float open=mix(mix(crown.x,crown.y,smoothstep(.09,.49,y)),crown.z,smoothstep(.49,.91,y));
    float lit=clamp(.2+.42*y+.61*diffuse,0.,1.);
    vec3 ray=p-cameraPosition;
    float dist=length(ray);
    float back=max(0.,dot(ray,light)/max(.001,dist));
    veil=1.-exp(-.00021*dist);
    float tips=step(1.5,pattern.z)*pattern.y*(1.-trunk);
    vec3 shade=family==1.?vec3(.063,.094,.055):family==2.?vec3(.061,.098,.069):vec3(.041,.074,.063);
    vec3 leaves=family==1.?vec3(.242,.305,.149):family==2.?vec3(.224,.286,.152):vec3(.188,.246,.152);
    vec3 green=mix(shade,leaves,lit*(.21+.79*open));
    green+=tips*vec3(.061,.069,.023);
    green+=tint*vec3(.052,.031,-.018);
    // Outer shoots receive more light than the inner whorls. Varying
    // exposure per spray breaks up the crossed impostor planes.
    float exposed=mix(.52,1.,smoothstep(.012,.14,reach)+.17*y);
    float through=open*back*back*(distant?.21:tips);
    green+=vec3(.22,.193,.085)*through;
    green*=pattern.w*exposed;
    vec3 wood=mix(vec3(.177,.159,.144),vec3(.46,.371,.282),max(.0,diffuse)*open);
    wood*=mix(.52,1.,smoothstep(.0,.085,y));
    colour=vec4(mix(green,wood,trunk)*shape.z,opacity);
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  }`;

const fragmentShader=`
  #ifdef STAND
    uniform highp sampler2DArray atlas;
  #else
    uniform sampler2D atlas;
  #endif
  varying vec3 uvKind;
  varying vec4 colour;
  varying float veil;
  void main(){
    #ifndef STAND
    vec4 texel=texture2D(atlas,uvKind.xy);
    bool bark=uvKind.z>2.5;
    float n=bark?texel.a:uvKind.z<.5?texel.r:uvKind.z<1.5?texel.g:texel.b;
    float cover=bark ? 1. : smoothstep(.066,.52,n);
    vec3 rgb=colour.rgb*(bark ? .28+1.28*n : .69+.70*n);
    if(!bark) {
      // Grazing cards can select the almost uniform tail of the mipmap.
      // Preserve air between the branch ends even at those orientations.
      float edge=abs(uvKind.x-.5)/max(.01,.54-.34*uvKind.y);
      cover*=(1.-smoothstep(.72,1.08,edge))*(1.-smoothstep(.83,1.,uvKind.y));
      rgb*=.77+.39*smoothstep(.14,.74,n);
    }
    #else
      float n=texture(atlas,uvKind).r;
      float lateral=abs(uvKind.x-.5);
      // A filtered stem stays anchored when its projected diameter
      // falls below the footprint of one texture sample.
      float halfWidth=.033*max(.04,1.-uvKind.y);
      float footprint=max(.0001,fwidth(uvKind.x)*.55);
      float stem=clamp((halfWidth+footprint-lateral)/max(.0001,2.*footprint),
                       0.,min(1.,halfWidth/footprint));
      stem*=1.-smoothstep(.29,.50,uvKind.y);
      // Retain the shape of the crown through the mip chain without
      // turning low coverage edge pixels into opaque dark borders.
      float small=smoothstep(.003,.024,fwidth(uvKind.y));
      float cover=max(smoothstep(.055,mix(.43,.29,small),n),stem);
      float wood=stem*(1.-smoothstep(.264,.41,uvKind.y));
      // A filtered silhouette loses signal to empty texels at the rim.
      // Use that loss for coverage only. Treating it as a darkening
      // of the surviving leaves as well would outline every branch.
      float lit=smoothstep(.34,.86,n);
      float opaque=smoothstep(.27,.44,n);
      float exposure=mix(1.,.71+.61*lit,opaque)*(.84+.27*uvKind.y);
      vec3 rgb=mix(colour.rgb*exposure,vec3(.124,.107,.094)*(.7+.5*n),wood);
    #endif
    float alpha=colour.w*cover;
    if(alpha<.06)discard;
    gl_FragColor=vec4(mix(rgb,vec3(.71,.81,.89),veil),alpha);
  }`;

// Only two draws are required even when the camera intersects many cells.
const stride=16;
// Space for nearby crowns streamed from the distant treeline. The two
// existing instanced batches also draw these trunks and branches.
export const treelineBudget=1536;
function batch(near,capacity,material) {
  const geometry=prototype(near);
  const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(stride*capacity),stride,1);
  buffer.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('root',new THREE.InterleavedBufferAttribute(buffer,4,0));
  geometry.setAttribute('shape',new THREE.InterleavedBufferAttribute(buffer,4,4));
  geometry.setAttribute('trait',new THREE.InterleavedBufferAttribute(buffer,4,8));
  geometry.setAttribute('crown',new THREE.InterleavedBufferAttribute(buffer,4,12));
  const mesh=new THREE.Mesh(geometry,material);
  mesh.frustumCulled=false;
  const previous=new Array(capacity),writes=instanceWrites(buffer);
  let count=0;
  return {mesh,add(id,source,offset,opacity){
    // Both shaders cap cover at one. Skip a whole tree only when even
    // its solid trunk falls below the .06 discard, with a rounding guard.
    if(opacity<.0599)return;
    // Moving the eye within a visibility cell often leaves the whole
    // batch intact. Only the LOD transition can change a tree's record.
    const size=count*stride;
    if(previous[count]!==id) {
      previous[count]=id;
      for(let j=0;j<stride;j++)buffer.array[size+j]=source[offset+j];
      buffer.array[size+7]=opacity;
      writes.mark(size,size+stride);
    }else if(buffer.array[size+7]!==Math.fround(opacity)) {
      buffer.array[size+7]=opacity;
      writes.mark(size+7,size+8);
    }
    count++;
  },finish(){
    geometry.instanceCount=count;
    mesh.visible=count>0;
    writes.publish();
    count=0;
  }};
}

// Sample shadows cast by neighbouring crowns at three heights. The bias
// puts receivers at the sunny edge of their own crown. Drop the light
// sweep after writing the results into the immutable instance records.
function bakeCrowns(cells,sun) {
  const canopy=createFoliageLight(sun,{texel:.65});
  for(const cell of cells.values())for(const {data} of cell.trees) {
    const [x,y,z,h]=data,width=data[8],top=h*(1-.5*data[15]);
    canopy.receiver(x,y+.09*top,z,.21*h);
    canopy.receiver(x,y+.49*top,z,.13*h);
    canopy.receiver(x,y+.91*top,z,.035*h);
    const family=Math.round(.5*data[11]),w=width*h;
    if(family===1){
      canopy.cast(x,y+.39*top,z,.151*w,1.2);
      canopy.cast(x,y+.55*top,z,.205*w,1.4);
      canopy.cast(x,y+.72*top,z,.212*w,1.4);
      canopy.cast(x,y+.86*top,z,.139*w,1.1);
    }else if(family===2){
      canopy.cast(x,y+.52*top,z,.148*w,.87);
      canopy.cast(x,y+.69*top,z,.158*w,1.);
      canopy.cast(x,y+.85*top,z,.105*w,.84);
    }else{
      canopy.cast(x,y+.31*top,z,.204*w,1.52);
      canopy.cast(x,y+.52*top,z,.157*w,1.36);
      canopy.cast(x,y+.72*top,z,.117*w,1.27);
      canopy.cast(x,y+.86*top,z,.074*w,1.12);
    }
  }
  const light=canopy.bake();
  let probe=0;
  for(const cell of cells.values())for(const {data} of cell.trees)
    for(let i=0;i<3;i++)data[12+i]=light[probe++];
}

// Project a porous crown rather than a solid cone touching the ground.
// The contact core and each whorl have distinct widths. Use the same
// envelope and tilt as the tree without consuming its planting stream.
function penumbra(shade,cx,cz,r,depth){
  const inv=1/(r*r);
  const x0=Math.max(0,Math.floor(cx-r)),x1=Math.min(1023,Math.floor(cx+r));
  const z0=Math.max(0,Math.floor(cz-r)),z1=Math.min(1023,Math.floor(cz+r));
  for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
    const f=((i+.5-cx)**2+(j+.5-cz)**2)*inv;
    if(f<1){
      const k=j*1024+i;
      shade[k]=Math.min(shade[k],255-depth*(1-f));
    }
  }
}

function castCrown(shade,tree,sun){
  const [x,,z,h,cos,sin,,,width,dx,dz,code]=tree,top=h*(1-.5*tree[15]);
  const family=Math.round(.5*code),tint=code-2*family;
  const hash=h*17.23+tint*7.61;
  const [base,tip,belly,taper,drift]=profiles[family*habits+Math.floor((hash-Math.floor(hash))*habits)];
  const u=h*dx-top*sun.x/sun.y,v=h*dz-top*sun.z/sun.y;
  const breadth=.214*h*width,tiers=Math.max(4,Math.ceil(.61*top));
  penumbra(shade,512+x,512+z,.76+.055*h,144);
  // Only the narrow stem projects across the opening below the skirt.
  for(let s=.35/top;s<base*1.16/512-.16;s+=.35/top)
    penumbra(shade,512+x+s*u,512+z+s*v,.65+.016*h,45);
  let a=cos,b=sin;
  for(let j=0;j<tiers;j++){
    const t=(j+.37)/tiers,s=(base+(tip-base)*t)*1.16/512-.16;
    const size=breadth*envelope(t,belly,taper,family);
    const cx=512+x+s*u+cos*drift*size,cz=512+z+s*v+sin*drift*size;
    // Alternate long and short arms around a golden-angle spiral.
    // The projected sun direction stays fixed for every limb.
    penumbra(shade,cx,cz,.73+.76*size,(family===2?83:125)-48*t);
    if(family===1)penumbra(shade,cx-.72*size*a,cz-.72*size*b,.56+.52*size,93-29*t);
    penumbra(shade,cx+.84*size*a,cz+.84*size*b,.56+.52*size,89-35*t);
    const previous=a;
    a=-.73737*a-.67549*b;
    b=.67549*previous-.73737*b;
  }
}

export function bakeForest(height,sun,origin) {
  const mapSite=createPlacement(origin);
  const aerial=origin?createAerialForest(sun):null;
  const rand=sequence(457421),traits=sequence(93356),shade=new Uint8Array(1024*1024).fill(255);
  const cells=new Map(),lakeRoots=new Map(),obstacles=[];
  const growth=sequence(717161);
  function plant(point,y,stand,growthRate,random,form,age,lake,habitat){
    const {x,z,turn,u,v}=point;
    // The local chart supplies a separate family draw, never the moving
    // tangent frame or the authored lake's interleaved planting stream.
    const seed=Math.imul(Math.floor(u*17),73856093)^Math.imul(Math.floor(v*17),19349663);
    const draw=((Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
    const {leaf,pine,vigor}=habitat;
    const family=draw<leaf?1:draw<leaf+pine?2:0;
    const size=lake?1:(.81+.28*vigor)*(family===1?.93:family===2?1.06:1);
    const h=(3.8+9*random()**1.25)*(.86+.39*stand)*Math.min(1,.38+y/11)*(.59+.41*growthRate)*size;
    const a=turn+random()*Math.PI;
    const gap=lake ? .5+.3*Math.cos(.26*u+.17*v)+.2*Math.sin(.11*u-.39*v):1-stand;
    const low=THREE.MathUtils.smoothstep(.57*gap+.43*age(),.43,.81);
    const width=Math.min(1.25,(.79+.46*form())*(1.-.19*low)*(family===1?1.14:family===2?1.03:.95));
    const gain=(.76+.33*random())*(1.-.14*low)*(.87+.25*vigor);
    const dx=.086*(form()-.5),dz=.084*(form()-.5);
    const tint=.62*(stand-.5)+.78*(form()-.5);
    if(!lake&&x*x+z*z>reach*reach){
      aerial.stamp(x,z,h,width,low,tint,family,vigor);
      return;
    }
    // Consume every trait before fitting the immutable stem to the
    // currently drawn triangle. Its height must never drive the stream.
    y=height(x,z);
    if(!Number.isFinite(y))return;
    const c=Math.cos(turn),s=Math.sin(turn);
    const data=new Float32Array([x,y,z,h,Math.cos(a),Math.sin(a),gain,1,
      width,dx*c-dz*s,dx*s+dz*c,tint+2*family,1,1,1,low]);
    // Reject overlapping roots after sampling all traits, so a rejected
    // sapling does not perturb the rest of the seeded forest.
    if(lake){
      const i=Math.floor(u),j=Math.floor(v),key=i+j*1024;
      for(let m=i-1;m<=i+1;m++)for(let n=j-1;n<=j+1;n++){
        const neighbours=lakeRoots.get(m+n*1024);
        if(neighbours)for(const q of neighbours)
          if((u-q.u)**2+(v-q.v)**2<(.026*(h+q.h))**2)return;
      }
      if(!lakeRoots.has(key))lakeRoots.set(key,[]);
      lakeRoots.get(key).push({u,v,h});
      if(x*x+z*z>600*600)return;
    }
    aerial?.stamp(x,z,h,width,low,tint,family,vigor);
    const key=Math.floor(x/32)+64*Math.floor(z/32);
    let cell=cells.get(key);
    if(!cell)cells.set(key,cell={trees:[]});
    cell.trees.push({data});
    obstacles.push(x,z,.019*h);
    castCrown(shade,data,sun);
  }
  // The original trailhead stand is a geographic landmark too. Replay
  // its seed stream in the lake chart, even after landing beside it.
  if(!origin||(origin.basis[4]>0&&Math.hypot(origin.basis[3],origin.basis[5])*radius<1080)){
    function lakeTree(u,v){
      const y=origin?elevation(u,v):height(u,v);
      if(y<1.4||y>185||Math.abs(u)<17+Math.abs(v)*.16)return;
      const stand=.5+.3*Math.sin(u*.087-v*.097)+.2*Math.cos(u*.033+v*.073);
      const p=mapSite.project(u,v);
      const habitat=niche(p,{y,wet:stand,trees:1,grass:1},grade(p,y));
      plant(p,y,stand,1,rand,traits,growth,true,habitat);
    }
    for(let n=0;n<183;n++) {
      const x=(rand()-.5)*840,z=rand()*480-147;
      for(let i=0;i<39;i++)lakeTree(x+(rand()-.5)*54,z+(rand()-.5)*42);
    }
    // Small outlying stands break up the bare hillside either side of the
    // clearing. Keep the trail and the view across the water open.
    for(const [x,z,r] of [[-43,3,14],[-39,32,12],[37,52,10],[-31,73,11]]) {
      for(let i=0;i<24;i++)lakeTree(x+r*(2*rand()-1),z+r*(2*rand()-1));
    }
  }
  if(origin)mapSite.woods(5.6,900,84188,(point,random)=>{
    const {u,v,sign}=point;
    if(sign>0&&Math.abs(u)<448&&v>-181&&v<361)return;
    const local=climate(point),{y,wet,trees}=local;
    if(y<1.4||random()>=trees)return;
    const habitat=niche(point,local,grade(point,y));
    if(random()*trees>=habitat.cover)return;
    plant(point,y,wet,trees,random,random,random,false,habitat);
  });
  bakeCrowns(cells,sun);
  // One backing store for all tree records. Avoid transferring a
  // separate typed array and bounding sphere for each individual tree.
  const packed=new Float32Array(obstacles.length/3*stride);
  const runs=new Uint32Array(cells.size),boxes=new Float64Array(6*cells.size);
  const bounds=new THREE.Box3(),point=new THREE.Vector3();
  let k=0,b=0;
  for(const cell of cells.values()){
    bounds.makeEmpty();
    for(const {data} of cell.trees){
      const [x,y,z,h]=data;
      bounds.expandByPoint(point.set(x-.42*h,y-.17*h,z-.42*h));
      bounds.expandByPoint(point.set(x+.42*h,y+1.01*h,z+.42*h));
      packed.set(data,k);
      k+=stride;
    }
    bounds.min.toArray(boxes,6*b);
    bounds.max.toArray(boxes,6*b+3);
    runs[b++]=k;
  }
  return {packed,runs,boxes,shade,aerial:aerial?.data,obstacles:new Float64Array(obstacles)};
}

export function createForest(height,sun,seed=0,origin,baked,library) {
  const habitat=siteHabitat(seed,origin);
  const {packed,runs,boxes,shade,aerial,obstacles:discs}=baked??bakeForest(height,sun,origin);
  const obstacles=new Array(discs.length/3);
  for(let i=0;i<obstacles.length;i++)
    obstacles[i]={x:discs[i*3],z:discs[i*3+1],radius:discs[i*3+2]};
  const bounds=new THREE.Box3(),bound=new THREE.Sphere();
  const shadow=map(shade,1024),atlas=library?.atlas??needles();
  const material=new THREE.ShaderMaterial({uniforms:{atlas:{value:atlas},light:{value:sun}},
    side:THREE.DoubleSide,alphaToCoverage:true,vertexShader,fragmentShader});
  const silhouettes=library?.silhouettes??crownAtlas();
  if(library)Object.assign(library,{atlas,silhouettes});
  const stand=new THREE.ShaderMaterial({defines:{STAND:1},
    uniforms:{atlas:{value:silhouettes},light:{value:sun}},
    side:THREE.DoubleSide,alphaToCoverage:true,vertexShader,fragmentShader});
  const capacity=obstacles.length+treelineBudget;
  const mesh=new THREE.Group(),far=batch(false,capacity,stand),near=batch(true,capacity,material);
  mesh.add(far.mesh,near.mesh);
  const frustum=new THREE.Frustum(),clip=new THREE.Matrix4();
  let roof=-Infinity;
  for(let i=4;i<boxes.length;i+=6)roof=Math.max(roof,boxes[i]);
  let localTrees;
  return {mesh,shadow,aerial,atlas,silhouettes,obstacles,habitat,origin,height,attachTreeline(query){localTrees=query;},
    update(clearance,camera,cull=true,observer=null) {
    const limit=cull?drawLimit:horizon;
    const resident=camera?camera.position.y-roof<limit:clearance<horizon;
    // The highest root in treeline.planetStand is below 777 m. No
    // promoted tree, frustum update or cell lookup is needed in orbit.
    const promote=camera&&localTrees&&camera.position.y<777+nearby;
    if(!resident&&!promote){
      if(far.mesh.visible)far.finish();
      if(near.mesh.visible)near.finish();
      mesh.visible=false;
      return;
    }
    if(camera&&cull){
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    // Keep roots in the transferred buffer. A single scratch sphere
    // replaces one Vector3, Sphere and subarray per loaded tree.
    function show(data,i,alpha) {
      const h=data[i+3];
      const center=bound.center.set(data[i],data[i+1],data[i+2]);
      // Fading stays on the GPU so moving the eye does not rewrite
      // the whole visible stand. Only cull a completely invisible root.
      if(camera){
        const range=camera.position.distanceToSquared(center);
        if(range>=limit*limit)return;
        if(cull&&range>=edgeEnd*edgeEnd&&center.x*center.x+center.z*center.z>=reach*reach)return;
      }
      center.y+=.41*h;
      bound.radius=.74*h;
      if(camera&&cull&&!frustum.intersectsSphere(bound))return;
      const d2=camera?camera.position.distanceToSquared(center):Infinity;
      const inner=(9+1.13*h)**2,outer=(19+1.9*h)**2;
      const scale=observer && d2>inner*.45*.45 && d2<outer*2.4*2.4
        ? observer.detail(center.x,center.y,center.z,bound.radius) : 1;
      const t=1-THREE.MathUtils.smoothstep(d2/(scale*scale),inner,outer);
      // A resident tree has a unique offset. Promoted distant trees
      // have separate persistent records and therefore a stable id too.
      const id=data===packed?i:data;
      if(t<1)far.add(id,data,i,alpha*Math.min(1,(1-t)*1.47));
      if(t>0)near.add(id,data,i,alpha*Math.min(1,t*1.47));
    }
    if(resident)for(let b=0;b<runs.length;b++) {
      if(camera&&cull){
        bounds.min.fromArray(boxes,b*6);
        bounds.max.fromArray(boxes,b*6+3);
        if(!frustum.intersectsBox(bounds)||bounds.distanceToPoint(camera.position)>=drawLimit)continue;
      }
      for(let i=b?runs[b-1]:0;i<runs[b];i+=stride)show(packed,i,1);
    }
    if(promote)localTrees(camera.position,show);
    far.finish();
    near.finish();
    mesh.visible=far.mesh.visible||near.mesh.visible;
  },dispose(){
    far.mesh.geometry.dispose();
    near.mesh.geometry.dispose();
    material.dispose();
    stand.dispose();
    if(!library){silhouettes.dispose();atlas.dispose();}
    shadow.dispose();
  }};
}
