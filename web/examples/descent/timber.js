import {plantLight,plantWindGLSL} from './plant-light.js';
import {treeAirGLSL,treeAirUniforms} from './landscape-light.js';
import {daylightGLSL} from '../../src/daylight.js';
import {sunMapGLSL} from './sun-map.js';
import {scoreGLSL} from './shoots.js';
import {fallenGLSL,leafShadeGLSL,tonesGLSL} from './leaf-look.js';
import {buildTrunk,startTrunk} from './trunk.js';
import {tile} from './wood.js';
import {boxOf,buildTree,inWood,packedTree,restoreTree,startTree,long,ranges,reach,sprayBytes,under} from './tree-mesh.js';
import {instanceWrites} from './meadow.js';
import {createClearance} from './clearance.js';
import {trunkFoot} from './ground-plan.js';
import * as THREE from 'three';

export {boxOf,buildTree,dress,loadTrees,readTrees} from './tree-mesh.js';

const low=.42;
// To how many metres all sprays of a tree are drawn, family by family.
// From there on there are fewer of them, and larger ones. One of a
// spruce shows its side too, and covers more.
export const full=[18,26,26];
// And which share of them the sun sees.
export const shaded=[.26,.39,.39];
const fewest=.24/26,largest=1/Math.sqrt(fewest*Math.min(...full));
export const each=6;

// Which of the six it is follows from how tall it is, and then from
// chance: the shaders of the far stand say the same.
export const formGLSL=/* glsl */`
  float treeForm(float family,float h,float tint){
    float draw=fract(h*17.23+tint*7.61);
    return ${each}.*family+(h<7.6?0.:h<13.4?1.+floor(draw*2.):3.+floor(draw*3.));
  }
`;
export function treeForm(family,h,tint){
  const v=Math.fround(Math.fround(h*Math.fround(17.23))+Math.fround(tint*Math.fround(7.61)));
  const draw=v-Math.floor(v);
  return each*family+(h<7.6?0:h<13.4?1+Math.floor(draw*2):3+Math.floor(draw*3));
}

export function formOf(data,i){
  const family=Math.round(.5*data[i+11]);
  return treeForm(family,data[i+3],data[i+11]-2*family);
}

// Moss is on what of the bark is damp enough, first in the cracks and
// where it is thick itself. The shape and the picture ask the same.
const mossGLSL=/* glsl */`
  const float moss=3.;
  float mossHolds(float damp,float pile){return smoothstep(.40,.66,damp+1.25*(pile-.42));}
`;
const vertexShader='#ifndef CAST\n'+treeAirGLSL+plantWindGLSL+'\n#endif\n'+/* glsl */`
  #ifdef HULL
    // A stem with its roots: see trunk.js. The bark moves it out as far as
    // it is high there, and what one sees of it lies on that.
    attribute vec4 local,beam,glow,sheet;
    attribute float second;
    uniform highp sampler2DArray relief;
    uniform vec4 bump;
    varying vec4 sheets;
    varying float mixed;
    const float rank=0.;
  #else
  attribute float rank;
  attribute vec4 local,leaf,beam,glow;
  attribute vec2 part;
  #endif
  ${mossGLSL}
  // What there is no room for, tree by tree: see clearance.js.
  uniform highp usampler2D cuts;
  attribute vec4 root,shape,trait,crown;
  // How the ground goes up and down around it, and its roots with that.
  attribute vec2 lie;
  attribute vec3 bend;
  uniform vec3 light;
  uniform vec4 plantDay;
  uniform vec2 box;
  // As far as all of its sprays are drawn, and how many of them cast.
  uniform vec2 drawn;
  #ifdef NEAR
    ${scoreGLSL}
  #endif
  varying vec4 look;
  varying vec3 ray,skin;
  varying vec2 lit;
  varying float opacity,damp;
  varying vec3 tone,transmittance,scatter;
  void main(){
    #ifndef HULL
    if(crown.w>.5){
      uint piece=uint(part.x+.5);
      uint word=texelFetch(cuts,ivec2(int(piece>>5u),int(crown.w+.5)),0).r;
      if(((word>>(piece&31u))&1u)==1u){gl_Position=vec4(0.,0.,2.,1.);return;}
    }
    #endif
    float k=root.w/box.y,kind=floor(local.w*4.+.5);
    vec3 foot=(position-vec3(.5,${under},.5))*box.x;
    vec3 away=local.xyz*${long.toFixed(1)};
    // Fewer sprays, and larger ones, as there are fewer pixels for them.
    float d=distance(root.xyz+vec3(0.,.5*root.w,0.),cameraPosition);
    #ifdef CAST
      float kept=drawn.y;
    #else
      float kept=clamp(drawn.x/max(d,1.),drawn.x*${fewest.toFixed(6)},1.);
    #endif
    float grows=1.;
    if(kind<.5){
      // When all shoots are present, the last whorl is full-sized too.
      // Keep exactly the same upper cut as drawEnd, including in shadows.
      float fade=max(.00001,min(.18*kept,1.2*(1.-kept)));
      grows=inversesqrt(kept)*(1.-smoothstep(kept-fade,kept,POSITION_RANK));
      if(grows<=0.){gl_Position=vec4(0.,0.,2.,1.);return;}
    }
    // Wood thinner than a pixel is drawn as one, and as faint as it is
    // thin: no leaf is seen without what bears it.
    float faint=1.;
    #ifndef CAST
      if(kind>.5){
        // As far as that piece is, and not the tree: a crown is wide.
        vec2 out2=mat2(shape.x,shape.y,-shape.y,shape.x)*foot.xz*sqrt(trait.x)+trait.yz*foot.y;
        float r=length(away)*k,pixel=.0009*distance(root.xyz+vec3(out2.x,foot.y,out2.y)*k,cameraPosition)/projectionMatrix[1][1];
        faint=min(1.,r/pixel);
        grows=1./max(faint,.02);
      }
    #endif
    vec3 at=foot+away*grows;
    // Turned around its stem, and leaning a little.
    float wide=sqrt(trait.x);
    vec2 flat2=mat2(shape.x,shape.y,-shape.y,shape.x)*at.xz*wide;
    float y=at.y/box.y;
    flat2+=trait.yz*y*box.y;
    vec3 p=root.xyz+vec3(flat2.x,at.y,flat2.y)*k;
    #ifdef HULL
      sheets=sheet;mixed=second;
      // Moss grows where it stays damp: on the foot, higher up on one tree
      // than on the next, on what looks up, and on the side to the north.
      vec3 facing=normalize(vec3(shape.x*away.x-shape.y*away.z,away.y,shape.y*away.x+shape.x*away.z));
      float old=fract(root.w*17.3);
      damp=1.02-1.2*max(0.,at.y*k)/(.22+1.15*old*old)+.45*max(0.,facing.y)-.22*facing.z-.45*(1.-old)
        +3.*(textureLod(relief,vec3(sheet.xy*.31+old,moss),5.).r-textureLod(relief,vec3(sheet.xy,moss),9.).r);
      // What is finer than its triangles is left to the pixels.
      float near=1.-smoothstep(3.6,5.4,distance(p,cameraPosition));
      if(near>0.){
        float family=bump.w;
        float up=mix(textureLod(relief,vec3(sheet.xy,family),3.3).r,textureLod(relief,vec3(sheet.zw,family),3.3).r,second)-bump.y;
        vec3 out2=facing;
        // Moss is as thick as it is high.
        float pile=mix(textureLod(relief,vec3(sheet.xy,moss),3.3).r,textureLod(relief,vec3(sheet.zw,moss),3.3).r,second);
        p+=out2*(near*k*mix(up*bump.x,.3*up*bump.x+.010*pile,mossHolds(damp,pile)));
      }
    #endif
    if(kind>1.5){
      vec2 q=flat2*k,s=q*q;
      p.y+=(dot(lie,q)+dot(bend,vec3(s.x+s.y,s.x-s.y,q.x*q.y)))*(1.-smoothstep(.2,1.5,at.y*k));
    }
    // One wind for the wood and what stands on it, or they would part.
    #ifndef CAST
      p.xz+=stemBend(root,p);
    #endif
    // What gets through its own crown from where the sun is.
    vec2 to=vec2(dot(shape.xy,light.xz),dot(vec2(-shape.y,shape.x),light.xz));
    float high=smoothstep(${Math.sin(low).toFixed(3)},.98,light.y);
    vec2 q=to*inversesqrt(max(dot(to,to),1e-6));
    float sum=0.,all=0.;
    for(int i=0;i<6;i++){
      float a=float(i)*1.0471976;
      float w=max(0.,dot(q,vec2(cos(a),sin(a)))-.45);
      w*=w;
      sum+=w*(i<4?beam[i]:glow[i-4]);all+=w;
    }
    float through=mix(sum/max(all,1e-4),glow.z,high);
    float beyond=mix(mix(crown.x,crown.y,smoothstep(.09,.49,y)),crown.z,smoothstep(.49,.91,y));
    lit=vec2(through*beyond,glow.w*(.55+.45*beyond));
    skin=normalize(vec3(shape.x*away.x-shape.y*away.z,away.y,shape.y*away.x+shape.x*away.z)+1e-5);
    ray=p-cameraPosition;
    #ifndef CAST
      float far=max(.001,length(ray));
      landscapeTransport(ray/far,far,transmittance,scatter);
    #endif
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    #ifdef HULL
      look=vec4(0.,0.,kind,y);
    #else
    float run=(leaf.y*65280.+leaf.w*255.)/65535.;
    look=vec4(kind<.5?leaf.x:(leaf.x*65280.+leaf.z*255.)/65535.,kind<.5?run:run*40.,kind,y);
    #endif
    opacity=shape.w*faint;
    #ifdef NEAR
      // Within reach a spray gives way to its own leaves. All its corners
      // ask about the same point.
      if(kind<.5){
        vec2 own=mat2(shape.x,shape.y,-shape.y,shape.x)*foot.xz*wide+trait.yz*foot.y;
        opacity*=shootOpacity(root.xyz+vec3(own.x,foot.y,own.y)*k-cameraPosition,.5*k);
      }
    #endif
    tone=vec3(shape.z,trait.w-2.*floor(.5+.5*trait.w),fract(rank*97.));
  }`.replace('POSITION_RANK','rank');

const fragmentShader='#ifndef CAST\n'+daylightGLSL+'\n#endif\n'+/* glsl */`
  uniform highp sampler2DArray foliar;
  uniform highp sampler2DArray bark;
  #ifdef HULL
    uniform highp sampler2DArray relief;
    uniform vec4 bump;
    uniform vec2 piece;
    varying vec4 sheets;
    varying float mixed;
    ${mossGLSL}
  #endif
  uniform vec3 light;
  uniform vec4 plantDay;
  uniform float family;
  varying vec4 look;
  varying vec3 ray,skin;
  varying vec2 lit;
  varying vec3 tone,transmittance,scatter;
  varying float opacity,damp;
  #ifndef CAST
    ${sunMapGLSL}
  #endif
  ${tonesGLSL}
  ${leafShadeGLSL}
  ${fallenGLSL}
  #ifdef CAST
  void main(){
    if(look.z<.5&&texture(foliar,vec3(look.xy,family)).a<.5)discard;
    gl_FragColor=vec4(1.);
  }
  #else
  // Which way the bark looks there, and what the picture says of it.
  vec3 onBark(vec2 st,vec2 du,vec2 dv,vec3 dp,vec3 dq,vec3 n,vec3 eye,float which,float deep,out vec4 field){
    // Around the stem and up it. On a root that is across and along.
    float det=du.x*dv.y-dv.x*du.y,turn=det<0.?-1.:1.;
    vec3 across=(dp*dv.y-dq*du.y)*turn,along=(dq*du.x-dp*dv.x)*turn;
    across-=n*dot(n,across);along-=n*dot(n,along);
    across*=inversesqrt(max(1e-20,dot(across,across)));along*=inversesqrt(max(1e-20,dot(along,along)));
    #ifdef HULL
      // Within reach of a hand its cracks have a depth: go down along the
      // line of sight until it is in the bark.
      float near=1.-smoothstep(2.2,3.6,length(ray));
      float down=dot(eye,n);
      if(near>0.&&down>.12){
        vec2 slip=-vec2(dot(eye,across),dot(eye,along))/down*deep*near/piece/12.;
        vec2 at=st;
        float level=1.,h=textureGrad(relief,vec3(at,which),du,dv).r,before=h;
        for(int i=0;i<12&&h<level;i++){
          before=h-level;
          level-=1./12.;at+=slip;
          h=textureGrad(relief,vec3(at,which),du,dv).r;
        }
        float over=h-level;
        st=at-slip*clamp(over/max(1e-4,over-min(before,0.)),0.,1.);
      }
    #endif
    field=textureGrad(bark,vec3(st,floor(which+.5)),du,dv);
    vec2 tilt=field.xy*2.-1.;
    return n*sqrt(max(.04,1.-dot(tilt,tilt)))+across*tilt.x+along*tilt.y;
  }
  void main(){
    vec3 eye=-normalize(ray);
    vec3 dp=dFdx(ray),dq=dFdy(ray);
    vec3 c;
    float cover=1.;
    float day=plantDay.w;
    if(look.z>.5){
      // Wood.
      // Its bark, as crates/flora has torn it: .55 by 1.1 metres a picture.
      vec3 n=normalize(skin),face=n;
      #ifdef HULL
        // From both places that it has on the picture, by how much there is
        // of each. Where they meet the higher of the two is on top.
        vec4 field=vec4(0.);
        vec3 look3=vec3(0.);
        vec2 green=vec2(0.);
        float a=1.-mixed,b=mixed;
        if(a>.004&&b>.004){
          a*=.25+texture(relief,vec3(sheets.xy,family)).r;b*=.25+texture(relief,vec3(sheets.zw,family)).r;
          a*=a*a;b*=b*b;
        }
        float all=a+b;a/=all;b/=all;
        for(int i=0;i<2;i++){
          float share=i==0?a:b;
          vec2 st=i==0?sheets.xy:sheets.zw,du=dFdx(st),dv=dFdy(st);
          if(share<.02)continue;
          vec4 one;
          vec3 way=vec3(0.);
          float pile=textureGrad(relief,vec3(st,moss),du,dv).r,held=mossHolds(damp,pile);
          vec4 fluff;
          if(held>0.){
            way=held*onBark(st,du,dv,dp,dq,n,eye,moss,.012,fluff);
            green+=share*held*vec2(fluff.w,1.);
          }
          if(held<1.)way+=(1.-held)*onBark(st,du,dv,dp,dq,n,eye,family,bump.z,one);
          else one=fluff;
          look3+=share*way;
          field+=share*vec4(one.xy,mix(one.z,fluff.z,held),one.w);
        }
        n=normalize(look3);
      #else
        vec4 field;
        vec2 st=vec2(look.x*16.,look.y/1.1);
        n=normalize(onBark(st,dFdx(st),dFdy(st),dp,dq,n,eye,family,0.,field));
      #endif
      float open=field.z,age=field.w;
      vec3 fresh,old;
      woodTones(family,look.w,fresh,old);
      // No two trunks are as old, and none is one colour all over.
      vec3 skinTone=mix(fresh,old,clamp(age+.18*(tone.x-.5),0.,1.))*(.84+.26*tone.x);
      #ifdef HULL
        // Under the moss, and as far as it could still come, algae.
        skinTone=mix(skinTone,skinTone*vec3(.72,.98,.46),smoothstep(-.75,.45,damp)*(.35+.65*open));
        if(green.y>0.)skinTone=mix(skinTone,1.08*fallenColour(2.,green.x/green.y),green.y);
      #endif
      vec2 spots=throughTrees(ray+cameraPosition+face*.04,.14,.10);
      // A crack is in its own shade before the stem is.
      float grazing=smoothstep(.0,.55,dot(face,light)+.9*open-.35);
      float direct=max(0.,dot(n,light))*mix(grazing,1.,open)*mix(lit.x,spots.x,spots.y)*day;
      // The sky is brighter on the side of the sun, also where that does
      // not get through: in the shade it is this that shows a relief.
      float side=dot(n.xz,light.xz)*inversesqrt(max(.02,dot(light.xz,light.xz)));
      // Beside lit grass a lit trunk of a beech is twice as bright, not five
      // times: rough bark sends much of the light into itself.
      c=skinTone*(.56*sunny*direct+(blue*lit.y*(.62+.36*n.y+.34*side)+vec3(.62,.72,.44)*(.16*lit.x*day+.36*lit.y+.07*day)*(1.-.5*n.y))*(.18+.98*open*open));
    }else{
      vec2 st=look.xy;
      vec2 du=dFdx(st),dv=dFdy(st);
      // A leaf is hardly a pixel from thirty metres on. Read finer than
      // the footprint: the samples of the edge average what is left.
      vec4 leaf=textureGrad(foliar,vec3(st,family),du*.42,dv*.42);
      float pixels=max(dot(du,du),dot(dv,dv));
      float blur=smoothstep(.0002,.006,pixels);
      // Subpixel whorls overlap. A single shared MSAA mask across
      // successive cards would let the same samples through every layer.
      float layers=isBeech(family)?min(1.,1.3*leaf.a):leaf.a*(2.-leaf.a);
      cover=mix(smoothstep(.25,.75,leaf.a),layers,blur);
      if(cover*opacity<.06)discard;
      vec3 field=leaf.rgb/max(.004,leaf.a);
      vec3 tx=dp*dv.y-dq*du.y,ty=dq*du.x-dp*dv.x;
      vec3 tangent=tx*inversesqrt(max(dot(tx,tx),1e-20));
      vec3 axis=cross(tangent,ty);
      axis*=inversesqrt(max(dot(axis,axis),1e-20));
      // Two cuts through one twig: that which is seen from its edge leaves
      // the picture to the other.
      if(!isBeech(family)){
        cover*=smoothstep(.06,.42,abs(dot(axis,eye)));
        if(cover*opacity<.06)discard;
      }
      vec2 tilt=(field.xy*2.-1.)*mix(1.,isBeech(family)?.5:.85,blur);
      vec3 n=axis*sqrt(max(.03,1.-dot(tilt,tilt)))+tangent*tilt.x+cross(axis,tangent)*tilt.y;
      if(dot(n,eye)<0.)n=-n;
      float young=smoothstep(.40,.92,field.b),wood=1.-smoothstep(.10,.18,field.b);
      vec2 spots=throughTrees(ray+cameraPosition,.22,0.);
      float sunlit=mix(lit.x,.18*lit.x+.82*spots.x,spots.y);
      c=leafShade(family,young,wood,tone,n,eye,light,day,sunlit,lit,1.-blur)*needleDepth(family,field.b,wood);
    }
    float alpha=opacity*cover;
    if(alpha<.06)discard;
    vec3 hash=fract(floor(gl_FragCoord.xyx)*vec3(.1031,.1030,.0973));
    hash+=dot(hash,hash.yzx+33.33);
    alpha+=(fract((hash.x+hash.y)*hash.z)-.5)*2.*min(.29,min(alpha,1.-alpha))*(look.z>.5&&opacity>.99?0.:1.);
    // Decode the surface only: the light of the air between is
    // independent of what covers it.
    vec3 surface=sRGBTransferEOTF(vec4(plantDay.rgb*shown(c),1.)).rgb;
    gl_FragColor=vec4(dayDisplay(surface*transmittance+scatter),alpha);
  }
  #endif`;

const stride=16,own=21;

// The picture atlas, the active site and a site being prepared all use
// the same immutable trees. Keep their packed vertices with that library.
const libraries=new WeakMap();
function library(trees){
  if(!libraries.has(trees))libraries.set(trees,[]);
  return libraries.get(trees);
}
export function treeShape(trees,form,level){
  return library(trees)[form*ranges.length+level]??=buildTree(trees[form],level);
}

// Only prepare levels that would otherwise be built synchronously on
// descent. Level 1 already serves the atlas. Level 0 is incremental.
export function missingShapes(trees){
  const shapes=library(trees),jobs=[];
  for(const level of [3,2])for(let form=0;form<trees.length;form++){
    if(!shapes[form*ranges.length+level])jobs.push([form,level]);
  }
  return jobs;
}

export function prepareShape(tree,form,level){
  const source=buildTree(tree,level);
  return {form,level,mesh:packedTree(source),runs:profile(source,tree),
    bound:level===3?shadowBound(source,tree):null};
}

export function primeShape(trees,{form,level,mesh,runs,bound}){
  // The walker may have arrived before the worker, or another site
  // may already share these vertices. Keep the existing identity.
  const shapes=library(trees),slot=form*ranges.length+level;
  if(shapes[slot])return;
  const source=shapes[slot]=restoreTree(mesh);
  profiles.set(source,runs);
  if(bound)shadowBounds.set(source,bound);
}

// Disposing a Three geometry deletes its attribute buffers, even if a
// second scene still uses them. Give each site its own GPU handles over
// the same typed arrays. Keep position and rank interleaved as built.
function siteShape(source){
  const attributes={},streams=new Map();
  const plain=a=>new THREE.BufferAttribute(a.array,a.itemSize,a.normalized);
  for(const [name,a] of Object.entries(source.attributes)){
    if(a.isInterleavedBufferAttribute){
      if(!streams.has(a.data))streams.set(a.data,new THREE.InterleavedBuffer(a.data.array,a.data.stride));
      attributes[name]=new THREE.InterleavedBufferAttribute(streams.get(a.data),a.itemSize,a.offset,a.normalized);
    }else attributes[name]=plain(a);
  }
  return {index:plain(source.index),attributes};
}

// The index starts with every piece of wood, then whole sprays in
// ascending rank. Never send a triangle whose three vertices would all
// take the zero-growth exit. Keep a guard for normalized USHORT ranks.
function drawEnd(source,kept){
  const indices=source.index.array,rank=source.attributes.rank;
  let lo=source.userData.wood/3,hi=indices.length/3;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(rank.getX(indices[3*mid])<=kept+.0001)lo=mid+1;
    else hi=mid;
  }
  return lo*3;
}

// A walker looking at the ground often sees only the trunk. The mesh
// already has four contiguous runs: trunk, branches, twigs, sprays.
// Measure them once in packed coordinates so a whole invisible suffix
// can be dropped without reordering triangles or changing the mesh.
const profiles=new WeakMap();
function profile(source,tree){
  if(profiles.has(source))return profiles.get(source);
  const {trunkEnd,branchEnd,wood}=source.userData;
  const {position,local}=source.attributes,foot=position.array,offset=local.array;
  const runs=[];
  let first=0;
  for(const end of [trunkEnd,branchEnd,wood,source.index.count]){
    if(end===first)continue;
    // Each run starts with its first ring or quad, never joined to
    // the previous run.
    const spray=first===wood,scale=long/32767*(spray?largest:1);
    const stop=end===source.index.count?position.count:source.index.array[end];
    let low=Infinity,high=-Infinity,r2=0;
    for(let i=source.index.array[first]*4;i<4*stop;i+=4){
      const x=Math.abs(foot[i]/65535-.5)*tree.size+Math.abs(offset[i])*scale;
      const y=(foot[i+1]/65535-under)*tree.size,dy=Math.abs(offset[i+1])*scale;
      const z=Math.abs(foot[i+2]/65535-.5)*tree.size+Math.abs(offset[i+2])*scale;
      low=Math.min(low,y-dy);
      high=Math.max(high,y+dy);
      r2=Math.max(r2,x*x+z*z);
    }
    // On a slope the roots go up and down with it.
    if(!first){const steep=.7*tree.foot.skins[0].size;low-=steep;high+=steep;}
    runs.push({low:low/tree.height,high:high/tree.height,radius:Math.sqrt(r2)/tree.height,end,spray});
    first=end;
  }
  profiles.set(source,runs);
  return runs;
}

// Apply the instance's rotation/scale and lean to each cylinder. The
// extra radius of sub-pixel wood is bounded by one shader pixel. Add
// the full horizontal gust at the highest vertex and a rounding guard.
function visibleEnd(runs,data,i,frustum,pixel){
  const x=data[i],y=data[i+1],z=data[i+2],h=data[i+3];
  const wide=Math.sqrt(data[i+8]*(data[i+4]**2+data[i+5]**2));
  for(let j=runs.length-1;j>=0;j--){
    const run=runs[j],pad=run.spray?0:pixel;
    const low=h*run.low-pad,high=h*run.high+pad;
    const radius=wide*(h*run.radius+pad)+.063*h*THREE.MathUtils.clamp(high/h,0,1)**2;
    let outside=false;
    for(const {normal:n,constant} of frustum.planes){
      const rise=n.y+n.x*data[i+9]+n.z*data[i+10];
      if(n.x*x+n.y*y+n.z*z+constant+rise*(rise<0?low:high)
        +radius*Math.sqrt(n.x*n.x+n.z*n.z)<-.015){outside=true;break;}
    }
    if(!outside)return run.end;
  }
  return 0;
}

// Cylinder around the shadow mesh, including the shader's maximum
// expansion of a spray. CAST has neither wind nor wood thickening.
const shadowBounds=new WeakMap();
function shadowBound(source,tree){
  if(shadowBounds.has(source))return shadowBounds.get(source);
  const {position,local}=source.attributes;
  let radius=0,vertical=0;
  for(let i=0;i<position.count;i++){
    const scale=long*(local.getW(i)<.125?1.01/Math.sqrt(shaded[tree.family]):1);
    const x=Math.abs(position.getX(i)-.5)*tree.size+Math.abs(local.getX(i))*scale;
    const z=Math.abs(position.getZ(i)-.5)*tree.size+Math.abs(local.getZ(i))*scale;
    radius=Math.max(radius,x*x+z*z);
    vertical=Math.max(vertical,Math.abs((position.getY(i)-under)*tree.size-.5*tree.height)+Math.abs(local.getY(i))*scale);
  }
  const bound={radius:Math.sqrt(radius)/tree.height,vertical:vertical/tree.height};
  shadowBounds.set(source,bound);
  return bound;
}

// What `add` gets is one record of the forest: the same that its other
// batches read.
export function createTimber(trees,{sun,air,foliar,bark,relief,shadows,near,around}){
  const group=new THREE.Group(),day=plantLight(sun),batches=[];
  const shared={plantWind:{value:new THREE.Vector4()},...treeAirUniforms(sun,air),light:{value:sun},plantDay:day,foliar:{value:foliar},bark:{value:bark},relief:{value:relief},cuts:{value:null},...shadows,...near};
  const shapes=library(trees),local=[],casters=[],shades=new THREE.Group();
  const shape=(form,level)=>local[form*ranges.length+level]??=siteShape(treeShape(trees,form,level));
  // The nearest is made of half a million triangles. In flight it is made
  // a little with each image, and the next one stands there until then.
  let patient=false,growing=false,before=0;
  // The stems have a mesh of their own, up to where a tree is of the last
  // level: a fine one within reach of the eye, and a plain one.
  const hulls=shapes.hulls??=[],trunks=[],localHulls=[];
  const pending=new Map();
  function ready(form){
    if(!patient||shapes[form*ranges.length])return true;
    if(!pending.has(form))pending.set(form,startTree(trees[form],0));
    return false;
  }
  function readyHull(form){
    if(!patient||hulls[2*form])return true;
    if(!pending.has(~form))pending.set(~form,startTrunk(trees[form],true));
    return false;
  }
  function work(){
    // Three milliseconds, and more where images are slow anyway.
    const now=performance.now(),until=now+3+Math.min(40,.06*(now-before));
    before=now;
    growing=pending.size>0;
    for(const [form,job] of pending){
      const [made,slot]=form<0?[hulls,2*~form]:[shapes,form*ranges.length];
      if(made[slot]){pending.delete(form);continue;}
      let step;
      do step=job.next();while(!step.done&&performance.now()<until);
      if(!step.done)return;
      made[slot]??=step.value;
      pending.delete(form);
    }
  }
  const capacity=[128,256,384,768];
  function batch(form,level,cast=false,hull=false){
    const tree=trees[form],most=cast?512:hull?level?512:32:capacity[level],slot=2*form+level;
    // The two uses of a tree share its vertices, never its instances.
    const geometry=new THREE.InstancedBufferGeometry(),source=hull?hulls[slot]??=buildTrunk(tree,!level):treeShape(trees,form,level);
    const from=hull?localHulls[slot]??=siteShape(source):shape(form,level);
    geometry.setIndex(from.index);
    if(cast)geometry.setDrawRange(0,drawEnd(source,shaded[tree.family]));
    for(const [name,attribute] of Object.entries(from.attributes))geometry.setAttribute(name,attribute);
    const buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(own*most),own,1);
    buffer.setUsage(THREE.DynamicDrawUsage);
    ['root','shape','trait','crown'].forEach((name,i)=>geometry.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,4,4*i)));
    geometry.setAttribute('lie',new THREE.InterleavedBufferAttribute(buffer,2,stride));
    geometry.setAttribute('bend',new THREE.InterleavedBufferAttribute(buffer,3,stride+2));
    // What stands in the middle of its crown sees a tree of the second
    // level too, and its leaves one by one: see `reach`.
    const material=new THREE.ShaderMaterial({vertexShader,fragmentShader,defines:{...(cast?{CAST:1}:level>1?{}:{NEAR:1}),...(hull?{HULL:1}:{})},side:THREE.DoubleSide,alphaToCoverage:!cast,
      uniforms:{...shared,drawn:{value:new THREE.Vector2(full[tree.family],shaded[tree.family])},...(hull?bumps(tree,source):{}),box:{value:new THREE.Vector2(tree.size,tree.height)},family:{value:tree.family}}});
    if(cast)for(const name of Object.keys(shadows??{}))delete material.uniforms[name];
    const mesh=new THREE.Mesh(geometry,material);
    mesh.frustumCulled=mesh.visible=false;
    (cast?shades:group).add(mesh);
    return {mesh,buffer,geometry,material,source,form,level,hull,skipped:0,end:0,nearest:Infinity,bound:cast?shadowBound(source,tree):null,count:0,capacity:most,slots:new Array(most),writes:instanceWrites(buffer)};
  }
  // How far the bark moves a stem out, what of that is its middle, how deep
  // it is for the eye, and how much of the stem a picture of it covers.
  function bumps({family},{userData:{fine}}){
    const {deep,mean}=trees.wood.bark,own=deep[family]/fine;
    return {bump:{value:new THREE.Vector4(own,mean[family],.75*own,family)},piece:{value:new THREE.Vector2(...tile).divideScalar(fine)}};
  }
  // The stem of one that `add` has taken.
  const bounds=[{end:1,spray:false}];
  function addTrunk(id,data,i,form,opacity,eye,frustum,pixel){
    const beside=!eye||Math.hypot(eye.x-data[i],eye.z-data[i+2])<6.2&&eye.y-data[i+1]<9;
    const level=beside&&readyHull(form)?0:1,b=trunks[2*form+level]??=batch(form,level,false,true);
    if(b.count>=b.capacity)return;
    if(frustum){
      const {reach,low,high}=b.source.userData,h=trees[form].height,steep=.7*reach;
      Object.assign(bounds[0],{low:(low-steep)/h,high:(high+.1)/h,radius:(reach+.05)/h});
      if(!visibleEnd(bounds,data,i,frustum,pixel))return;
    }
    put(b,id,data,i,opacity);
  }
  const close=new Map();
  // The same place for each spray as the vertex shader gives it, in the
  // format of shoots.js.
  function stand(tree,data,i,cut){
    const v=new DataView(tree.spray.buffer,tree.spray.byteOffset,tree.spray.byteLength),out=new Float32Array(16*tree.sprays);
    const k=data[i+3]/tree.height,c=data[i+4],s=data[i+5],wide=Math.sqrt(data[i+8]),family=Math.round(.5*data[i+11]);
    const bark=inWood(tree);
    let many=0;
    for(let n=0;n<tree.sprays;n++){
      const o=n*sprayBytes,t=16*many,axis=v.getUint16(o+24,true);
      if(cut&&cut[axis>>5]>>>(axis&31)&1)continue;
      many++;
      const x=(v.getUint16(o,true)/65535-.5)*tree.size*wide,y=(v.getUint16(o+2,true)/65535-under)*tree.size,z=(v.getUint16(o+4,true)/65535-.5)*tree.size*wide;
      out[t]=data[i]+k*(c*x-s*z+data[i+9]*y);
      out[t+1]=data[i+1]+k*y;
      out[t+2]=data[i+2]+k*(s*x+c*z+data[i+10]*y);
      out[t+3]=1;
      const l=v.getUint8(o+11)/255*reach,beyond=v.getUint8(o+6)/255*reach;
      for(const [at,to] of [[8,4],[12,8]]){
        const a=v.getInt8(o+at)*wide,b=v.getInt8(o+at+1),d=v.getInt8(o+at+2)*wide;
        const n=k/Math.max(1,Math.hypot(v.getInt8(o+at),b,v.getInt8(o+at+2)));
        out[t+to]=n*(c*a-s*d);out[t+to+1]=n*b;out[t+to+2]=n*(s*a+c*d);
      }
      // Which part of the twig it is: from there, to there.
      out[t+7]=beyond+l;
      out[t+11]=beyond||-1;
      out[t+12]=data[i+6];
      out[t+13]=data[i+11]-2*family;
      const rank=n/tree.sprays*97;
      out[t+14]=rank-Math.floor(rank);
      // The open sky as half of what is over a whole number, and that is how
      // much of the stretch is in the wood of its bearer, in two millimetres.
      out[t+15]=Math.ceil(500*bark[n])+.5*tree.spray[o+23]/255;
    }
    // A shoot with score < 9 must be within this distance on every
    // axis. Each eye cell sees its own slab and both neighbours. Keep
    // the original order in the bits so ties at the budget cut replay.
    const span=Math.fround(.5*k),cell=Math.sqrt(9*Math.max(.15,span));
    const axes=[new Map(),new Map(),new Map()];
    for(let axis=0;axis<3;axis++){
      const slabs=axes[axis];
      for(let j=0;j<many;j++){
        const at=Math.floor(out[16*j+axis]/cell);
        for(let i=at-1;i<=at+1;i++){
          let mask=slabs.get(i);
          if(!mask)slabs.set(i,mask=new Uint32Array(Math.ceil(many/32)));
          mask[j>>>5]|=1<<(j&31);
        }
      }
    }
    return {out,axes,cell,span};
  }

  // Which row of `cuts` a tree has: 0 when nothing of it is cut.
  const words=Math.ceil(Math.max(...trees.map(t=>t.axes))/32),rows=512;
  const cuts=new THREE.DataTexture(new Uint32Array(words*rows),words,rows,THREE.RedIntegerFormat,THREE.UnsignedIntType);
  cuts.internalFormat='R32UI';
  cuts.needsUpdate=true;
  shared.cuts.value=cuts;
  const primed=new Map(),known=new Map(),holds=new Array(rows).fill(null);
  const clear=around?createClearance(trees,{height:around.height,
    find:(x,z,r,visit)=>around.find(x,z,r,(data,i)=>visit(data,i,formOf(data,i)))}):null;
  let turn=1,frame=0;
  // The ground that its roots lie on: how steep it is and how it bends,
  // from sixteen places as far out as they go. Where it falls away from
  // that, all of them go down: no root ends in the air.
  const flat=new Float32Array(own-stride);
  function lies(data,i){
    if(!around?.height)return flat;
    const [x,y,z]=[data[i],data[i+1],data[i+2]],{reach}=trunkFoot(data,i,formOf(data,i)),out=new Float32Array(own-stride);
    const whole=new Float64Array(out.length),probes=[];
    for(let k=0;k<16;k++){
      const a=Math.PI/4*(k>>1),r=reach*(k&1?.9:.5),u=r*Math.cos(a),v=r*Math.sin(a),up=around.height(x+u,z+v)-y;
      const form=[u,v,u*u+v*v,u*u-v*v,u*v];
      form.forEach((f,j)=>{out[j]+=f*up;whole[j]+=f*f;});
      probes.push([form,up]);
    }
    for(let j=0;j<out.length;j++)out[j]/=whole[j];
    out[2]-=Math.max(0,...probes.map(([form,up])=>(form.reduce((sum,f,j)=>sum+f*out[j],-up)-.01)/form[2]));
    return out;
  }
  function room(id,data,i){
    let tree=known.get(id);
    if(!tree){
      if(known.size>4096)for(const [old,{row}] of known)if(!row){known.delete(old);if(known.size<3000)break;}
      // null is a completed solve with no cuts. A missing result (e.g.
      // a teleport or disabled workers) still runs the identical solver.
      const bits=primed.has(id)?primed.get(id):clear?.(data,i,formOf(data,i))??null;
      primed.delete(id);
      known.set(id,tree={bits,row:0,frame:0,lie:lies(data,i)});
    }
    if(!tree.bits)return tree;
    if(!tree.row){
      // The first row that no tree of this image has.
      for(let n=0;n<rows;n++,turn=turn%(rows-1)+1){
        const other=holds[turn];
        if(other&&other.frame>=frame-1)continue;
        if(other)other.row=0;
        holds[tree.row=turn]=tree;
        cuts.image.data.fill(0,turn*words,(turn+1)*words);
        cuts.image.data.set(tree.bits,turn*words);
        cuts.needsUpdate=true;
        break;
      }
    }
    tree.frame=frame;
    return tree;
  }
  function put(b,id,data,i,opacity){
    if(b.count>=b.capacity)return false;
    const slot=b.count++,o=own*slot,target=b.buffer.array;
    // A cut row may be recycled while the tree is hidden. Refresh its
    // lease on every visit, even for an otherwise unchanged shadow.
    const {row,lie}=room(id,data,i);
    if(b.slots[slot]!==id){
      b.slots[slot]=id;
      for(let j=0;j<stride;j++)target[o+j]=data[i+j];
      target[o+7]=opacity;
      target[o+15]=row;
      target.set(lie,o+stride);
      b.writes.mark(o,o+own);
    }else{
      if(target[o+7]!==Math.fround(opacity)){
        target[o+7]=opacity;
        b.writes.mark(o+7,o+8);
      }
      if(target[o+15]!==row){
        target[o+15]=row;
        b.writes.mark(o+15,o+16);
      }
    }
    return true;
  }
  function publish(list){
    for(const b of list)if(b){
      b.mesh.visible=b.count>0;
      b.geometry.instanceCount=b.count;
      if(b.count&&!b.bound&&!b.hull){
        const all=full[trees[b.form].family],kept=Math.max(fewest*all,all/Math.max(1,b.nearest));
        const end=kept>=1?b.end:Math.min(b.end,drawEnd(b.source,kept));
        // The stem comes first in it. Nearer than the last level it has a
        // mesh of its own.
        const from=b.level<ranges.length-1?b.source.userData.trunkEnd:0;
        b.geometry.setDrawRange(from,Math.max(0,end-from));
        b.mesh.visible=end>from;
        b.end=0;
      }
      b.skipped=0;
      b.nearest=Infinity;
      b.writes.publish();
      b.count=0;
    }
  }
  // Compiled ahead of the first tree that is met.
  batches[0]=batch(0,0);batches[1]=batch(0,1);batches[2]=batch(0,2);casters[0]=batch(0,3,true);trunks[1]=batch(0,1,false,true);
  const samples=[batches[0],batches[1],casters[0],trunks[1],batches[2]].map(b=>b.mesh);
  return {group,shades,samples,
    // What of a tree there is no room for, one bit for each axis.
    prime(id,bits){if(!known.has(id))primed.set(id,bits);},
    cut:(id,data,i)=>room(id,data,i).bits,
    add(id,data,i,distance,opacity,eye,frustum,focal){
      let level=0;
      while(distance>ranges[level])level++;
      const form=formOf(data,i);
      if(!level&&!ready(form))level=1;
      const b=batches[form*ranges.length+level]??=batch(form,level);
      // The shader measures from half height without observer LOD bias.
      const d=eye?Math.sqrt((eye.x-data[i])**2+(eye.y-data[i+1]-.5*data[i+3])**2+(eye.z-data[i+2])**2):0;
      if(b.count+b.skipped>=b.capacity)return false;
      const end=frustum?visibleEnd(profile(b.source,trees[form]),data,i,frustum,.00091*(d+data[i+3])/focal):b.source.index.count;
      if(!end){
        // Reserve the same LOD slot without uploading a hidden instance.
        // Nearby shoot selection still runs independently.
        b.skipped++;
        return true;
      }
      b.end=Math.max(b.end,end);
      b.nearest=Math.min(b.nearest,d);
      if(level<ranges.length-1)addTrunk(id,data,i,form,opacity,eye,frustum,.00091*(d+data[i+3])/(focal??1));
      return put(b,id,data,i,opacity);
    },
    // The wind of the place, for those that are made later too.
    blow(wind){
      shared.plantWind=wind;
      for(const b of [...batches,...trunks])if(b)b.material.uniforms.plantWind=wind;
    },
    set patient(v){patient=v;},
    // Another image is worth drawing, even if nothing moves.
    get growing(){return growing;},
    finish(){publish(batches);publish(trunks);work();group.visible=true;frame++;},
    // The leaves of the sprays within reach of `eye`, one by one.
    reach(id,data,i,eye,batches){
      let near=close.get(id);
      if(!near){
        if(close.size>=24)close.delete(close.keys().next().value);
        close.set(id,near=stand(trees[formOf(data,i)],data,i,room(id,data,i).bits));
      }
      const {out,axes,cell,span}=near;
      const x=axes[0].get(Math.floor(eye.x/cell));
      const y=axes[1].get(Math.floor(eye.y/cell));
      const z=axes[2].get(Math.floor(eye.z/cell));
      if(!x||!y||!z)return;
      const family=Math.round(.5*data[i+11]);
      for(let j=0;j<x.length;j++)for(let m=x[j]&y[j]&z[j];m;m&=m-1){
        const k=16*(32*j+31-Math.clz32(m&-m));
        const score=batches.score(eye,out[k],out[k+1],out[k+2],span);
        if(score<9)batches.collect(out,k,family,score);
      }
    },
    cast(id,data,i,offset,reach){
      const form=formOf(data,i),b=casters[form]??=batch(form,3,true);
      // throughTrees has zero weight beyond .98 of the map radius.
      // Keep the entire radius for PCF taps and the snapped texel grid.
      if(offset>reach){
        const {radius,vertical}=b.bound;
        const wide=radius*Math.sqrt(data[i+8])*Math.hypot(data[i+4],data[i+5]);
        const lean=(.5+vertical)*Math.hypot(data[i+9],data[i+10]);
        if(offset>reach+data[i+3]*Math.hypot(wide+lean,vertical)+.01){
          // No vertex can reach a receiver. Do not solve branch
          // collisions or rent a cut row for a rejected shadow.
          return;
        }
      }
      put(b,id,data,i,1);
    },
    castEnd(){publish(casters);},
    dispose(){cuts.dispose();for(const b of [...batches,...casters,...trunks])if(b){b.geometry.dispose();b.material.dispose();}}};
}
