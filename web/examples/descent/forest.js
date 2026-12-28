import {growingSun,plantLight,crownShadow} from './plant-light.js';
import {treeAirGLSL,treeAirUniforms} from './landscape-light.js';
import {daylightGLSL} from '../../src/daylight.js';
import {barkGLSL,exposureGLSL} from './bough.js';
import {forestShoots,scoreGLSL} from './shoots.js';
import {foliageAtlas,foliageGLSL,crownCoverage} from './foliage.js';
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

// The fourth channel is independent of the three leaf masks. Bake
// relief once, including the dark joint and the raised lip on its lit
// side. Wrap both the distortion and the cells across the bark seam.
function bark(pixels,size){
  const rand=sequence(53141),grain=new Float32Array(256*256);
  for(let i=0;i<grain.length;i++)grain[i]=rand()-.5;
  function field(s,t,period,rows=period){
    const x=s*period,y=t*rows;
    const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
    const a=256*j,b=256*((j+1)%rows),l=i,r=(i+1)%period;
    return (grain[a+l]*(1-u)+grain[a+r]*u)*(1-v)+(grain[b+l]*(1-u)+grain[b+r]*u)*v;
  }
  // Distort a grid of elongated scales, then use the gap between
  // the two nearest centres to cut a short crack along their joint.
  const cols=42,rows=23,relief=new Float32Array(size*size);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=x/size,v=y/size;
    const curl=field(u,v,8),flake=field(u,v,32),chip=field(u,v,128);
    const grainLine=field(u,v,128,64);
    const a=cols*u+1.34*curl+.51*flake+.23*chip;
    const b=rows*v+1.01*field(u,v,16)+.40*field(u,v,64)+.19*chip;
    const col=Math.floor(a),row=Math.floor(b);
    let first=4,next=4,tone=0;
    for(let i=col-1;i<=col+1;i++)for(let j=row-1;j<=row+1;j++){
      const k=(i+cols)%cols+cols*((j+rows)%rows);
      const dx=a-i-.5-.81*grain[k],dy=b-j-.5-.87*grain[k+1000];
      const d=dx*dx+dy*dy;
      if(d<first){next=first;first=d;tone=grain[k+2000];}
      else if(d<next)next=d;
    }
    const plate=THREE.MathUtils.smoothstep(next-first,.008,.18+.12*flake);
    relief[x+size*y]=.29+plate*(.25+.28*tone)+.24*curl+.14*flake+.17*chip
      +.31*grainLine+.26*(rand()-.5);
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const k=x+size*y;
    const lip=relief[(x+size-1)%size+size*y]-relief[(x+1)%size+size*((y+1)%size)];
    pixels[4*k+3]=255*THREE.MathUtils.clamp(relief[k]+.49*lip,.025,.97);
  }
}

// Keep coverage in separate channels so the mip chain never mixes a
// spray with its neighbour. R/G/B hold pine, broadleaf, fir. A is bark.
function needles() {
  const size=512,pixels=new Uint8Array(size*size*4);
  crownCoverage(pixels,size);
  bark(pixels,size);
  const atlas=map(pixels,size,THREE.RGBAFormat);
  atlas.wrapS=atlas.wrapT=THREE.RepeatWrapping;
  atlas.anisotropy=2;
  return atlas;
}

// Six growth habits per family, each from two directions. An array
// keeps each silhouette independent all the way down to the last mip.
// The far pass still needs just two planes and one filtered tap.
// The leading shoot reaches the full height of the stem. Keep the
// receiver's projected shadow the same length. The height of the first
// fork varies independently of both stem length and family.
const profiles=[
  [134,512,.08,.66,  .02], [167,512,.27,.54, .23],
  [205,512,.31,.39,-.06], [104,512,.23,.69,-.12],
  [231,512,.43,.45, .08], [153,512,.27,.32,-.23],
  [192,512,.50,.42, .04], [211,512,.43,.39,-.11],
  [239,512,.55,.44, .10], [159,512,.44,.47, .12],
  [241,512,.54,.42,-.07], [197,512,.56,.45,-.03],
  [239,512,.15,.57, .04], [290,512,.33,.36,-.09],
  [269,512,.43,.44, .08], [217,512,.19,.52,-.13],
  [289,512,.18,.38, .11], [252,512,.42,.42,-.10],
];
const habits=profiles.length/3;
const firstFork=[.152,.245,.37];
// For y in the template, both the atlas and the vertex shader use
// y' = 1 - (1 - y) * scale. The vertical UV range is [-.16, 1].
const crownScales=profiles.map(([base,top],form)=>
  (top-base)/(1-firstFork[Math.floor(form/habits)]));
function envelope(t,belly,taper,family){
  if(family===1){
    const d=(t-belly)/(t<belly?belly:1-belly);
    return Math.max(0,1-d*d)**taper;
  }
  return t<belly?.43+.57*t/belly:((1-t)/(1-belly))**taper;
}

export function crownAtlas(sprays=needles()) {
  const width=256,height=512,area=width*height;
  const pixels=new Uint8Array(area*profiles.length*2);
  // Project the screened sprays at the scale of the transfer, where
  // a complete branch already occupies just a few dozen pixels. Use
  // the same channels as the close shader. Broad leaves need a tighter
  // rim because the crown shader applies another coverage curve.
  const source=sprays.image.data,side=64,step=sprays.image.width/side;
  const smooth=THREE.MathUtils.smoothstep;
  function mask(family){
    const channel=2-family,values=new Uint8Array(side*side);
    const density=new Float32Array(side*side);
    for(let j=0;j<side;j++)for(let i=0;i<side;i++){
      let sum=0;
      for(let y=j*step;y<(j+1)*step;y++)for(let x=i*step;x<(i+1)*step;x++)
        sum+=source[4*(y*sprays.image.width+x)+channel];
      density[j*side+i]=sum/(255*step*step);
    }
    // A broadleaf blade can fall between adjacent crown samples.
    // Prefilter at the projection footprint, before the coverage curve.
    for(let j=1;j<side-1;j++)for(let i=1;i<side-1;i++){
      const u=(i+.5)/side,v=(j+.5)/side,k=j*side+i;
      const n=family===1?.4*density[k]+.15*(density[k-1]+density[k+1]
        +density[k-side]+density[k+side]):density[k];
      const cover=family===1
        ? smooth(n,.035,.275)*(1-smooth(((u-.5)*2.1)**2+((v-.5)*2.1)**2,.7,1.01))
        : smooth(n,.066,.52)*(1-smooth(Math.abs(u-.5)/(.54-.34*v),.72,1.08))*(1-smooth(v,.83,1));
      values[j*side+i]=255*cover;
    }
    return values;
  }
  // Rasterise the actual two triangles. Their enclosing ellipse loses
  // the angles of the tips and fills the slots between adjacent limbs.
  function triangle(offset,mask,light,x,y,x1,y1,x2,y2,upper,mirror){
    const ax=x1-x,ay=y1-y,bx=x2-x,by=y2-y,det=ax*by-ay*bx;
    if(Math.abs(det)<.01)return;
    const left=Math.max(1,Math.floor(Math.min(x,x1,x2))),right=Math.min(width-2,Math.floor(Math.max(x,x1,x2)));
    const lo=Math.max(1,Math.floor(Math.min(y,y1,y2))),hi=Math.min(height-2,Math.floor(Math.max(y,y1,y2)));
    const da=by/det,db=-ay/det;
    for(let j=lo;j<=hi;j++){
      const py=j+.5-y,px=left+.5-x;
      let a=(px*by-py*bx)/det,b=(py*ax-px*ay)/det;
      let k=offset+j*width+left;
      for(let i=left;i<=right;i++,k++,a+=da,b+=db){
        if(a<0||b<0||a+b>1)continue;
        // (0,0) → (1,0) → (1,1) and (0,0) → (1,1) → (0,1).
        const s=upper?a:a+b,t=upper?a+b:b;
        const cover=mask[Math.min(side-1,(mirror?1-s:s)*side|0)+side*Math.min(side-1,t*side|0)];
        pixels[k]=Math.max(pixels[k],Math.min(255,cover*light*(.74+.53*t)));
      }
    }
  }
  function stroke(offset,x,y,u,v,brightness) {
    const n=Math.ceil(Math.max(Math.abs(u),Math.abs(v)));
    for(let i=0;i<n;i++) {
      const a=Math.floor(x+i*u/n),b=Math.floor(y+i*v/n);
      if(a<=0||b<=0||a>=width-1||b>=height-1)continue;
      const k=offset+a+b*width;
      pixels[k]=Math.max(pixels[k],brightness);
    }
  }
  const across=width/.56;
  for(let family=0;family<3;family++){
    const coverage=mask(family),start=family*habits;
    for(let form=start;form<start+habits;form++)for(let view=0;view<2;view++){
      // The unpromoted treeline also reads this atlas, without the
      // analytic trunk used by the local stand.
      const offset=(form*2+view)*area;
      for(let x=127;x<=129;x++)stroke(offset,x,3,0,profiles[form][0],102);
      stroke(offset,128,3,0,height-(family===1?38:9),86);
    }
    buildTemplate(true,family,(x,y,z,dx,rise,dz,span,kind,light,sx,sy,sz,tx,ty,tz)=>{
      for(let view=0;view<2;view++){
        const a=128+(view?z:x)*across,h=(view?dz:dx)*across,r=(view?sz:sx)*across;
        for(let form=start;form<start+habits;form++){
          const offset=(form*2+view)*area,scale=crownScales[form];
          const b=height-(1-y)*scale,k=rise*scale;
          if(kind===4||family!==1)stroke(offset,a,b,h,k,kind===4?97:65);
          if(kind===4)continue;
          const q=sy*scale;
          // Projected half-width perpendicular to the stalk. End-on
          // leaf fans contribute very little to the filtered silhouette.
          const breadth=Math.abs(h*q-r*k)/Math.max(.0001,Math.hypot(h,k));
          // A short crown packs more of the folded blade into each
          // filtered texel. Keep the occupied rim without filling gaps.
          const mass=.70+.12*smooth(profiles[form][0],195,240);
          const gain=light*(family===1?mass*smooth(breadth,0,.60*span*across):family===2?.59:.58);
          const tip=(view?tz:tx)*across,up=ty*scale;
          const l=a+h-tip,m=b+k-up,c=a+h+tip,d=b+k+up;
          triangle(offset,coverage,gain,a-r,b-q,a+r,b+q,c,d,false,light<.95);
          triangle(offset,coverage,gain,a-r,b-q,c,d,l,m,true,light<.95);
        }
      }
    });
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
function buildTemplate(near,family=0,project) {
  const position=[],sample=[],indices=[],rand=sequence(8791),exposure=sequence(5721);
  function point(x,y,z,u,v,kind,light=1) {
    position.push(x,y,z);
    sample.push(u,v,kind,light);
  }
  function quad(a,b,c,d){indices.push(a,b,c,a,c,d);}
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
    // Sample the flutes independently of polygon parity. Follow each
    // buttress down and out into the ground, carrying the bark with it.
    const sides=18;
    for(const [y,r,flare] of [[-.085,.029,.020],[.003,.0225,.017],
      [.015,.020,.013],[.035,.018,.0065],[.10,.016,.001],[.4,.011,0],[.995,.001,0]]) {
      for(let i=0;i<=sides;i++) {
        const k=position.length/3;
        const angle=i%sides*2*Math.PI/sides;
        const a=angle+Math.min(.13,5*Math.max(0,y));
        const crest=t=>Math.exp(10*(Math.cos(a-t)-1));
        const ridge=crest(.30)+.57*crest(1.52)+.55*crest(2.67)+.94*crest(3.49)+.61*crest(4.62);
        const radius=r*(1+.049*Math.sin(3*a)+.027*Math.cos(7*a))+flare*ridge;
        point(Math.cos(angle)*radius,y,Math.sin(angle)*radius,i/sides,
          (y-flare*(.22+.58*ridge))*6,3,1+flare*(ridge-.48)*13);
        if(k>sides && i>0)quad(k-sides-2,k-sides-1,k,k-1);
      }
    }
    // Spend the buried ring on a fifth lateral instead. Each rib starts
    // inside the trunk, rolls over an uneven shoulder and sinks on both
    // sides. The knot in each run offsets the crest from its centreline.
    for(const [start,length,bend,width,lift] of [[.30,.085,-.33,.014,.82],[1.52,.083,.18,.014,.85],
      [2.67,.087,-.29,.013,.76],[3.49,.097,.23,.016,1],[4.62,.057,-.34,.010,.79]]){
      for(const [t,h,scale] of [[0,.038,1],[.21,.016,1.04],[.41,.008,.91],[.59,.005,.75],[.79,.003,.5],[1,-.041,0]]){
        if(t===.59&&length<.085)continue;
        const knot=Math.sin(8*t+start),a=start+bend*t*t+.106*knot;
        const c=Math.cos(a),s=Math.sin(a),d=.013+length*t;
        const u=start/(2*Math.PI),along=7*(h*lift-.84*length*t);
        if(t===1){
          // Close the taper underground with a single fan, saving the
          // extra cross section for the bends of the longer runs.
          // Allow for the bed departing from its tangent at the stem.
          const k=position.length/3;
          point(c*d,h,s*d,u,along,3,.41);
          for(let j=k-5;j<k-1;j++)indices.push(j,j+1,k);
          break;
        }
        for(let j=0;j<=4;j++){
          const v=j/4,f=j===0||j===4?2*v-1:(v-.5)*2.4+.12*knot;
          const b=f*scale*width,k=position.length/3;
          const y=j===0||j===4?-.019-.036*t:h*lift+.0019*knot-1.11*width*scale*f*f;
          point(c*d-s*b,y,s*d+c*b,u+.24*(v-.5),along,3,
            .31+1.02*Math.sin(v*Math.PI)*(1+.12*knot*f));
          if(t&&j)quad(k-6,k-5,k,k-1);
        }
      }
    }
    const growth=sequence(37152),curl=sequence(91453),wander=sequence(62853);
    function spray(x,y,z,angle,run,rise,width,roll,kind=2,tip=.14,origin=angle) {
      const k=position.length/3,dx=Math.cos(angle),dz=Math.sin(angle);
      // The fourth channel on wood stores its azimuth on the parent bark.
      const light=kind===2?.71+.47*exposure():origin/(2*Math.PI);
      // Roll both edges around the shoot itself, including its pitch.
      // Opposite turns bend the shared diagonal away from the straight
      // chord while keeping the centre of each end on its socket.
      // Leave wood in the same frame on both sides of the elbow.
      const pitch=kind===2?Math.atan2(rise,run):0;
      const twist=kind===2?(family===2?.33:.26)+.23*curl():0;
      const cross=width*Math.cos(roll+twist),up=width*Math.sin(roll+twist);
      const span=width*(kind===4?tip:.78);
      const outer=span*Math.cos(roll-twist),lift=span*Math.sin(roll-twist);
      const s=Math.sin(pitch),c=Math.cos(pitch);
      const sx=-cross*dz-up*s*dx,sy=up*c,sz=cross*dx-up*s*dz;
      const tx=-outer*dz-lift*s*dx,ty=lift*c,tz=outer*dx-lift*s*dz;
      if(project){
        project(x,y,z,dx*run,rise,dz*run,width,kind,light,sx,sy,sz,tx,ty,tz);
        return;
      }
      point(x-sx,y-sy,z-sz,0,0,kind,light);
      point(x+sx,y+sy,z+sz,1,0,kind,light);
      point(x+run*dx-tx,y+rise-ty,z+run*dz-tz,0,1,kind,light);
      point(x+run*dx+tx,y+rise+ty,z+run*dz+tz,1,1,kind,light);
      quad(k,k+1,k+3,k+2);
    }
    for(let i=0;i<16;i++) {
      const tier=(i+.45*rand())/16,arms=3+Math.floor(2.5*rand());
      for(let j=0;j<arms;j++) {
        // The wood and foliage share topology and random branch indices.
        // Change their attachment heights and lengths together so every
        // fork still meets its parent, whichever family owns the stem.
        const base=firstFork[family];
        const top=family===1?.949:.984;
        const y=base+(top-base)*tier+.051*(rand()-.5)*(1-tier);
        const angle=i*2.399963+(j+.31*rand())*Math.PI*2/arms;
        const length=(.138+.093*rand())*envelope(tier,family===1?.48:.12,
          family===1?.52:family===2?.54:.68,family);
        const live=i>1||rand()<.68,run=length*(live?1:.16+.12*rand());
        // Length and age load the lower whorls. Juvenile wood grows
        // more steeply, but older outstretched limbs can level off.
        // Keep the draw order identical for all three species and LODs.
        const flex=growth(),elbow=.34+.22*growth(),vigour=rand()-.5;
        const load=Math.min(1,run/.18)*(1-tier);
        const habit=family===1?.46+.24*tier:family===2?.13+.32*tier:.066+.32*tier;
        const pitch=live?habit+.27*vigour-.16*load:-.18+.31*vigour;
        const turn=.07+.108*tier+.27*(flex-.5)-.19*load;
        const roll=.58+rand()*.45;
        const wood=(family===1?.0062:.0036)*(1-tier)+.0005;
        const fork=live?elbow:1;
        const end=run*pitch,shoulder=fork*(end-(1-fork)*run*turn);
        // Drift around the radial axis rather than growing every arm
        // in a vertical plane. The tip stays at its original azimuth.
        const sweep=(wander()-.5)*.39;
        const bend=fork*(1-fork)*sweep;
        const first=angle+Math.atan((1-fork)*sweep),last=angle-Math.atan(fork*sweep);
        const span=run*Math.hypot(1-fork,bend);
        spray(0,y,0,first,run*Math.hypot(fork,bend),shoulder,wood,.95,4,live?.56:.13);
        if(!live)continue;
        const dx=run*Math.cos(angle),dz=run*Math.sin(angle);
        const sx=fork*dx-bend*dz,sz=fork*dz+bend*dx;
        spray(sx,y+shoulder,sz,last,span*.84,(end-shoulder)*.84,.56*wood,.95,4,.14,first);
        const sprayWidth=family===2?.22:.36;
        spray(sx,y+shoulder,sz,last,span,end-shoulder,sprayWidth*length,j%2?roll:-roll);
        for(let k=0;k<5;k++) {
          const u=family===2?.46+.105*k+.05*rand():family===1?.33+.12*k+.07*rand():.13+.154*k+.07*rand(),sign=k%2?1:-1;
          const len=length*(.44+.28*rand())*(1-.48*u);
          const side=angle+sign*(.62+.62*rand())*(family===1?1.26:1-.53*u);
          const lift=len*((family===1?.21:.045)+.26*tier+.15*u-.19*load+.52*(rand()-.5));
          const weight=u<fork?u/fork:(1-u)/(1-fork);
          const socket=u*end+weight*(shoulder-fork*end);
          spray(u*dx-weight*bend*dz,y+socket,u*dz+weight*bend*dx,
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

const vertexShader=treeAirGLSL+`
  ${barkGLSL}
  ${exposureGLSL}
  attribute vec4 root, shape, trait, crown;
  uniform vec2 growthSun;
  uniform vec4 plantDay;
  attribute vec4 pattern;
  uniform vec3 light;
  #ifdef STAND
    ${forestWeightGLSL}
    varying vec4 habit;
  #else
    attribute vec3 broadleaf,pine;
    attribute vec4 centre0,centre1,centre2;
    ${scoreGLSL}
    attribute vec2 bedSlope;
    varying vec3 shootRay;
    varying float sunAccess;
    const float crownScale[${profiles.length}]=float[${profiles.length}](${crownScales.map(v=>(v*1.16/512).toFixed(7)).join(',')});
  #endif
  varying vec3 uvKind;
  varying vec4 colour;
  varying vec3 transmittance,scatter;
  void main(){
    uvKind=pattern.xyz;
    // Both meshes use the same height on the stem for the first fork.
    // Rotation changes with the tangent chart. The habit must not.
    bool distant=pattern.z<1.5;
    float family=floor(.5+.5*trait.w);
    float tint=trait.w-2.*family;
    float form=${habits}.*family+floor(fract(root.w*17.23+tint*7.61)*${habits}.);
    vec3 branch=position;
    // Both projections use the same bend at the .40 stem ring and
    // the same widening or narrowing of the upper canopy.
    vec2 bow=shape.xy*((family==1.?.060:.031)*(fract(root.w*3.13+tint)-.5));
    float girth=.78+.38*fract(root.w*5.31+tint*3.1);
    float taper=(fract(root.w*7.72-tint)-.5)*.88;
    float opacity=shape.w;
    #ifdef STAND
      // Separate the solid stem from the needles during the handover.
      // Both trunks meet at full coverage halfway through the ramp.
      // The overlapping sprays need less opacity there.
      habit.w=.18+.82*smoothstep(.545,.83,shape.w);
      if(family==2.)opacity=max(opacity,smoothstep(.32,.60,opacity));
      opacity*=forestWeight(root.xyz);
      if(opacity<.0599){gl_Position=vec4(0.,0.,2.,1.);return;}
      uvKind.z+=2.*form;
    #else
      branch=family==1.?broadleaf:family==2.?pine:position;
      if(pattern.z==2.){
        uvKind.z=2.-family;
        if(pattern.w<.95)uvKind.x=1.-uvKind.x;
      }
      if(pattern.z!=3.)branch.y=1.-(1.-branch.y)*crownScale[int(form)];
      else if(family==1.&&branch.y>.99)branch.y=.935;
    #endif
    float y=branch.y;
    vec2 side=mat2(shape.x,shape.y,-shape.y,shape.x)*branch.xz;
    // Break the common whorl pattern by twisting mature crowns. The
    // centreline stays fixed, so the twigs remain joined to the stem.
    if(!distant && pattern.z!=3.) {
      float spin=(.15*tint+.19*(crown.w-.5))*(1.-y);
      side=side*(1.-.5*spin*spin)+vec2(-side.y,side.x)*spin;
    }
    float trunk=step(2.5,pattern.z);
    float width=pattern.z==3. ? mix(1.,girth,smoothstep(.01,.10,y)) : trait.x;
    vec2 offset=side*width+trait.yz*y;
    vec2 response=growthSun*skyResponse(crown.xyz);
    float lift=0.;
    #ifdef STAND
      // Both projections meet at the trunk. Separate them only in a
      // dive, where a vertical plane would lose its footprint.
      vec3 eye=cameraPosition-root.xyz;
      float above=smoothstep(.63,.98,eye.y*inversesqrt(max(.01,dot(eye,eye))));
      // The ground projection of the sight line vanishes at nadir.
      // Blend towards the camera's azimuth without mixing antipodes.
      vec2 facing=vec2(-viewMatrix[2][0],viewMatrix[0][0]);
      vec2 toward=eye.xz*inversesqrt(max(.0001,dot(eye.xz,eye.xz)));
      vec2 dir=normalize(mix(facing,toward,max(0.,dot(facing,toward))*(1.-above)));
      vec2 across=vec2(-dir.y,dir.x);
      vec2 axis=pattern.z<.5?shape.xy:vec2(-shape.y,shape.x);
      float facingAxis=dot(across,axis);
      habit.xyz=vec3(girth,dot(bow,across)*sign(facingAxis),taper*.56*width)/(.56*width);
      if(facingAxis<0.)uvKind.x=1.-uvKind.x;
      // Fade the foreshortened view out before its unrelated tips
      // can fill the main view's openings.
      float view=smoothstep(.44,.8,abs(facingAxis));
      // Pine already compensates for overlapping views in the fragment.
      opacity*=family==2.?view:view*(.16+.84*view);
      if(opacity<.0599){gl_Position=vec4(0.,0.,2.,1.);return;}
      float depth=(pattern.z-.5)*.136*above;
      // dir points towards the eye. Tilt the crown away from it as
      // the camera climbs. Tilting towards it cancels the projected
      // height (cos(elevation) - slope * sin(elevation)) in a dive.
      vec2 spread=across*(position.x+position.z)+dir*(depth-(y-.52)*above*(.34+.06*tint));
      side=spread*(.28*inversesqrt(max(.0001,dot(spread,spread))));
      offset=side*width+trait.yz*y;
      // Project the same rise onto the horizontal axis of the stand.
      // Keep the pivot on the stem even in a vertical view.
      lift=dot(across,response)*(position.x+position.z)*width;
    #else
      if(pattern.z!=3.){
        vec2 radial=side*width*(1.+taper*(y-.64));
        offset=radial+trait.yz*y;
        lift=dot(radial,response);
      }
      offset+=bow*max(0.,min(2.5*y,(1.-y)/.6));
    #endif
    vec3 p=root.xyz+vec3(offset.x,y*(1.-.5*crown.w)+lift,offset.y)*root.w;
    #ifndef STAND
      if((pattern.z==2.||pattern.z==4.)&&detailLimit>0.){
        // Evaluate the centre once per vertex in the same frame as the
        // physical shoot. All four corners must receive the same fade.
        vec4 mid=family==1.?centre1:family==2.?centre2:centre0;
        float Y=1.-(1.-mid.y)*crownScale[int(form)];
        vec2 X=mat2(shape.x,shape.y,-shape.y,shape.x)*mid.xz;
        float s=(.15*tint+.19*(crown.w-.5))*(1.-Y);
        X=(X*(1.-.5*s*s)+vec2(-X.y,X.x)*s)*width*(1.+taper*(Y-.64));
        float rise=dot(X,response);
        X+=trait.yz*Y+bow*max(0.,min(2.5*Y,(1.-Y)/.6));
        vec3 delta=root.xyz-cameraPosition+root.w*vec3(X.x,Y*(1.-.5*crown.w)+rise,X.y);
        if(mid.w>0.)opacity*=shootOpacity(delta,root.w*mid.w);
        if(opacity<.0599){gl_Position=vec4(0.,0.,2.,1.);return;}
      }
      if(pattern.z==4.){
        uvKind.xy=vec2(tint+pattern.w+.070*(pattern.x-.5),.37*root.w+6.*(y+length(side)*width));
      }
      // Bend only the collar onto the terrain tangent. Preserve the
      // vertical stem, the limb sockets and the silhouette above it.
      if(pattern.z==3.){
        float contact=1.-smoothstep(.012,.10,y);
        float twist=contact*(tint+.44*crown.w)*max(0.,dot(side,side)-.0004)*35.;
        offset+=vec2(-side.y,side.x)*twist;
        p.xz=root.xz+offset*root.w;
        p.y+=root.w*dot(offset,bedSlope)*contact;
        // Encode damp contact on the stem between kinds 3 and 4. Use
        // the crevices already sampled for bark, with more moss in shade.
        uvKind.xy+=vec2(tint,.37*root.w);
        uvKind.z+=.94*(1.-smoothstep(-.012,.086,y))*(1.-.29*crown.x);
      }
    #endif
    float reach=length(side);
    float diffuse=plantDay.w*dot(side,light.xz)/max(reach,.012);
    float open=mix(mix(crown.x,crown.y,smoothstep(.09,.49,y)),crown.z,smoothstep(.49,.91,y));
    float lit=clamp(.2+.42*y+.61*diffuse,0.,1.);
    vec3 ray=p-cameraPosition;
    float dist=length(ray);
    landscapeTransport(ray/max(.001,dist),dist,transmittance,scatter);
    #ifndef STAND
      shootRay=ray;
      sunAccess=.20+.80*open;
    #endif
    float tips=step(1.5,pattern.z)*pattern.y*(1.-trunk);
    vec3 shade=family==1.?vec3(.063,.094,.055):family==2.?vec3(.061,.098,.069):vec3(.041,.074,.063);
    vec3 leaves=family==1.?vec3(.242,.305,.149):family==2.?vec3(.224,.286,.152):vec3(.188,.246,.152);
    vec3 green=mix(shade,leaves,lit*(.21+.79*open));
    green+=tips*vec3(.057,.066,.023)*(.32+.68*open);
    green+=tint*vec3(.052,.031,-.018);
    // Outer shoots receive more light than the inner whorls. Varying
    // exposure per spray breaks up the crossed impostor planes.
    float exposed=mix(.52,1.,smoothstep(.012,.14,reach)+.17*y);
    #ifdef STAND
      // Only the distant projection integrates transmission over the crown.
      float back=max(0.,dot(ray,light)/max(.001,dist));
      green+=vec3(.18,.169,.065)*(.21*open*back*back*plantDay.w);
    #endif
    green*=pattern.w*(distant?exposed:mix(.51,1.08,exposed));
    vec3 wood=woodLight(diffuse,open);
    if(pattern.z==3.)wood*=pattern.w*mix(.46,1.,smoothstep(-.011,.023,y));
    colour=vec4(mix(green,wood,trunk)*shape.z,opacity);
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  }`;

const fragmentShader=daylightGLSL+`
  uniform vec4 plantDay;
  #ifdef STAND
    uniform highp sampler2DArray atlas;
    varying vec4 habit;
  #else
    uniform sampler2D atlas;
    uniform vec3 light;
    varying float sunAccess;
    ${foliageGLSL}
  #endif
  varying vec3 uvKind;
  varying vec4 colour;
  varying vec3 transmittance,scatter;
  void main(){
    #ifndef STAND
    vec2 st=uvKind.xy;
    vec2 dx=dFdx(st),dy=dFdy(st);
    bool bark=uvKind.z>2.5;
    float cover=1.;
    vec3 rgb;
    if(bark){
      float n=textureGrad(atlas,st,dx,dy).a;
      rgb=colour.rgb*barkRelief(n);
      if(uvKind.z<4.){
        // Read the broad variation of the same relief at a fixed scale
        // so lichen patches do not grow as the camera moves away.
        float patchiness=textureLod(atlas,uvKind.xy+vec2(.31,.18),4.).a;
        float moss=smoothstep(.51,.89,uvKind.z-3.+4.35*(patchiness-.475)+.29*(.46-n));
        vec3 scale=mix(vec3(1.05,1.06,1.05),vec3(.89,1.23,.46),moss);
        rgb*=scale;
      }
    }else{
      float family=2.-uvKind.z;
      vec4 leaf=textureGrad(foliar,vec3(st,family),dx,dy);
      float broad=family==1.?1.:0.;
      float farMask=smoothstep(.0003,.007,max(dot(dx,dx),dot(dy,dy)));
      float cutoff=family==2.?.47:broad>.5?.7:.78;
      cover=smoothstep(mix(.033,.098,farMask),mix(.85,cutoff,farMask),leaf.a);
      rgb=leafLight(leaf,st,colour.rgb,light,sunAccess,broad,cover*colour.w);
    }
    #else
      float y=uvKind.y*1.16-.16;
      float x=uvKind.x-.5-habit.y*max(0.,min(2.5*y,(1.-y)/.6));
      float u=.5+x/(1.+habit.z*(y-.64));
      float n=texture(atlas,vec3(u,uvKind.yz)).r;
      float lateral=abs(x);
      float halfWidth=habit.x*(.001+.0167*(1.-y)+.009*(1.-smoothstep(-.012,.046,y)));
      float footprint=max(.0001,fwidth(uvKind.x)*.55);
      float stem=clamp((halfWidth+footprint-lateral)/max(.0001,2.*footprint),
                       0.,min(1.,halfWidth/footprint));
      if(uvKind.z>11.5&&uvKind.z<23.5)stem*=1.-smoothstep(.81,.94,y);

      // Retain the shape of the crown through the mip chain without
      // turning low coverage edge pixels into opaque dark borders.
      float small=smoothstep(.003,.024,fwidth(uvKind.y));
      float cover;
      if(uvKind.z>23.5){
        // Pine bundles occupy a smaller fraction of a filtered texel.
        // Recover them on the existing footprint. At oblique angles
        // the two projections overlap, so soften the secondary view.
        cover=smoothstep(.085,.26,n)*mix(.13,1.,colour.w*colour.w)*habit.w;
      }else if(uvKind.z<11.5){
        cover=smoothstep(.106,mix(.48,.37,small),n);
      }else{
        cover=smoothstep(.12,mix(.59,.37,small),n);
      }
      cover=max(cover,stem);
      float wood=stem*(1.-smoothstep(.32,.55,n));
      // A filtered silhouette loses signal to empty texels at the rim.
      // Use that loss for coverage only. Treating it as a darkening
      // of the surviving leaves as well would outline every branch.
      float lit=smoothstep(.34,.86,n);
      float opaque=smoothstep(.27,.44,n);
      float exposure=mix(1.08,.87+.57*lit,opaque)*(.81+.31*uvKind.y);
      vec3 rgb=mix(colour.rgb*exposure,vec3(.203,.17,.14)*(.82+.55*n),wood);
    #endif
    float alpha=colour.w*cover;
    if(alpha<.06)discard;
    // At 4x MSAA, a whole tier of fully covered shoots can lose the
    // same sample at once. Stagger those thresholds during the fade.
    // Keep the phase fixed in time and distinct for overlapping views.
    vec3 hash=fract(floor(gl_FragCoord.xyx)*vec3(.1031,.1030,.0973));
    hash+=dot(hash,hash.yzx+33.33);
    float spread=2.*min(.29,min(alpha,1.-alpha));
    #ifndef STAND
      // Exclude bark and retain the original edge amplitude up close.
      spread=bark?0.:max(alpha*(1.-cover),min(spread,4.*(1.-colour.w)));
    #endif
    alpha+=spread*(fract((hash.x+hash.y)*hash.z+uvKind.z*.263)-.5);
    // Leaf and bark pigments are authored in display RGB. Decode the
    // surface only. Foreground light is independent of canopy coverage.
    vec3 surface=sRGBTransferEOTF(vec4(plantDay.rgb*rgb,1.)).rgb;
    gl_FragColor=vec4(dayDisplay(surface*transmittance+scatter),alpha);
  }`;

// The stand and branch batches still cost two draws. Only nearby shoots
// submit additional geometry, grouped by growth habit.
const stride=16;
// Alpha-to-coverage can choose the same samples in both draws. Keep
// their shared opaque core solid at the midpoint without changing the
// endpoints or activating any extra trees at the edge of either ramp.
function lodCoverage(t){
  // Keep the original entry slope through the .0599 batch threshold.
  // Spread the remaining coverage uniformly up to the shared midpoint.
  return Math.min(1,1.47*t+.59*Math.max(0,t-.05));
}

// Space for nearby crowns streamed from the distant treeline. The two
// existing instanced batches also draw these trunks and branches.
export const treelineBudget=1536;
function batch(near,capacity,material,bed) {
  const geometry=prototype(near);
  const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(stride*capacity),stride,1);
  buffer.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('root',new THREE.InterleavedBufferAttribute(buffer,4,0));
  geometry.setAttribute('shape',new THREE.InterleavedBufferAttribute(buffer,4,4));
  geometry.setAttribute('trait',new THREE.InterleavedBufferAttribute(buffer,4,8));
  geometry.setAttribute('crown',new THREE.InterleavedBufferAttribute(buffer,4,12));
  const slope=near?new THREE.InstancedBufferAttribute(new Float32Array(2*capacity),2):null;
  const contacts=near?instanceWrites(slope):null;
  if(near)geometry.setAttribute('bedSlope',slope.setUsage(THREE.DynamicDrawUsage));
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
      if(near){
        const base=2*offset/stride;
        const gradients=typeof id==='number'?bed:source.bed;
        slope.setXY(count,gradients?.[base]??0,gradients?.[base+1]??0);
        contacts.mark(2*count,2*count+2);
      }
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
    contacts?.publish();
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

function castCrown(shade,tree,sun,{inverse,strength}){
  const [x,,z,h,cos,sin,,,width,dx,dz,code]=tree,top=h*(1-.5*tree[15]);
  const family=Math.round(.5*code),tint=code-2*family;
  const hash=h*17.23+tint*7.61;
  const [base,tip,belly,taper,drift]=profiles[family*habits+Math.floor((hash-Math.floor(hash))*habits)];
  const u=h*dx-top*sun.x*inverse,v=h*dz-top*sun.z*inverse;
  const breadth=.214*h*width,tiers=Math.max(4,Math.ceil(.61*top));
  // The metre-scale map carries only the broad occlusion. Contact
  // under the collar is resolved in the grove's fine shadow map.
  penumbra(shade,512+x,512+z,.57+.046*h,87);
  if(!strength)return;
  // Only the narrow stem projects across the opening below the skirt.
  for(let s=.35/top;s<base*1.16/512-.16;s+=.35/top)
    penumbra(shade,512+x+s*u,512+z+s*v,.65+.016*h,45*strength);
  let a=cos,b=sin;
  for(let j=0;j<tiers;j++){
    const t=(j+.37)/tiers,s=(base+(tip-base)*t)*1.16/512-.16;
    const size=breadth*envelope(t,belly,taper,family);
    const cx=512+x+s*u+cos*drift*size,cz=512+z+s*v+sin*drift*size;
    // Alternate long and short arms around a golden-angle spiral.
    // The projected sun direction stays fixed for every limb.
    penumbra(shade,cx,cz,.73+.76*size,((family===2?83:125)-48*t)*strength);
    if(family===1)penumbra(shade,cx-.72*size*a,cz-.72*size*b,.56+.52*size,(93-29*t)*strength);
    penumbra(shade,cx+.84*size*a,cz+.84*size*b,.56+.52*size,(89-35*t)*strength);
    const previous=a;
    a=-.73737*a-.67549*b;
    b=.67549*previous-.73737*b;
  }
}

// Terrain normals and the root centre come from the same footing query.
// Coarse elevation callbacks have no triangle normal (their third argument
// can be a boolean), so leave the collar level in that case.
export function rootGradient(normal) {
  const dx=-normal[0]/normal[1],dz=-normal[2]/normal[1],rise=Math.hypot(dx,dz);
  if(!Number.isFinite(rise))return [0,0];
  const scale=1/Math.max(1,rise);
  return [dx*scale,dz*scale];
}

export function bakeForest(height,sun,origin) {
  const normal=new Float32Array(3);
  const mapSite=createPlacement(origin);
  const projection=crownShadow(sun);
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
    y=height.length>=3&&height!==origin?.height?height(x,z,normal):height(x,z);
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
    cell.trees.push({data,slope:rootGradient(normal)});
    obstacles.push(x,z,.019*h);
    castCrown(shade,data,sun,projection);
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
    // The historic stand leaves a widening fan aligned with the path.
    // Let woodland reclaim dry ground in irregular cohorts beyond the
    // trail end. Keep the existing roots and their random streams intact.
    const regen=sequence(3972751);
    for(let i=0;i<3200;i++){
      const v=34+324*regen(),u=(2*regen()-1)*(17+.16*v);
      const verge=9+11*noise(.028*v-5,13)+7*noise(.051*v,8);
      const margin=THREE.MathUtils.smoothstep(v,44,114);
      if(Math.abs(u)<verge*(1-margin))continue;
      const y=origin?elevation(u,v):height(u,v);
      if(!(y>4&&y<185))continue;
      const point=mapSite.project(u,v);
      const terrain=grade(point,y,3);
      const fold=noise(.026*u+.014*v,.029*v-.022*u);
      const pocket=noise(.071*u+.27*fold,.057*v-.32*fold);
      const wet=THREE.MathUtils.clamp(.56+.36*fold+.21*pocket-.19*terrain.slope,0,1);
      const habitat=niche(point,{y,wet,trees:1,grass:1},terrain);
      const patch=THREE.MathUtils.smoothstep(wet,.36,.73);
      if(regen()>=margin*(.08+.91*patch)*(.29+.71*habitat.cover))continue;
      const size=.16+.72*patch+.12*regen();
      plant(point,y,wet,size,regen,regen,regen,true,habitat);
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
  bakeCrowns(cells,growingSun);
  // One backing store for all tree records. Avoid transferring a
  // separate typed array and bounding sphere for each individual tree.
  const packed=new Float32Array(obstacles.length/3*stride);
  const bed=new Float32Array(obstacles.length/3*2);
  const runs=new Uint32Array(cells.size),boxes=new Float64Array(6*cells.size);
  const bounds=new THREE.Box3(),point=new THREE.Vector3();
  let k=0,b=0;
  for(const cell of cells.values()){
    bounds.makeEmpty();
    for(const {data,slope} of cell.trees){
      const [x,y,z,h]=data;
      bounds.expandByPoint(point.set(x-.42*h,y-.17*h,z-.42*h));
      bounds.expandByPoint(point.set(x+.42*h,y+1.01*h,z+.42*h));
      packed.set(data,k);
      bed.set(slope,2*k/stride);
      k+=stride;
    }
    bounds.min.toArray(boxes,6*b);
    bounds.max.toArray(boxes,6*b+3);
    runs[b++]=k;
  }
  return {packed,bed,runs,boxes,shade,growth:growingSun,aerial:aerial?.data,obstacles:new Float64Array(obstacles)};
}

export function createForest(height,sun,seed=0,origin,baked,library,air) {
  const habitat=siteHabitat(seed,origin);
  const {packed,bed,runs,boxes,shade,aerial,growth=sun,obstacles:discs}=baked??bakeForest(height,sun,origin);
  const obstacles=new Array(discs.length/3);
  for(let i=0;i<obstacles.length;i++)
    obstacles[i]={x:discs[i*3],z:discs[i*3+1],radius:discs[i*3+2]};
  const bounds=new THREE.Box3(),bound=new THREE.Sphere();
  const shadow=map(shade,1024),atlas=library?.atlas??needles();
  const foliar=foliageAtlas(library);
  // Capture the exposure used when the stand was grown. Updating
  // direct illumination for weather must never animate the skeleton.
  // Legacy stand records without a stored direction use their supplied bake light.
  const growthSun={value:new THREE.Vector2(growth.x,growth.z)},plantDay=plantLight(sun);
  const lighting={...treeAirUniforms(sun,air),light:{value:sun},growthSun,plantDay};
  const material=new THREE.ShaderMaterial({uniforms:{...lighting,atlas:{value:atlas},foliar:{value:foliar}},
    side:THREE.DoubleSide,alphaToCoverage:true,vertexShader,fragmentShader});
  const silhouettes=library?.silhouettes??crownAtlas(atlas);
  if(library)Object.assign(library,{atlas,silhouettes});
  const stand=new THREE.ShaderMaterial({defines:{STAND:1},
    uniforms:{...lighting,atlas:{value:silhouettes}},
    side:THREE.DoubleSide,alphaToCoverage:true,vertexShader,fragmentShader});
  const capacity=obstacles.length+treelineBudget;
  const mesh=new THREE.Group(),far=batch(false,capacity,stand),near=batch(true,capacity,material,bed);
  mesh.add(far.mesh,near.mesh);
  const shoots=forestShoots(near.mesh,sun,crownScales.map(v=>v*1.16/512));
  material.uniforms.detailLimit=shoots.limit;
  material.uniforms.shootLook=shoots.look;
  const frustum=new THREE.Frustum(),clip=new THREE.Matrix4();
  let roof=-Infinity;
  for(let i=4;i<boxes.length;i+=6)roof=Math.max(roof,boxes[i]);
  let localTrees;
  return {mesh,shadow,shoots,roots:packed,aerial,atlas,silhouettes,obstacles,habitat,origin,height,attachTreeline(query){localTrees=query;},
    update(clearance,camera,cull=true,observer=null,grove) {
    const limit=cull?drawLimit:horizon;
    const resident=camera?camera.position.y-roof<limit:clearance<horizon;
    // The highest root in treeline.planetStand is below 777 m. No
    // promoted tree, frustum update or cell lookup is needed in orbit.
    const promote=camera&&localTrees&&camera.position.y<777+nearby;
    if(!resident&&!promote&&!grove){
      if(far.mesh.visible)far.finish();
      if(near.mesh.visible)near.finish();
      mesh.visible=false;
      return;
    }
    if(camera&&cull){
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    shoots.begin(camera);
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
      // Keep the pine transfer monotone past its midpoint so the
      // stand shader can finish fading in the needles after the stem.
      if(t<1)far.add(id,data,i,alpha*(data[i+11]>=3?Math.min(1.47*(1-t),1-.8*t):lodCoverage(1-t)));
      if(t>0)near.add(id,data,i,alpha*lodCoverage(t));
      if(camera&&t>0&&d2<(.83*h+4)**2)shoots.consider(id,data,i,camera.position);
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
    if(camera&&grove)grove(camera.position,shoots);
    if(shoots.finish())near.mesh.visible=true;
    mesh.visible=far.mesh.visible||near.mesh.visible;
  },dispose(){
    far.mesh.geometry.dispose();
    near.mesh.geometry.dispose();
    shoots.dispose();
    material.dispose();
    stand.dispose();
    if(!library){silhouettes.dispose();atlas.dispose();foliar.dispose();}
    shadow.dispose();
  }};
}
