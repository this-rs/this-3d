import {impactBed} from './compaction.js';
import {Box2,DataTexture,RedFormat,LinearFilter,Vector2,Vector3} from 'three';
import {groundMix} from './ground-form.js';
import {sinkage,soilShear,contactArea} from '../../presentation/soil-contact.js';
export {sinkage};
import {noise} from './site.js';

function bedAt(origin,groundAt,x,z){
  const h=groundAt(x,z);
  if(!Number.isFinite(h))return {material:'rock',grass:0};
  const slope=Math.hypot(groundAt(x+.15,z)-groundAt(x-.15,z),
    groundAt(x,z+.15)-groundAt(x,z-.15))/.3;
  const {rock,sand,snow,grass,earth}=groundMix(origin,x,z,h,1/Math.hypot(1,slope));
  const material=snow>.5?'snow':rock>.5||h>650?'rock':
    sand>Math.max(grass,earth)?'sand':grass>earth?'grass':'loam';
  return {material,grass,h};
}

export function substrate(origin,groundAt,x,z){
  return bedAt(origin,groundAt,x,z).material;
}

// Only the area under the high-resolution terrain mesh needs a raster.
// World-space contacts survive shifts of the drawing window. One byte
// spans a 16 mm raised rim to an 111.5 mm hollow, in half millimetres.
const size=1024,metres=12,scale=size/metres,zero=32;
const clamp=t=>Math.max(0,Math.min(1,t));
function smooth(t){t=clamp(t);return t*t*(3-2*t);}


// Broken crust is a property of the snow, independent of the foot ID
// and the moving print atlas. Use integer positions on its world lattice.
function grainBits(x,z){
  let k=Math.imul(x,73856093)^Math.imul(z,19349663);
  k=Math.imul(k^(k>>>16),2246822507);
  return (k^(k>>>13))>>>0;
}

// A compressed patch at the lip can break away. Throw it out along the
// local sole normal, with a small tangential shear. More pressure releases
// farther fragments, without moving or lowering ones already deposited.
function scatter(relief,i,j,bits,hollow,nx,nz){
  const range=((bits>>>8)&255)/255;
  const release=smooth((hollow-.008-.034*range)/.018);
  const height=Math.round(2000*hollow*release*(.074+.053*((bits>>>16)&255)/255));
  if(!height)return;
  const distance=1.8+2.9*range,shear=(bits&255)/127.5-1;
  const x=i+Math.round(distance*nx-shear*nz),z=j+Math.round(distance*nz+shear*nx);
  relief.push(x,z,-height);
  if(height>4&&(bits&256)){
    const dx=Math.abs(nx)>Math.abs(nz)?Math.sign(nx):0;
    relief.push(x-dx,z-(dx?0:Math.sign(nz)),-Math.round(.49*height));
  }
}

// A sole has a narrow waist, offset forefoot, rounded toe and segmented
// lugs. The heel, flat support and push-off each compress their own zone.
const soleReach=Math.ceil(.205*scale),reach=soleReach+3;
function imprint(mark){
  const {x,z,side,yaw,depth,wetsuit}=mark;
  const shear=mark.shear??0,sand=mark.material==='sand';
  const sx=shear?((shear&15)-8)/7:0,sz=shear?((shear>>4)-8)/7:0;
  const powder=mark.material==='snow';
  const px=x*scale-.5,pz=z*scale-.5;
  const a=Math.sin(yaw),b=Math.cos(yaw);
  // Only keep non-zero texels. A recenter or another layer of snow
  // can then re-use a settled step without evaluating its sole again.
  const relief=[];
  // Reserve three extra texels for detached fragments, without
  // rasterising the whole margin on each change of load.
  for(let j=reach-soleReach;j<=reach+soleReach;j++){
    for(let i=reach-soleReach;i<=reach+soleReach;i++){
      const u=(i+mark.left-px)/scale,v=(j+mark.top-pz)/scale;
      const along=(u*a+v*b)/(wetsuit?.132:.15);
      if(Math.abs(along)>1.21)continue;
      const fore=smooth((along+.24)/.70);
      const across=(v*a-u*b)*side+.008*fore;
      const width=(wetsuit?.049:.058)*(.84+.16*fore)-.011*Math.exp(-32*(along+.18)**2);
      const end=Math.max(0,Math.abs(along)-.65)/.35;
      const lateral=across/width;
      const edge=1-Math.sqrt(lateral*lateral+end*end);
      if(edge<(powder?-.98:-.57))continue;
      const heel=1-smooth((along+.52)/.57),toe=smooth((along-.03)/.57);
      const hollow=Math.max(depth[0]*heel,depth[1],depth[2]*toe);
      if(!hollow)continue;
      const cleat=edge>-.07&&!wetsuit&&Math.abs(Math.sin(12*along+18*Math.abs(across)))<.34;
      let cut=edge,lip=0;
      if(powder&&edge<.10){
        const tx=mark.left+i,tz=mark.top+j;
        const bits=grainBits(tx,tz),grit=(bits&255)/127.5-1;
        const crust=noise(.24*tx+.17*tz,.24*tz-.17*tx);
        // Fracture only the outer millimetres. Keep the pressure-derived
        // floor and lugs intact. A deeper load widens the apron.
        cut+=(.085*crust+.05*grit)*smooth((.10-edge)/.18);
        const apron=.64+.12*crust+.06*grit+.15*hollow/.089;
        const ridge=smooth((edge+apron)/.31)*(1-smooth((edge+.26+.08*crust)/.28));
        lip=Math.min(.016,hollow*ridge*Math.max(.015,.13+.087*crust+.061*grit));
        if(edge<-.09&&edge>-.36&&(bits>>>24)<73){
          const out=lateral*side/(1-edge),tip=Math.sign(along)*end/(1-edge);
          scatter(relief,i,j,bits,hollow,tip*a-out*b,tip*b+out*a);
        }
      }else if(!powder&&edge<.09){
        // Dry grains pile up more in front of the moving boot. Turf
        // traps material between roots, so it leaves much less of a rim.
        const push=(sx*u+sz*v)/Math.max(.02,Math.hypot(u,v));
        const grit=(grainBits(i+mark.left,j+mark.top)&255)/255-.5;
        const displaced=sand?(mark.saturated?.13:.21):mark.material==='grass'?.055:.15;
        lip=displaced*hollow*Math.max(.2,1+.81*push+.42*grit)*
          smooth((edge+.55)/.30)*(1-smooth((edge+.25)/.29));
      }
      // Saturated fines pack into the spaces between the rubber
      // lugs. These ridges survive at most 5 mm of sole relief.
      const recess=cleat?(mark.saturated?Math.min(.005,.56*hollow):.19*hollow):0;
      const core=(hollow-recess)*smooth((cut+.07)/.31);
      const value=Math.round((core-lip)*2000);
      if(value)relief.push(i,j,value);
    }
  }
  return Int16Array.from(relief);
}

// Include the actual writes, including scattered crust and clipped edges.
// The upper corner of a texture copy is exclusive.
function include(box,x,y){
  if(x<box.min.x)box.min.x=x;
  if(y<box.min.y)box.min.y=y;
  if(x>=box.max.x)box.max.x=x+1;
  if(y>=box.max.y)box.max.y=y+1;
}

function stamp(data,cx,cz,mark,buried,box){
  const left=mark.left+size/2-Math.round(cx*scale);
  const top=mark.top+size/2-Math.round(cz*scale);
  if(left< -2*reach||left>=size||top< -2*reach||top>=size)return false;
  const relief=mark.relief??=imprint(mark);
  for(let i=0;i<relief.length;i+=3){
    const u=left+relief[i],v=top+relief[i+1];
    if(u<0||u>=size||v<0||v>=size)continue;
    const k=u+size*v,d=relief[i+2],old=data[k];
    if(d>buried)data[k]=Math.max(old,zero+d-buried);
    else if(d<0&&old<=zero)data[k]=Math.min(old,zero+d+Math.round(buried*.5));
    if(box&&data[k]!==old)include(box,u,v);
  }
  return true;
}

// The fragment pass uses a second R8 atlas at one third the resolution
// per metre. Bin on the global lattice, never on a camera-relative grid.
const ratio=3,farMetres=ratio*metres,farScale=size/farMetres;
const binWidth=Math.ceil((2*reach+ratio)/ratio);
function stampFar(data,chart,mark,buried,bins,box){
  const firstX=Math.floor(mark.left/ratio),firstZ=Math.floor(mark.top/ratio);
  const x=firstX+size/2-Math.round(chart.x*farScale);
  const z=firstZ+size/2-Math.round(chart.y*farScale);
  if(x<=-binWidth||x>=size||z<=-binWidth||z>=size)return false;
  const dx=mark.left-firstX*ratio,dz=mark.top-firstZ*ratio;
  const relief=mark.relief??=imprint(mark);
  bins.fill(0);
  // A hollow occludes loose snow. Average the compacted volume over
  // each 3x3 area, preserving isolated crests with a reduced peak.
  for(let i=0;i<relief.length;i+=3){
    const k=Math.floor((dx+relief[i])/ratio)+binWidth*Math.floor((dz+relief[i+1])/ratio);
    const d=relief[i+2];
    if(d>buried)bins[k]=Math.max(0,bins[k])+d-buried;
    else if(d<0&&bins[k]<=0)bins[k]=Math.min(bins[k],d+Math.round(.5*buried));
  }
  for(let j=0;j<binWidth;j++){
    if(z+j<0||z+j>=size)continue;
    for(let i=0;i<binWidth;i++){
      const d=bins[i+j*binWidth];
      if(!d||x+i<0||x+i>=size)continue;
      const k=x+i+(z+j)*size,old=data[k];
      if(d>0)data[k]=Math.max(old,zero+Math.max(1,Math.round(d/(ratio*ratio))));
      else if(old<=zero)data[k]=Math.min(old,zero+Math.round(.45*d));
      if(box&&data[k]!==old)include(box,x+i,z+j);
    }
  }
  return true;
}

// Keep recent sparse rasters hot. Older steps need just eight numbers
// each, in 12 m tiles, until buried or the site is disposed. A return
// visits the intersecting tiles only, regardless of the distance walked.
// Bit 12 keeps the original eight-number rows and their two shear
// nibbles intact. A return visit never reclassifies a rim from live waves.
const saturatedBit=1<<12;
function archive(saved){
  const tiles=new Map(),types=['snow','sand','loam','grass'];
  const tile=x=>Math.floor(x/metres);
  let count=0,expiry=Infinity;
  function append(out,mark){
    const {x,z,yaw,side,wetsuit,material,layers,depth}=mark;
    const flags=(mark.saturated?saturatedBit:0)+(mark.shear??0)*16+types.indexOf(material)*4+(side<0?2:0)+(wetsuit?1:0);
    out.push(x,z,yaw,flags,layers,...depth);
  }
  function decode(flags){
    return {side:flags&2?-1:1,wetsuit:flags&1,material:types[(flags>>2)&3],
      saturated:!!(flags&saturatedBit),shear:(flags>>4)&255};
  }
  function save(mark){
    const {x,z,material,layers,depth}=mark;
    const key=tile(x)+','+tile(z);
    let list=tiles.get(key);
    if(!list)tiles.set(key,list=[]);
    append(list,mark);
    if(material==='snow')expiry=Math.min(expiry,layers+Math.ceil(Math.max(...depth)*2000));
    count++;
  }
  if(Array.isArray(saved)){
    for(let i=0;i+7<saved.length;i+=8){
      const row=saved.slice(i,i+8),[x,z,yaw,flags,layers,...depth]=row;
      if(!row.every(Number.isFinite)||!Number.isInteger(flags)||flags<0||flags>=2*saturatedBit||
         ((flags&saturatedBit)&&(flags&12)!==4)||(flags>=16&&(flags&12)===0)||
         !Number.isSafeInteger(layers)||layers<0||depth.some(d=>d<0||d>.1))continue;
      save({x,z,yaw,...decode(flags),layers,depth});
    }
  }
  function snapshot(active){
    const rows=[];
    for(const list of tiles.values())for(const val of list)rows.push(val);
    for(const mark of active)append(rows,mark);
    return rows;
  }
  function bury(layers){
    if(layers<expiry)return;
    expiry=Infinity;
    for(const [key,list] of tiles){
      let end=0;
      for(let i=0;i<list.length;i+=8){
        if(list[i+3]<4){
          const limit=list[i+4]+Math.ceil(Math.max(list[i+5],list[i+6],list[i+7])*2000);
          if(limit<=layers){count--;continue;}
          expiry=Math.min(expiry,limit);
        }
        if(end!==i)list.copyWithin(end,i,i+8);
        end+=8;
      }
      list.length=end;
      if(!end)tiles.delete(key);
    }
  }
  function visit(chart,span,draw){
    const r=span/2+reach/scale;
    for(let j=tile(chart.y-r);j<=tile(chart.y+r);j++){
      for(let i=tile(chart.x-r);i<=tile(chart.x+r);i++){
        const list=tiles.get(i+','+j);
        if(!list)continue;
        for(let k=0;k<list.length;k+=8){
          const x=list[k],z=list[k+1],flags=list[k+3];
          if(Math.abs(x-chart.x)>r||Math.abs(z-chart.y)>r)continue;
          draw({x,z,yaw:list[k+2],...decode(flags),
            left:Math.floor(x*scale-.5)-reach,top:Math.floor(z*scale-.5)-reach,
            layers:list[k+4],depth:list.slice(k+5,k+8)});
        }
      }
    }
  }
  return {save,bury,visit,snapshot,get size(){return count;},get snowy(){return expiry<Infinity;},
    dispose(){tiles.clear();count=0;expiry=Infinity;}};
}

function atlas(renderer){
  const data=new Uint8Array(size*size).fill(zero);
  const map=new DataTexture(data,size,size,RedFormat);
  map.minFilter=map.magFilter=LinearFilter;
  // Three's texture update ranges assume RGBA. A separate, never-bound
  // DataTexture selects its CPU texSubImage2D path with the R8 row stride.
  const source=renderer?.copyTextureToTexture?new DataTexture(data,size,size,RedFormat):null;
  const box=new Box2();
  let ready=false;
  map.onUpdate=()=>{ready=true;};
  function reset(){
    ready=false;
    box.makeEmpty();
    map.needsUpdate=true;
  }
  reset();
  return {map,reset,get region(){return source&&ready?box:null;},
    upload(){
      if(box.isEmpty())return;
      renderer.copyTextureToTexture(source,map,box,box.min);
      box.makeEmpty();
    },
    dispose(){source?.dispose();map.dispose();}};
}

export function createTracks(origin,groundAt,options={}){
  const {capacity=2048}=options;
  if(!Number.isSafeInteger(capacity)||capacity<=0)throw new RangeError('Invalid footprint capacity');
  // Explicit capacity is a hard memory limit. Otherwise preserve old
  // contacts for this site without retaining their per-texel relief.
  const saved=options.snapshot;
  const cold=options.capacity===undefined?archive(saved?.steps):null;
  const bed=impactBed(scale,saved?.hail);
  const near=atlas(options.renderer),far=atlas(options.renderer);
  const bytes=near.map.image.data,bins=new Int16Array(binWidth*binWidth);
  const chart=new Vector3(),farChart=new Vector3(),focus=new Vector2();
  const history=new Map(),changed=new Set();
  let fall=Number.isFinite(saved?.cover)&&saved.cover>0?saved.cover:0;
  let layers=Math.floor(fall*2000+1e-8),snowCount=0,rebuild=!!saved,revision=0,last;
  function onIndent(hit){return bed.indent(hit,layers);}
  function snapshot(){
    return {cover:fall,steps:cold?.snapshot(history.values()),hail:bed.snapshot()};
  }
  function forget(key){
    if(history.get(key).material==='snow')snowCount--;
    history.delete(key);
  }
  function onLoad(load){
    const {x,z,step,standing,roll,force}=load;
    let mark=history.get(step);
    if(!mark){
      const {material:base,grass,h}=bedAt(origin,groundAt,x,z);
      const waterDepth=Number.isFinite(h)?Math.max(0,(load.waterLevel??0)-h):0;
      const pack=waterDepth>0?0:base==='snow'?Infinity:options.snowAt?.(x,z)??0;
      const material=pack>.006?'snow':base;
      if(material==='rock')return {material,grass:0,depth:0};
      const a=Math.sin(load.yaw),b=Math.cos(load.yaw);
      // Sample before the heel lands. Mid-stance and toe-off must never
      // count as second and third passages over this same depression.
      const prior=material==='snow'?null:[-.10,0,.10].map(d=>depthAt(x+d*a,z+d*b));
      mark={x,z,pack,prior,grass,waterDepth,saturated:material==='sand'&&waterDepth>0,
        shear:prior?soilShear(load):0,side:load.side,yaw:load.yaw,wetsuit:load.wetsuit,material,
        left:Math.floor(x*scale-.5)-reach,top:Math.floor(z*scale-.5)-reach,depth:[0,0,0],layers};
    }
    const phase=standing?1:Math.min(2,Math.floor(3*roll));
    const area=contactArea(phase,load.wetsuit,standing&&mark.material!=='snow');
    // The leg reaction already excludes displaced water. Hydrostatic
    // pressure acts on both grains and pores and adds no bearing load.
    const {saturated,waterDepth}=mark;
    const soil=saturated?'saturatedSand':mark.material;
    const d=Math.min(mark.material==='snow'?.8*mark.pack:Infinity,sinkage(soil,force,area,mark.prior?.[phase]));
    const result={material:mark.material,saturated,waterDepth,grass:mark.grass,depth:Math.max(d,mark.depth[phase])};
    if(d<.00025)return result;
    if(!history.has(step)){
      if(history.size>=capacity){
        const key=history.keys().next().value;
        if(cold)cold.save(history.get(key));
        else rebuild=true;
        forget(key);
      }
      if(mark.material==='snow')snowCount++;
      history.set(step,mark);
    }
    if(mark.depth[phase]>=d)return result;
    mark.depth[phase]=d;
    last={x,z,force,saturated,waterDepth,slope:load.slope,bank:load.bank,material:mark.material,side:mark.side,pressure:force/area,depth:d};
    mark.relief=undefined;
    changed.add(mark);
    return result;
  }
  function update(x,z,snowMetres=0){
    if(snowMetres>0&&Number.isFinite(snowMetres))fall+=snowMetres;
    // Keep fractional snowfall between frames. Quantise only the
    // cumulative level so repeated redraws cannot change burial.
    const level=Math.floor(fall*2000+1e-8);
    if((snowCount||cold?.snowy||bed.snowy)&&level!==layers)rebuild=true;
    layers=level;
    focus.set(x,z);
    if(!history.size&&!cold?.size&&!bed.size&&!rebuild)return;
    const localReset=rebuild||Math.max(Math.abs(x-chart.x),Math.abs(z-chart.y))>=1;
    const farReset=rebuild||Math.max(Math.abs(x-farChart.x),Math.abs(z-farChart.y))>=2;
    if(!localReset&&!farReset&&!changed.size&&!bed.changed)return;
    if(rebuild){
      cold?.bury(layers);
      bed.bury(layers);
      for(const [key,mark] of history){
        if(mark.material==='snow'&&layers-mark.layers>=Math.max(...mark.depth)*2000)forget(key);
      }
    }
    function refresh(atlas,frame,span,reset,draw){
      if(!reset&&!changed.size&&!bed.changed)return;
      const active=frame.z>0;
      if(reset){
        const resolution=size/span;
        frame.set(Math.round(x*resolution)/resolution,Math.round(z*resolution)/resolution,0);
        if(active)atlas.map.image.data.fill(zero);
        if(cold?.size)cold.visit(frame,span,draw);
      }
      const region=reset?null:atlas.region;
      for(const mark of reset?history.values():changed)draw(mark,region);
      if(bed.size&&(reset||bed.changed)){
        const stride=span/metres;
        const x0=size/2-Math.round(frame.x*size/span),z0=size/2-Math.round(frame.y*size/span);
        const data=atlas.map.image.data;
        bed.visit(frame,span,reset,layers,(i,j,d)=>{
          const u=x0+Math.floor(i/stride),v=z0+Math.floor(j/stride);
          if(u<0||u>=size||v<0||v>=size)return;
          const k=u+size*v,depth=zero+Math.min(223,Math.max(1,Math.round(d/(stride*stride))));
          if(depth<=data[k])return;
          data[k]=depth;
          frame.z=1/span;
          if(region)include(region,u,v);
        });
      }
      if(!region&&(active||frame.z))atlas.reset();
    }
    function burial(mark){return mark.material==='snow'?layers-mark.layers:0;}
    refresh(near,chart,metres,localReset,(mark,box)=>{
      if(stamp(bytes,chart.x,chart.y,mark,burial(mark),box))chart.z=1/metres;
    });
    refresh(far,farChart,farMetres,farReset,(mark,box)=>{
      if(stampFar(far.map.image.data,farChart,mark,burial(mark),bins,box))farChart.z=1/farMetres;
    });
    revision++;
    bed.flush();
    changed.clear();
    rebuild=false;
  }
  // The foot solver samples the identical deformation as the terrain.
  function depthAt(x,z){
    if(!chart.z)return 0;
    const px=(x-chart.x)*scale+size/2-.5,pz=(z-chart.y)*scale+size/2-.5;
    if(px<0||pz<0||px>=size-1||pz>=size-1)return 0;
    const i=Math.floor(px),j=Math.floor(pz),k=i+j*size;
    const u=px-i,v=pz-j;
    const a=bytes[k]*(1-u)+bytes[k+1]*u,b=bytes[k+size]*(1-u)+bytes[k+size+1]*u;
    const radius=Math.max(Math.abs(x-chart.x),Math.abs(z-chart.y))/metres;
    return (a*(1-v)+b*v-zero)*.0005*(1-smooth((radius-.352)/.062));
  }
  return {onLoad,onIndent,snapshot,update,depthAt,get pendingImpacts(){return bed.changed;},get compactedCells(){return bed.size;},uniforms:{prints:{value:near.map},printChart:{value:chart},
    farPrints:{value:far.map},farPrintChart:{value:farChart},printFocus:{value:focus}},
    upload(){near.upload();far.upload();},
    restore(){near.reset();far.reset();},
    get revision(){return revision;},get count(){return history.size+(cold?.size??0);},
    get archivedCount(){return cold?.size??0;},get last(){return last;},
    get cover(){return fall;},dispose(){near.dispose();far.dispose();bed.dispose();cold?.dispose();history.clear();changed.clear();}};
}

export const printGLSL=/* glsl */`
#ifdef TREAD
uniform vec3 printChart;
uniform sampler2D prints;
float sinkAt(vec2 p){
  if(printChart.z==0.)return 0.;
  vec2 q=(p-printChart.xy)*printChart.z;
  return (textureLod(prints,q+.5,0.).r*255.-32.)*.0005*
      (1.-smoothstep(.352,.414,max(abs(q.x),abs(q.y))));
}
#endif
`;

// Fragment only. Both branches see the same lower-resolution chart at
// the edge of TREAD. Both fades follow the walker between atlas updates.
// The distant fade finishes inside the two-metre scrolling margin.
export const farPrintGLSL=/* glsl */`
uniform sampler2D farPrints;
uniform vec3 farPrintChart;
uniform vec2 printFocus;
float printDepth(vec2 p){
  if(farPrintChart.z==0.)return 0.;
  float limit=length(p-printFocus);
  if(limit>=15.8)return 0.;
  #ifdef TREAD
    // Sample the raw local relief inside the one-metre guard. Applying
    // the geometry taper here would make shading jump on a recenter.
    float blend=smoothstep(3.6,4.2,limit),nearby=0.;
    if(blend<1.&&printChart.z>0.){
      vec2 q=.5+(p-printChart.xy)*printChart.z;
      nearby=(textureLod(prints,q,0.).r*255.-32.)*.0005;
      if(blend<=0.)return nearby;
    }
  #endif
  vec2 uv=.5+(p-farPrintChart.xy)*farPrintChart.z;
  float distant=(textureLod(farPrints,uv,0.).r*255.-32.)*.0005;
  distant*=1.-smoothstep(13.,15.8,limit);
  #ifdef TREAD
    if(blend<1.)return mix(nearby,distant,blend);
  #endif
  return distant;
}

// Both eyes sample the displaced bed in world coordinates. Preserve
// the sediment's micro-normal and add the signed relief gradient.
float bedImprint(vec2 p,float cut,inout vec3 normal){
  if(abs(cut)<.0001)return 1.;
  vec2 dx=vec2(12./1024.,0.);
  vec2 slope=vec2(printDepth(p+dx)-printDepth(p-dx),
                  printDepth(p+dx.yx)-printDepth(p-dx.yx))/(2.*dx.x);
  normal=normalize(normal+vec3(slope.x,0.,slope.y)*normal.y);
  // A compacted hollow retains fewer bright loose grains and admits
  // less skylight along its walls. Leave the raised rim illuminated.
  float packing=1.-exp(-88.*max(0.,cut));
  return (1.-.62*packing)*(1.-.24*packing*min(1.,length(slope)));
}
`;
