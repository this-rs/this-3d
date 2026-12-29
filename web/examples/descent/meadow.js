import {undergrowthGLSL} from './sun-map.js';
import {plantWindGLSL,plantLight,growingSun,crownShadow} from './plant-light.js';
import * as THREE from 'three';
import {districtSite,districtDistance} from './district-site.js';
import {trailDistance} from './site.js';
import {pixelShare} from './pixel.js';
import {createTrampling} from './trampling.js';
import {groundMix} from './ground-form.js';
import {createBracken,fernRadius,plantCoverage} from './bracken.js';

const turn=2*Math.PI;
const saturate=x=>Math.min(1,Math.max(0,x));
const generator=seed=>()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);

// Ranges are in Float32 components. Keep nearby edits in one driver call
// and bound the number of transfers even if a whole stand changes LOD.
// A hidden mesh can be packed repeatedly before Three submits it. Keep
// the union of pending writes (including a temporarily unused tail) until
// the upload, also on the first allocation and after context restoration.
export function instanceWrites(buffer){
  const ranges=buffer.updateRanges;
  buffer.onUpload(()=>buffer.clearUpdateRanges());
  let changed=false;
  return {
    mark(start,end){
      changed=true;
      const last=ranges[ranges.length-1];
      if(last&&(ranges.length>=8||(start<=last.start+last.count+256&&end>=last.start-256))){
        const stop=Math.max(end,last.start+last.count);
        last.start=Math.min(start,last.start);
        last.count=stop-last.start;
      }else buffer.addUpdateRange(start,end-start);
    },
    publish(){
      if(changed)buffer.needsUpdate=true;
      changed=false;
    },
  };
}

// A small library of tuft silhouettes generated once, with premultiplied
// coverage. Filtering the coverage together with the pigment keeps fine
// seed heads from picking up black outlines when viewed from the trail.
function herbAtlas() {
  const tile=192,size=4*tile;
  const pixels=new Uint8ClampedArray(size*size*4), rand=generator(78649),seedHue=generator(87301);
  for(let n=0;n<16;n++) {
    const bx=(n%4)*tile,by=(n>>2)*tile;
    function dab(x,y,r,pigment,l) {
      const i0=Math.max(2,Math.floor(x-r)),i1=Math.min(tile-3,Math.ceil(x+r));
      const j0=Math.max(2,Math.floor(y-r)),j1=Math.min(tile-3,Math.ceil(y+r));
      for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++) {
        const a=saturate(r+.5-Math.sqrt((x-i)**2+(y-j)**2));
        if(!a)continue;
        const k=((j+by)*size+i+bx)*4;
        for(let c=0;c<3;c++)pixels[k+c]=(1-a)*pixels[k+c]+a*l*pigment[c];
        pixels[k+3]=(1-a)*pixels[k+3]+255*a;
      }
    }
    const dry=n>=8&&n<11,reeds=n===6||n===7||n===11,understory=n===4||n===5;
    // Tillers grow outwards from small, separated root clumps. Varying
    // the height within a clump breaks up the horizontal top of the card.
    const lean=rand()*23-11,phase=rand()*turn;
    const count=understory?32:reeds?68:112, roots=Array.from({length:5},(_,i)=>({
      s:(i+.88*rand())/2.5-1,base:6+22*rand(),height:.78+.36*rand()
    }));
    for(let i=0;i<count;i++) {
      const root=roots[i%roots.length],s=root.s+.12*(rand()-.5);
      const base=96+71*s, bend=(rand()*108-54)*(1-.72*s*s);
      const start=root.base+7*Math.sin(13*s+phase);
      const length=(1-.32*s**4)*root.height*(reeds?33+rand()*65:58+rand()*81);
      const pigment=dry?[166,139,92]:reeds?[105,116,68]:rand()<.15?[162,143,89]:[127,142,85];
      const width=.53+.76*rand(),gain=.56+.72*rand();
      // The fourth grass tile is the litter layer. Fallen blades and
      // curled leaves lie low between the live fronds at the stem.
      if(n===3){
        const leaf=i%4===0,angle=bend*.06,run=length*(leaf?.29:.43);
        const dx=Math.cos(angle),dy=.53*Math.sin(angle);
        for(let j=0;j<run;j++){
          const t=j/run;
          dab(base+j*dx,21+start+j*dy+17*t*(1-t),width*(leaf?1+14*t*(1-t):.85),
            pigment,gain*(.57+.49*t));
        }
        continue;
      }
      for(let j=0;j<=length;j++) {
        const t=j/length;
        const x=base+bend*t*(.32+.68*t)+lean*t;
        const y=5+start+j-Math.abs(bend)*.63*t*t*t;
        const w=width*(1.-t**2.5);
        dab(x,y,w,pigment,gain*(.38+.72*t));
      }
      // A mature tiller keeps a pale panicle even in a green stand.
      // Reuse its random length and bend without perturbing the next root.
      if(!understory&&!reeds&&n<11&&length>96&&gain>(dry?.79:1.04)){
        const tip=base+bend+lean,high=5+start+length-.63*Math.abs(bend);
        const plume=Math.min(178-high,4.+.066*length),curve=(1.68*bend+lean)/length;
        for(let j=0;j<plume;j++){
          const t=j/plume;
          dab(tip+curve*j+.47*Math.sin(3*j+phase),high+j,.67+2.6*t*(1-t),
            [220,184,111],gain*(.78+.21*t));
        }
      }
    }
    // Two shade forms in the existing atlas. Fern pinnae taper along
    // bowed rachises, while a basal rosette opens out from a short stalk.
    if(understory){
      for(let j=0;j<13;j++){
        const x0=46+100*rand(),run=87+49*rand(),bend=1.16*(96-x0)+114*rand()-57;
        const green=[99+32*rand(),127+36*rand(),52+23*rand()];
        for(let i=0;i<run;i++){
          const t=i/run,x=x0+bend*t*(.46+.54*t),y=4+i-.48*Math.abs(bend)*t*t;
          const blade=4*t*(1-t);
          dab(x,y,n===4?.9:.73+6*blade*t,green,.44+.5*t);
          if(n!==4||i%6||t<.22)continue;
          for(const sign of [-1,1]){
            const length=blade*(13+10*rand());
            for(let k=0;k<length;k++){
              dab(x+sign*k+.35*k*bend/run,y+.63*k,1.8-1.1*k/length,green,.55+.46*t);
            }
          }
        }
      }
      continue;
    }
    // Wind-bent culms, with paired spikelets or loose alpine flower heads.
    const flowers=n>=12;
    const petal=n===12?[255,235,174]:n===13?[227,172,46]:n===14?[193,164,218]:[243,239,217];
    const stems=flowers?5+Math.floor(rand()*4):reeds?7+Math.floor(rand()*6):Math.floor(rand()*3);
    for(let j=0;j<stems;j++) {
      const length=106+rand()*66,root=34+rand()*124,bend=lean+rand()*54-27;
      const maturity=seedHue();
      const stem=[158,153,95],husk=[139+79*maturity,145+48*maturity,92+39*maturity];
      const gain=.59+.42*rand(),spread=.33+.52*rand();
      // Lay dry seed heads on the same shallow bed as their fallen blades.
      const stroke=n===3?(x,y,r,p,l)=>dab(root+.58*(y-83),42+.76*(x-root),r,p,l):dab;
      for(let k=0;k<=length;k++) {
        const t=k/length, x=root+bend*t*t;
        stroke(x,4+k,.65,stem,.45+.54*t);
        if(k%3 || t<.8+.085*maturity || flowers)continue;
        const dir=(k%2?1:-1)*spread*(.64+.57*seedHue())*(1.-(t-.84)*4.)+2*bend*t/length;
        const awn=4+4*seedHue();
        for(let i=0;i<awn;i++)stroke(x+i*dir,4+k+i,.81-.4*i/awn,husk,gain);
      }
      if(flowers)for(let k=0;k<12;k++) {
        const a=k*2.4,r=2+rand()*5;
        // Lavender spikes, yellow cups and flat umbels, grouped by
        // moisture patch in both the near and middle-distance draws.
        const dy=n===14?-2.4*k:Math.cos(a)*r*(n===13?.61:.36);
        dab(root+bend+Math.sin(a)*r,length+4+dy,1.5+rand()*1.68,petal,.81+rand()*.31);
      }
    }
  }
  const map=new THREE.DataTexture(new Uint8Array(pixels.buffer),size,size);
  map.generateMipmaps=true;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return map;
}

// One record describes both the fringe and the individually curved leaves
// of a plant, so crossing the detail band never changes its roots or colour.
const vertex=plantWindGLSL+/* glsl */`
  attribute vec4 foot,axis,tone;
  uniform vec3 sunlight;
  uniform vec4 plantDay;
  uniform float seconds;
  uniform sampler2D soleBend;
  uniform vec4 soleChart;
  varying vec2 coord;
  varying vec3 pigment;
  #ifdef LEAVES
    attribute vec3 tint;
    attribute vec3 rosette,fallen;
    attribute float lodWeight;
  #else
    varying float cover;
  #endif
  ${undergrowthGLSL}
  void main(){
    vec3 root=foot.xyz;
    vec3 lit=tone.rgb;
    vec3 p=position;
    float reach=fract(tone.a);
    vec3 delta=root-cameraPosition;
    float d2=dot(delta,delta);
    mat2 plane=mat2(axis.x,axis.y,-axis.y,axis.x);
    #ifdef LEAVES
      float growth=1.-smoothstep(10.,35.,d2*lodWeight);
      if(tone.a>=3.&&tone.a<6.)p=tone.a<4.?fallen:rosette;
      else {
        // Use the immutable azimuth for asymmetry within a tuft. Dry
        // pasture retains the warm tips of its corresponding atlas tile.
        p.xz*=vec2(.94+.16*axis.y,.94+.15*axis.x);
        if(tone.a>=8.&&tone.a<11.)lit*=vec3(1.21,.96,.99);
      }
      p.xz=plane*p.xz;
      p.y*=1.+reach*(1.+2.2*smoothstep(.15,.26,p.y));
      lit*=undergrowth(root);
      pigment=tint*lit;
      coord=vec2(0.);
    #else
      // A distant patch uses the same premultiplied atlas and instanced
      // draw. Stagger its handover to avoid a band moving with the eye.
      bool broad=tone.a>=16.;
      float tile=floor(broad?tone.a-16.:tone.a);
      float farWeight=1.-smoothstep(3025.,7744.,d2);
      float nearWeight=1.-smoothstep(289.,784.,d2);
      float inside=smoothstep(121.,484.,d2);
      float weight=broad?inside*farWeight:nearWeight;
      float growth=.36+.64*weight;
      float rise=position.y-(broad?.174:.118);
      float width=broad?1.91:.74;
      if(weight<.06){gl_Position=vec4(0.,0.,2.,1.);return;}
      p.xz=plane*vec2(width*position.x,.14*rise)+(.027+axis.x*.058)*vec2(.89,.46)*rise;
      p.y=rise*(broad?.51:.37)*(1.+2.1*reach);
      if(tile==3.)p.y*=.32;
      // Hand over to separate stalks underfoot, where even a very sparse
      // fringe would otherwise expose a long straight line at the soil.
      // Wide, minified tufts lose isolated stems in the filtered alpha.
      // Compensate those at a distance and soften the denser near layer.
      float middle=smoothstep(23.,190.,d2);
      float coverage=broad?1.24:1.-.14*middle;
      cover=weight*coverage*mix(.22,1.,smoothstep(3.,19.,d2))*mix(.42,1.,position.y);
      lit*=undergrowth(root);
      pigment=lit*mix(.66,1.06,position.y)*(1.-.15*middle);
      coord=(vec2(mod(tile,4.),floor(tile*.25))+uv)*.25;
    #endif
    // Thin sunlit blades transmit more yellow than their shaded bases.
    // Use the entire clump for the light lobe, the blade for the glint.
    // The azimuth is a stored seed shared by the two vegetation draws.
    float back=max(0.,dot(delta,sunlight))*inversesqrt(max(d2,.001));
    float exposure=smoothstep(.34,.87,.61*lit.g+.39*lit.r);
    float crown=smoothstep(.035,.27,p.y);
    float facing=dot(axis.xy,sunlight.xz);
    float lobe=back*back;
    float through=exposure*crown*lobe*(.91+1.94*lobe*lobe);
    float scatter=.59+.71*facing*facing+.34*axis.x;
    pigment*=plantDay.rgb*(1.+vec3(1.29,.83,.31)*through*scatter*plantDay.w);
    // Both layers follow the same local tangent. The oblique fringes also
    // show blades when the visitor looks straight down between their feet.
    // The gust is continuous across clumps, root anchored and shared
    // between ribbons and their coarser counterparts.
    float phase=dot(root.xz,vec2(1.39,.69))-seconds*2.7;
    float wind=sin(phase)+.35*sin(phase*1.93+root.z*2.17);
    vec2 flex=gustLoad(root.xz);
    float lever=max(0.,p.y);
    // Sample the unloaded plant, never its wind-shifted tip. The field
    // stays in world space across zoom and draw changes. No texture read
    // for the undisturbed meadow or buried ends of a blade.
    if(soleChart.w>0.&&lever>0.){
      vec2 at=root.xz;
      #ifdef LEAVES
        at+=.42*p.xz*axis.w;
      #endif
      vec2 uvSole=(at-soleChart.xy)*soleChart.z;
      if(all(lessThan(abs(uvSole-.5),vec2(.5)))){
        vec2 lay=(texture2D(soleBend,uvSole).rg*255.-128.)/127.;
        float press=min(1.,length(lay))*smoothstep(0.,.061,lever);
        // Keep the basal hinge and let taller tips lie along the
        // direction of travel. Flattened blades see less of the gust.
        p.xz+=lay*lever*(.74+.13*press);
        p.y*=1.-.89*press;
        lever=p.y;
        pigment*=1.-press*vec3(.11,.15,.17);
      }
    }
    p.xz+=(vec2(.19,.061)*wind+.28*flex)*lever*lever;
    p.y-=.05*dot(flex,flex)*lever*lever;
    // The moving ground mesh fades its final 25 mm of relief outside
    // the walking patch. Measure height after LOD so shrinking blades
    // stay buried all the way through the handover to the fringe.
    float bury=.025*(1.-smoothstep(0.,.08,p.y*growth))*smoothstep(9.,36.,d2);
    p.y+=dot(vec2(axis.z,foot.w),p.xz);
    vec3 world=root+p*axis.w*growth;
    world.y-=bury;
    gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
  }`;
const fragment=/* glsl */`
  uniform float pixelShare;
  uniform sampler2D herbs;
  varying vec2 coord;
  varying vec3 pigment;
  #ifndef LEAVES
    varying float cover;
    ${plantCoverage}
  #endif
  void main(){
    #ifdef LEAVES
      gl_FragColor=vec4(pigment,1.);
    #else
      // On an oblique card the filtered mip can already average an
      // entire tuft across the short axis. Its non-zero mean coverage
      // must not fill a 2 m rectangle or bleed from the adjacent tile.
      // Measure before fract so a tile boundary is never a derivative.
      vec2 tile=coord*4.;
      vec2 span=pixelShare*fwidth(tile);
      float footprint=max(span.x,span.y);
      // Take the implicit texture derivatives before any lanes exit.
      // An empty texel cannot contribute even before the edge taper.
      float oblique=clamp(7.*abs(span.x-span.y),0.,1.);
      vec4 c=texture2D(herbs,coord,log2(pixelShare)-.25-.68*oblique);
      float resolved=1.-smoothstep(.042,.147,footprint);
      // Below one pixel per stem the mean alpha already measures the
      // visible fraction of the blades. A second hard knee at this scale
      // erases the seed heads and leaves a bare strip in the middle.
      float fill=mix(smoothstep(.1,.78,c.a),min(1.,1.62*c.a),smoothstep(.004,.023,footprint));
      float opacity=cover*fill*resolved;
      if(opacity<.15)discard;
      vec2 p=fract(tile)*2.-1.;
      // Shade thin projections as individual bunches. Their lower
      // blades should merge with the soil before the last seed heads.
      float bunches=.5+.5*sin(37.*p.x+12.*floor(tile.x)+floor(tile.y)*1.734);
      float taper=1.-smoothstep(.15,.98,dot(p,p)+.38*bunches);
      float body=smoothstep(-.86,-.18,p.y)*(1.-smoothstep(.28,.92,p.y));
      opacity=plantCoverage(opacity*mix(1.,taper*body,smoothstep(.006,.065,footprint)));
      if(opacity==0.)discard;
      gl_FragColor=vec4(pigment*c.rgb/c.a,opacity);
    #endif
  }`;

// A tuft shares one measured point on the moving ground. Keep its roots
// close to that point and let the individual blades fan out above it.
// Exchange three curved leaves for nine low, outward-pointing shoots.
// 8*5 + 9*3 + 15 = 82 triangles, shared with the two woodland shapes.
function leaves() {
  const rand=generator(17239),points=[],rosette=[],fallen=[],colour=[],indices=[];
  for(let i=0;i<32;i++) {
    const a=rand()*turn,x=Math.sin(a),z=Math.cos(a);
    const ox=.77*(rand()-.5),oz=.53*(rand()-.5);
    const tall=i<8,shoot=i>=17,k=points.length/3;
    const w=(shoot?.003:tall?.005:.004)+.003*rand();
    const h=shoot?.047+.046*rand():(tall?.17:.077)+.099*rand();
    const bend=shoot?.036+.123*rand():h*((tall?.39:.57)+.46*rand()),twist=rand()-.5;
    const light=.71+.47*rand(),straw=rand()<.16;
    function vertex(t,edge,rib=0){
      const side=edge*w*(1-.83*t*t),offset=bend*t*(.21+.79*t);
      const y=t*h*(1.28-.28*t)-.038*(1-t);
      // A raised centre vein separates two faces even viewed edge-on.
      // Carry the twist round the vein, then converge on one fine tip.
      const out=offset+side*t*twist-rib*w*.63;
      // Short daughter shoots spread away from the crown on runners.
      // Their buried bases still follow this tuft's local ground plane.
      const root=shoot?.31:.092;
      points.push(root*ox+x*out+side*z,y,root*oz+z*out-side*x);
      const blade=side*(1+(tall?8:5)*t),spread=offset*(.94+.42*twist);
      const tip=y*(1-(.29+.43*twist)*t*t)+blade*twist+rib*.006;
      rosette.push(.41*ox+x*spread+blade*z,tip,.41*oz+z*spread-blade*x);
      // Detached leaves still scatter across the full litter bed.
      const run=h*(t-.5)*(.62+.47*twist),curl=4*t*(1-t);
      const half=side*(tall?4.8:2.1)*(.35+curl);
      const bed=.011*curl+.028*twist+half*twist-.006*t+rib*.005;
      fallen.push(.88*ox+x*run+z*half,bed,.96*oz+z*run-x*half);
      const face=light*t*(1+edge*twist*.42+rib*.21);
      colour.push(.135*(1-t)+(straw?.68:.43)*face,.165*(1-t)+.55*face,.076*(1-t)+.274*face);
    }
    vertex(0,-1);
    vertex(0,1);
    if(shoot){
      vertex(1,0);
      indices.push(k,k+1,k+2);
    }else if(tall){
      vertex(.53,-1);
      vertex(.53,0,1);
      vertex(.53,1);
      vertex(1,0);
      indices.push(k,k+1,k+3, k,k+3,k+2, k+1,k+4,k+3, k+2,k+3,k+5, k+3,k+4,k+5);
    }else{
      vertex(.48,-1);
      vertex(.48,1);
      vertex(1,0);
      indices.push(k,k+1,k+2, k+1,k+3,k+2, k+2,k+3,k+4);
    }
  }
  const g=new THREE.InstancedBufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  g.setAttribute('rosette',new THREE.Float32BufferAttribute(rosette,3));
  g.setAttribute('fallen',new THREE.Float32BufferAttribute(fallen,3));
  g.setAttribute('tint',new THREE.Float32BufferAttribute(colour,3));
  g.setIndex(indices);
  return g;
}

function fringes() {
  const g=new THREE.InstancedBufferGeometry();
  // The atlas's tallest seed heads stop at row 179 of 192. Retain four
  // texels for the filter, avoid shading a transparent band on each card.
  const tip=184/192;
  g.setAttribute('position',new THREE.Float32BufferAttribute([-.5,0,0,.5,0,0,.5,tip,0,-.5,tip,0],3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,1,tip,0,tip],2));
  g.setIndex([0,1,2,2,3,0]);
  return g;
}

const stride=12,cellWidth=3,seedsPerCell=148,wideWidth=9,wideSeeds=82;
const clumpRadius=28,wideRadius=88;

// Diffuse sky lost to nearby crowns, independent of the direction of
// the sun. Bin once per meadow, using the common 9 m grid of both bands.
// The regional forest keeps the root/height/width/family layout used
// for shadows. Local pines and shrubs have their own measured spread.
function crownGrid(roots=[],local=[]){
  const rows=new Map();
  function add(x,z,r,density){
    const endX=Math.floor((x+r)/wideWidth),endZ=Math.floor((z+r)/wideWidth);
    const inverse=1/(r*r);
    for(let j=Math.floor((z-r)/wideWidth);j<=endZ;j++){
      let row=rows.get(j);
      if(!row)rows.set(j,row=new Map());
      for(let i=Math.floor((x-r)/wideWidth);i<=endX;i++){
        let cell=row.get(i);
        if(!cell)row.set(i,cell=[]);
        cell.push(x,z,inverse,density);
      }
    }
  }
  for(let i=0;i<roots.length;i+=16){
    const family=Math.round(.5*roots[i+11]);
    add(roots[i],roots[i+2],.32*roots[i+3]*roots[i+8],family===0?.89:family===1?.76:.63);
  }
  for(let i=0;i<local.length;i+=4)add(local[i],local[i+1],local[i+2],local[i+3]);
  return (x,z)=>rows.get(Math.floor(z/wideWidth))?.get(Math.floor(x/wideWidth));
}

function closure(crowns,x,z){
  if(!crowns)return 0;
  let sky=1;
  for(let i=0;i<crowns.length;i+=4){
    const q=1-((x-crowns[i])**2+(z-crowns[i+1])**2)*crowns[i+2];
    if(q>0)sky*=1-q*q*crowns[i+3];
  }
  return 1-sky;
}

// Aperiodic soil moisture shared across cells and both grass scales.
// Evaluate the lattice only when planting a cell.
function moisture(x,z,seed) {
  function sample(i,j) {
    // XOR of signed products gives opposite quadrants mirrored patches.
    let n=(Math.imul(i,1694119)+Math.imul(j,37298933))^81751^seed;
    n=Math.imul(n^(n>>>16),2246822507);
    return ((n^(n>>>13))>>>0)/4294967296;
  }
  const i=Math.floor(x),j=Math.floor(z);
  const a=x-i,b=z-j,u=a*a*(3-2*a),v=b*b*(3-2*b);
  return (1-v)*((1-u)*sample(i,j)+u*sample(i+1,j))+
    v*((1-u)*sample(i,j+1)+u*sample(i+1,j+1));
}

// The forest projects its shadows into a 1024 m chart. Sample the same
// linear mask at each root so that distant tufts stay in tree shadow.
function forestLight(image,x,z) {
  if(!image)return 1;
  const {width:n,data}=image;
  const u=(.5+x/1024)*n-.5,v=(.5+z/1024)*n-.5;
  const i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j,k=i+j*n;
  if(i<0||j<0||i+1>=n||j+1>=n)return 1;
  return ((1-b)*((1-a)*data[k]+a*data[k+1])+b*((1-a)*data[k+n]+a*data[k+n+1]))/255;
}

// A cell for every position in the initial rectangle, including empty
// ones. Transfer three contiguous buffers per layer instead of thousands
// of small arrays and pairs of nested bounds. Preserve double precision
// for the culling tests and keep view-dependent weights on the renderer.
function packCells(cells,broad){
  let count=0;
  for(const cell of cells)if(cell)count+=cell.data.length/stride;
  const data=new Float32Array(count*stride),radii=new Float32Array(broad?0:count);
  const records=new Float64Array(8*cells.length);
  let end=0;
  for(let i=0;i<cells.length;i++){
    const cell=cells[i],offset=8*i;
    if(cell){
      data.set(cell.data,end*stride);
      if(!broad)radii.set(cell.radii,end);
      cell.bounds.min.toArray(records,offset+1);
      cell.bounds.max.toArray(records,offset+4);
      records[offset+7]=cell.pad;
      end+=cell.data.length/stride;
    }
    records[offset]=end;
  }
  return {data,radii,records};
}

function restoreCells({data,radii,records},broad){
  const cells=new Array(records.length/8).fill(null),weights=new Float32Array(radii.length);
  for(let i=0,first=0;i<cells.length;i++){
    const offset=i*8,end=records[offset];
    if(first===end)continue;
    const bounds=new THREE.Box3();
    bounds.min.fromArray(records,offset+1);
    bounds.max.fromArray(records,offset+4);
    const extent=bounds.clone().expandByScalar(records[offset+7]);
    cells[i]={data:data.subarray(first*stride,end*stride),bounds,extent,broad,pad:records[offset+7],
      radii:broad?null:radii.subarray(first,end),weights:broad?null:weights.subarray(first,end)};
    first=end;
  }
  return cells;
}

// Do not change any original random draws or cell generation. Admission comes
// after complete planting (including original/complement), before residence.
export function admitPlantCell(cell,admission) {
  if(!cell||!admission)return cell;
  const {data,broad}=cell,kept=[],offsets=[],radii=[],box=new THREE.Box3(),point=new THREE.Vector3();
  const stats=admission.stats;
  let removed=0;
  for(let k=0,j=0;k<data.length;k+=stride,j++){
    const [x,y,z]=data.subarray(k,k+3),reach=data[k+11]%1;
    const shear=data[k+7]*(1+Math.hypot(data[k+6],data[k+3]));
    // This is the same conservative per-root growth envelope used by band
    // (card, gust, tangent shear, pressed tip and burial), including both LODs.
    const radius=(broad?1.42+.85*reach:.8+.81*reach)*shear+.035;
    const owner=admission.mask(x,z,radius);
    if(owner){
      removed++;stats.removed++;stats.byParcel[owner]=(stats.byParcel[owner]??0)+1;
      continue;
    }
    stats.retained++;
    offsets.push(k);
    kept.push(...data.subarray(k,k+stride));
    if(!broad)radii.push(cell.radii[j]);
    box.expandByPoint(point.set(x,y,z));
  }
  if(!removed){stats.retainedByteExact+=data.length/stride;return cell;}
  stats.changedCells++;
  if(!kept.length)return null;
  // Exact Float32 values and order remain unchanged outside the exclusion.
  const next=Float32Array.from(kept);
  for(let i=0;i<offsets.length;i++)for(let j=0;j<stride;j++)if(!Object.is(next[i*stride+j],data[offsets[i]+j]))throw Error("Outside planting record changed");
  stats.retainedByteExact+=offsets.length;
  return {...cell,data:next,bounds:box,extent:box.clone().expandByScalar(cell.pad),
    radii:broad?null:Float32Array.from(radii),weights:broad?null:new Float32Array(radii.length)};
}
function patches(height,shade,sun,forestShadow,broad,seed,ground,habitat,crownCell,baked,origin,admission) {
  const layer=(broad?2183465:573742)^seed,initial=generator(layer),point=new THREE.Vector3(),here=new THREE.Vector3();
  const warmth=habitat?.warmth??.55;
  // A seeded height field without a geographic frame has the default
  // orientation but no inlet trail, just like the distance test below.
  const site=origin??(seed?{home:false,basis:[1,0,0,0,1,0,0,0,1]}:null);
  const {strength}=crownShadow(sun);
  // The planet probe returns the interpolated terrain normal in the same
  // lookup as the height. Plain height fields can leave it untouched.
  const normal=new Float64Array(3);
  const width=broad?wideWidth:cellWidth,seeds=broad?wideSeeds:seedsPerCell;
  const span=broad?108:42,back=broad?99:36,front=broad?81:45;
  const fade=broad?20:7;
  // Preserve the original planting sequence and baked shadows at the
  // landing site. Each additional cell has its own independent sequence.
  function plant(x0,z0,original,base){
    const crowns=crownCell(x0,z0);
    let key=(Math.imul(x0,73856093)+Math.imul(z0,19349663))^layer;
    key=Math.imul(key^(key>>>16),2246822507);
    const random=original?initial:generator(key^(key>>>13));
    const values=base?[...base.data]:[],bounds=base?base.bounds.clone():new THREE.Box3();
    const radii=base?[...base.radii]:[];
    let extent=base?.pad??0;
    for(let j=0;j<seeds&&values.length<stride*seeds;j++) {
      const x=x0+width*random(),z=z0+width*random(),distance=seed?3:trailDistance(x,z);
      if(distance<(broad?1.18:.52) && Math.abs(z)<32)continue;
      normal[1]=NaN;
      const y=original?height(x,z,normal):ground(x,z,normal);
      if(!Number.isFinite(y)||y<(broad?.56:.3)||y>2170)continue;
      const wet=habitat?.moisture(x,z);
      const climate=habitat?.climate?.(y,wet);
      const growth=habitat?habitat.grass(y,climate):1;
      if(!growth)continue;
      const local=moisture(x*.113,z*.113,seed),warp=moisture(z*.49,x*.49,seed);
      const balance=climate?.19*climate.tropical-.31*climate.aridity:0;
      const damp=habitat?saturate(.55*local+.45*wet+balance):local;
      const cover=saturate(.51+.54*(damp-.5)+.73*(warp-.5)
        +.56*(moisture(x*1.83+.8*warp,z*1.83+damp,seed)-.5));
      const verge=(Math.abs(z)<32?saturate((distance-.52)*1.31):1)*saturate((y-.3)*.74);
      const edge=saturate((span-1-Math.abs(x))/fade)*saturate((back-1-z)/fade)
        *saturate((z+front-1)/fade);
      // Fill the original edge taper with its complementary probability.
      // The sum never exceeds the density of an ordinary interior cell.
      const chance=(.26+.92*cover)*verge*growth;
      if(random()>=(original?chance*edge:Math.min(1,chance)-chance*edge))continue;
      const size=(.64+random()*.57)*(.69+.57*cover)*(.67+.33*verge)*(.52+.48*growth);
      const a=turn*random(),u=Math.cos(a),v=Math.sin(a);
      const step=broad?.74:.25;
      const y0=original&&height!==ground?ground(x,z):y;
      const dx=(ground(x+step,z)-y0)/step,dz=(ground(x,z+step)-y0)/step;
      const variation=.51*(moisture(x*.27,z*.27,seed)-.5)+.34*random();
      // Use the same continuous slope as the soil for light and habitat.
      // The short-baseline tangent still anchors the card to its actual
      // triangle. On distant rings that triangle can span several metres.
      const mapped=!Number.isNaN(normal[1]);
      const nx=mapped?normal[0]:-dx,ny=mapped?normal[1]:1,nz=mapped?normal[2]:-dz;
      const horizontal=nx*nx+nz*nz;
      const inv=1/Math.sqrt(ny*ny+horizontal);
      const lit=strength*saturate((sun.y*ny+nx*sun.x+nz*sun.z)*inv);
      const shadow=forestLight(forestShadow?.image,x,z)*shade.light(x,z);
      // Sample the same visibility as the terrain. Skylight persists in
      // shade while warm transmitted sunlight falls away with the beam.
      // The forest's part of it is left to the shader, which knows better.
      const beam=shade.light(x,z)**2;
      const colour=(.81+.36*random())*(.72+.6*lit)*(.235+.765*beam);
      // Draw the same four traits even for a rejected root. Changing
      // one species or a shadow must not shift the next plant's seed.
      const r=random(),form=random(),rise=random(),hue=random();
      if(origin?.home&&districtSite&&districtDistance(x,z)<.8)continue;
      if(habitat?.streets?.(x,z))continue;
      const grade=Math.sqrt(dx*dx+dz*dz);
      if(!Number.isFinite(grade)||!Number.isFinite(y0)||y0<.28||!(ny>0))continue;
      const slope=mapped?Math.sqrt(horizontal)/ny:grade;
      if(mapped){
        // A hard threshold on the triangle derivative cuts straight lines
        // through a stand. Thin by the smooth grade, retaining a separate
        // limit on real steep faces even if their vertex normals are mild.
        if(!(slope<1.49&&grade<1.6))continue;
        const loss=Math.max(THREE.MathUtils.smoothstep(slope,.61,1.49),
          THREE.MathUtils.smoothstep(grade,1.3,1.6));
        if(loss>0&&moisture(x*3.1,z*3.1,seed)<loss)continue;
      }else if(grade>1.05||(grade>.65&&moisture(x*3.1,z*3.1,seed)<(grade-.65)/.4))continue;
      // Thin both draws by the same ground mixture as the walking mesh.
      // Test after consuming the traits so a bare patch cannot shift the
      // planting sequence of the next meadow. No per-blade ground probes.
      const {grass}=groundMix(site,x,z,y0,ny*inv);
      if(grass<=.2||grass<.55&&hue>=THREE.MathUtils.smoothstep(grass,.2,.55))continue;
      // Reuse the terrain normal, shadow and moisture samples. Cooler,
      // damp shade favours broad foliage. Exposed slopes shed water
      // and go to seed earlier. Both LODs use the same local mixture.
      const bloom=moisture(x*.53+warp,z*.53,seed);
      const canopy=closure(crowns,x,z);
      // A supplied static shade field can itself describe the habitat.
      // For projected shadows, use season-long cover and aspect instead.
      const openness=shade.exposure?shade.exposure(canopy):shadow;
      const aspect=shade.exposure?saturate((growingSun.y*ny+nx*growingSun.x+nz*growingSun.z)*inv):ny*inv;
      const sunlit=aspect*openness*openness*(1-.82*canopy),drain=saturate(.83*slope);
      const dry=saturate(.51+.45*sunlit+.25*warmth+.27*drain-.94*damp);
      const ochre=saturate(variation+.05+.69*dry+.22*(1-growth)-.19*cover);
      const shadeHerb=saturate((.09+.86*damp-.37*dry)*(1-sunlit)*(.31+.75*bloom)
        +canopy*(.23+.82*damp-.32*drain));
      const stand=saturate(.33+.95*(damp-.5)+.78*(bloom-.5)+.34*(cover-.5)-.33*drain);
      // Closed roots retain fallen blades. The damp fringe carries fern
      // colonies, and sunlit openings flower in irregular 2–9 m patches.
      // Reassign existing candidates only, with no change to their stream.
      const mulch=canopy*canopy*(.76+.74*warp-.48*damp+.26*dry);
      const litter=r<mulch,herb=!litter&&r<mulch+(1-mulch)*shadeHerb;
      const flush=THREE.MathUtils.smoothstep(.64*bloom+.36*local,.53,.85);
      const flower=!herb&&!litter&&r>1-(.008+.56*flush)*sunlit*(1-canopy)*(1-.68*dry);
      const reed=!litter&&!herb&&!flower&&r<shadeHerb+(1-shadeHerb)*(stand*stand+.025);
      // Woodland colonies follow the moist hollows between root collars.
      // Reserve the upper reach of the broad fern tile for mature fronds.
      const mature=broad&&!litter&&!flower&&form<THREE.MathUtils.smoothstep(
        damp+.34*(warp-.5)-.31*drain,.31,.76)
        *THREE.MathUtils.smoothstep(canopy+1-openness,.17,.56)*.93;
      const tile=mature?4:litter?3:herb?4+Math.floor(2*form):flower?12+Math.floor(3.41*local+.59*form):
        reed?(form<.333?6:form<.667?7:11):
        ochre>.5&&r<.71+.20*dry?8+Math.floor(3*form):Math.floor(3*form);
      const reach=mature?.44+.26*rise:(litter?0:reed?.27+.44*stand*rise:herb?.12+.25*rise:
        flower?.21+.32*rise:.085*rise)*(.58+.42*openness);
      const spread=broad?.66:litter?.38:herb?.32:.29+.16*reach;
      const grown=size*(1-.22*dry-.12*drain)*(mature?.85+.22*damp:litter?.86:herb?1+.19*canopy:1-.41*canopy);
      // No root is in a trunk. The turf that a trunk has pushed aside, and
      // the leaves that lie there, are close around its foot.
      const at=shade.room?shade.room.beside(x,z,(broad?.5:.24)*spread*grown):here.set(x,0,z);
      if(!at)continue;
      const root=at.x===x&&at.z===z?y0:ground(at.x,at.z);
      // Tuck small tufts against stones, leaving space for the basal
      // fan, spreading rosettes and wide cards. All random traits have
      // already been consumed so a blocked root cannot reseed its cell.
      const gap=shade.room?.stones(at.x,at.z)??1;
      const room=gap<1?gap/spread:Infinity;
      const scale=Math.min(room,grown);
      if(room<.21||!Number.isFinite(root))continue;
      const light=colour*(1+.46*canopy*(1-beam))*(mature?1+.24*(1-beam):1);
      values.push(at.x,root,at.z,dz,u,v,dx,scale,light*(litter?.79+.41*hue:.80+.36*ochre+.09*beam-.035*shadeHerb),
        light*(litter?.67+.22*hue:1.01-.18*ochre),light*(litter?.88+.15*hue:.87+.22*hue-.11*beam+.05*shadeHerb-.09*dry),
        tile+(broad?16:0)+reach);
      bounds.expandByPoint(point.set(at.x,root,at.z));
      // Bound the narrower blade ribbons separately from the cell's
      // widest cards. Both include the full gust and tangent shear.
      const sheared=scale*(1+grade);
      extent=Math.max(extent,(broad?1.25+.83*reach:.8+.81*reach)*sheared+.025);
      if(!broad)radii.push((.46+.79*reach)*sheared+.025);
      if(original&&!broad)shade.stamp(at.x-.09*sun.x*scale*strength,at.z-.09*sun.z*scale*strength,.26*scale,.1+.08*scale);
    }
    if(values.length)return {data:Float32Array.from(values),bounds,broad,pad:extent,
      extent:bounds.clone().expandByScalar(extent),
      radii:Float32Array.from(radii),weights:new Float32Array(radii.length)};
    return null;
  }
  let home=baked?restoreCells(baked,broad):[];
  if(!baked)for(let z=-front;z<back;z+=width)for(let x=-span;x<span;x+=width){
    let cell=plant(x,z,true);
    if(Math.min(x+span,span-x-width,z+front,back-z-width)<fade+1)
      cell=plant(x,z,false,cell);
    home.push(cell);
  }
  if(admission)home=home.map(cell=>admitPlantCell(cell,admission));

  // A bounded window moves in whole cells. Populate its outer band as
  // individual cells approach the radial draw limit rather than planting
  // a full row on a single frame. A jump fills visible cells immediately.
  const radius=broad?wideRadius:clumpRadius,ring=Math.ceil(radius/width);
  const cells=[],pending=[];
  let cx,cz,resident=new Map();
  function update(eye,clearance){
    // On the approach the camera crosses hundreds of cells high above
    // the canopy. Retain the last window until the ground is in reach.
    if(clearance>radius*2){
      cells.length=0;
      cx=undefined;
      return;
    }
    const a=Math.floor(eye.x/width),b=Math.floor(eye.z/width);
    if(a!==cx||b!==cz){
      cx=a;cz=b;
      const next=new Map();
      cells.length=pending.length=0;
      for(let j=b-ring;j<=b+ring;j++)for(let i=a-ring;i<=a+ring;i++){
        const x=i*width,z=j*width;
        if(x>=-span&&x<span&&z>=-front&&z<back){
          cells.push(home[(j+front/width)*(2*span/width)+i+span/width]);
          continue;
        }
        const key=x+','+z;
        if(resident.has(key)){
          const cell=resident.get(key);
          cells.push(cell);
          next.set(key,cell);
        }else{
          pending.push({x,z,key,index:cells.length});
          cells.push(null);
        }
      }
      resident=next;
    }
    for(let i=pending.length-1;i>=0;i--){
      const entry=pending[i],{x,z,key,index}=entry;
      const dx=Math.max(0,x-eye.x,eye.x-x-width),dz=Math.max(0,z-eye.z,eye.z-z-width);
      const horizontal=dx*dx+dz*dz;
      if(horizontal>(radius+1)**2)continue;
      // Only a conservative altitude test during flight. Leave ample
      // room for sloping ground within each cell before the handover.
      if(clearance>width){
        entry.center??=ground(x+.5*width,z+.5*width);
        const dy=Math.max(0,Math.abs(eye.y-entry.center)-2*width);
        if(horizontal+dy*dy>(radius+1)**2)continue;
      }
      const cell=admitPlantCell(plant(x,z,false),admission);
      resident.set(key,cell);
      cells[index]=cell;
      pending[i]=pending[pending.length-1];
      pending.pop();
    }
  }
  return {cells,update,home};
}

// Most visible cells can be uploaded as one unbroken range. Along the
// edges, keep just the planes crossing the box padded for the entire
// plant (including tangent shear, maximum gust and the buried root).
function cuttingPlanes({extent:{min,max}},frustum,planes){
  let count=0;
  for(const p of frustum.planes){
    const {x,y,z}=p.normal;
    if(x*(x<0?max.x:min.x)+y*(y<0?max.y:min.y)+z*(z<0?max.z:min.z)+p.constant<0)
      planes[count++]=p;
  }
  return count;
}

// Skip only roots guaranteed to take the vertex shader's weight < .06
// branch. These squared distances give weights below .055 on the
// [289,784], [121,484] and [3025,7744] ramps respectively, leaving a
// margin for float rounding. Only broad tufts have an inner fade.
const nearEnd=714,wideStart=171,wideEnd=7080;

// Repack only on a visibility change, retaining stable draw order.
function band(group,atlas,fields,fine,sun,seconds,shadows,trampling) {
  // Even with the frustum disabled, no more than this many grid cells can
  // intersect a diameter. Reserve the full observer range for the
  // ribbons only. Keep the underlying clumps continuous at all scales.
  const radius=fine?Math.sqrt(35):clumpRadius,maxDetail=2.4;
  const span=1+Math.ceil(2*radius*(fine?maxDetail:1)/cellWidth);
  const capacity=span*span*seedsPerCell+(fine?0:(1+Math.ceil(2*wideRadius/wideWidth))**2*wideSeeds);
  const pitch=fine?stride+1:stride;
  const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(capacity*pitch),pitch);
  buffer.setUsage(THREE.DynamicDrawUsage);
  const g=fine?leaves():fringes();
  ['foot','axis','tone'].forEach((name,i)=>g.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,4,i*4)));
  if(fine)g.setAttribute('lodWeight',new THREE.InterleavedBufferAttribute(buffer,1,stride));
  const material=new THREE.ShaderMaterial({
    uniforms:{plantWind:{value:new THREE.Vector4()},seconds,pixelShare,herbs:{value:atlas},sunlight:{value:sun},plantDay:plantLight(sun),...shadows,...trampling.uniforms},vertexShader:vertex,fragmentShader:fragment,
    defines:{...(fine&&{LEAVES:1}),...(shadows&&{CANOPY:1})},side:THREE.DoubleSide,alphaToCoverage:!fine,
  });
  const mesh=new THREE.Mesh(g,material);
  mesh.frustumCulled=false;
  mesh.visible=false;
  g.instanceCount=0;
  group.add(mesh);
  const included=[],starts=[],ends=[],writes=instanceWrites(buffer);
  const sphere=new THREE.Sphere();
  const planes=[],camera=new THREE.Vector3();
  return (eye,frustum,observer)=>{
    let offset=0,count=0;
    camera.set(Math.fround(eye.x),Math.fround(eye.y),Math.fround(eye.z));
    const limit=observer?maxDetail:1;
    for(const cells of fields)for(const cell of cells) {
      if(!cell)continue;
      let changed=false;
      const show=cell.bounds.distanceToPoint(eye)<(cell.broad?wideRadius:radius*limit) && (!frustum || frustum.intersectsBox(cell.extent));
      let active=!fine&&show;
      if(active){
        const {bounds:{min,max},broad,data,pad}=cell;
        const {x,y,z}=camera;
        const dx=Math.max(max.x-x,x-min.x),dy=Math.max(max.y-y,y-min.y),dz=Math.max(max.z-z,z-min.z);
        const end=broad?wideEnd:nearEnd;
        const cuts=frustum?cuttingPlanes(cell,frustum,planes):0;
        const clip=frustum&&(cuts>0||dx*dx+dy*dy+dz*dz>=end||(broad&&cell.bounds.distanceToPoint(camera)<14));
        if(!!clip!==!!cell.clipped)changed=true;
        cell.clipped=!!clip;
        if(clip){
          const mask=cell.mask??=new Uint8Array(data.length/stride);
          active=false;
          for(let k=0,j=0;k<data.length;k+=stride,j++){
            const u=data[k],v=data[k+1],w=data[k+2];
            const d2=(u-x)**2+(v-y)**2+(w-z)**2;
            let use=d2<end&&(!broad||d2>wideStart)?1:0;
            for(let i=0;use&&i<cuts;i++){
              const {normal:n,constant}=planes[i];
              const distance=n.x*u+n.y*v+n.z*w+constant;
              if(distance>=-.01)continue;
              if(distance < -pad-.01){use=0;break;}
              // Only roots outside a plane need their own bound.
              // Include the card's tangent, gust, pressed tip and
              // burial, without inheriting the cell's tallest reed.
              const reach=data[k+11]%1;
              const shear=data[k+7]*(1+Math.sqrt(data[k+6]**2+data[k+3]**2));
              if(distance < -(broad?1.42+.85*reach:.8+.81*reach)*shear-.035)use=0;
            }
            if(use)active=true;
            if(mask[j]!==use)changed=true;
            mask[j]=use;
          }
        }
      }
      if(fine&&show)for(let j=0;j<cell.weights.length;j++) {
        sphere.center.fromArray(cell.data,j*stride);
        sphere.radius=cell.radii[j];
        const d2=sphere.center.distanceToSquared(eye);
        let weight=0;
        if(d2<35*limit*limit && (!frustum || frustum.intersectsSphere(sphere))) {
          const {x,y,z}=sphere.center;
          const scale=observer?observer.detail(x,y,z,sphere.radius):1;
          // Store the exact float consumed by the shader so an unchanged
          // observer does not trigger a new upload on every update.
          const inverse=Math.fround(1/(scale*scale));
          if(d2*inverse<35){
            weight=inverse;
            // During handover the shader shrinks every displacement
            // except the 25 mm burial. Use the same float eye, rounding
            // growth up. 1.5 radii cover even simultaneous full wind
            // and trampling. Keep the original radius for observer LOD.
            if(frustum&&d2*inverse>19){
              const d=sphere.center.distanceToSquared(camera)*inverse;
              const growth=1-THREE.MathUtils.smoothstep(d-.01,10,35);
              sphere.radius=.035+1.5*(sphere.radius-.025)*growth;
              if(!frustum.intersectsSphere(sphere))weight=0;
            }
            if(weight)active=true;
          }
        }
        if(cell.weights[j]!==weight)changed=true;
        cell.weights[j]=weight;
      }
      if(!active)continue;
      // Cells have immutable roots. Their packed run can be kept only
      // when the slot, start and visibility mask (or blade weights) agree.
      const slot=count++;
      if(!changed&&included[slot]===cell&&starts[slot]===offset){
        offset=ends[slot];
        continue;
      }
      included[slot]=cell;
      starts[slot]=offset;
      const {data,weights,clipped,mask}=cell;
      if(fine) {
        for(let j=0;j<weights.length;j++)if(weights[j]) {
          for(let k=0;k<stride;k++)buffer.array[offset++]=data[j*stride+k];
          buffer.array[offset++]=weights[j];
        }
      } else if(clipped) {
        for(let j=0;j<mask.length;j++)if(mask[j]){
          for(let k=0;k<stride;k++)buffer.array[offset++]=data[j*stride+k];
        }
      } else {
        buffer.array.set(data,offset);
        offset+=data.length;
      }
      ends[slot]=offset;
      writes.mark(starts[slot],offset);
    }
    included.length=count;
    g.instanceCount=offset/pitch;
    mesh.visible=offset>0;
    writes.publish();
  };
}

// Bake the initial window on the worker, then reuse the same cell
// sampler to extend the window while the observer moves.
export function bakeMeadow(height,shade,sun,forestShadow,seed,detailedHeight,habitat,origin){
  const crownCell=crownGrid(forestShadow?.roots,shade.crowns);
  return [false,true].map(broad=>
    packCells(patches(height,shade,sun,forestShadow,broad,seed,detailedHeight,habitat,crownCell,null,origin).home,broad));
}

export function createMeadow(group,height,shade,sun,seconds={value:0},forestShadow,seed=0,detailedHeight=height,habitat,baked,library,shadows,origin,mask) {
  const admission=mask?{mask,stats:{removed:0,retained:0,retainedByteExact:0,changedCells:0,byParcel:{},oracle:mask.stats}}:undefined;
  const atlas=library?.herbs??herbAtlas();
  if(library)library.herbs=atlas;
  const crownCell=crownGrid(forestShadow?.roots,shade.crowns);
  const near=patches(height,shade,sun,forestShadow,false,seed,detailedHeight,habitat,crownCell,baked?.[0],origin,admission);
  const far=patches(height,shade,sun,forestShadow,true,seed,detailedHeight,habitat,crownCell,baked?.[1],origin,admission);
  const trampling=createTrampling();
  const blades=band(group,atlas,[near.cells],true,sun,seconds,shadows,trampling);
  const herbs=band(group,atlas,[near.cells,far.cells],false,sun,seconds,shadows,trampling);
  const ferns=forestShadow?.roots?.length||shade.crowns?.length
    ?createBracken(group,far.cells,(1+Math.ceil(2*fernRadius/wideWidth))**2*wideSeeds,library,sun,shadows):null;
  const clip=new THREE.Matrix4(),frustum=new THREE.Frustum(),fallback=new THREE.Vector3();
  return {
    trampling,planting:admission?.stats,
    update(clearance,camera,cull=true,observer=null) {
      if(camera && cull) {
        camera.updateMatrixWorld();
        frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      }
      const eye=camera?.position??fallback.set(0,height(0,0)+clearance,0);
      near.update(eye,clearance);
      far.update(eye,clearance);
      blades(eye,camera&&cull?frustum:null,observer);
      herbs(eye,camera&&cull?frustum:null);
      ferns?.update(eye,camera&&cull?frustum:null);
    },
    dispose(){trampling.dispose();ferns?.dispose();if(!library)atlas.dispose();}
  };
}
