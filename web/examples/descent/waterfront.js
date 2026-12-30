import * as THREE from 'three';
import {streetFrontage} from '../../presentation/street-plan.js';
import {planetCell} from './planet-cell.js';
import {shopSheet,buildShopfront} from './arcades.js';
import {waterfrontMaterial,finishGLSL,deck as boards,tile,lime,masonry,glass,timber,gravel} from './waterfront-material.js';
import {daylightGLSL} from '../../src/daylight.js';
import {treeAirGLSL,treeAirUniforms} from './landscape-light.js';
import {channel,crossing,lane,laneStart,laneRadius,shopWalk,occupied} from './basin.js';
import {sunMapGLSL} from './sun-map.js';
import {createPlacement,randomStream,chartHeight} from './placement.js';
import {radius,noise} from './site.js';

const span=24,half=1.8;
// Both banks share a fixed 1 km chart cell. Never use the landing seed
// or a filtered array index to address a building.
const seed=13721;
const degrees=180/(radius*Math.PI);
const cell=planetCell({lat:-crossing*degrees,lon:channel(crossing)*degrees},15);
const terraces=[
  // Bank, centre along the river, dwellings, frontage setback, party walls, shops.
  [-1,252,3,7,false],[-1,300,4,10,true],[-1,346,3,8,true,true],
  [-1,395,4,8,false],[-1,449,3,11,true],
  [1,261,4,9,true],[1,311,3,6,false],[1,349,3,10,true,true],
  [1,398,5,9,true],[1,455,3,9,false],
  // Inward-facing rows, with breaks to reach the water.
  [-1,274,2,-7,false],[-1,335,3,-7,true],[-1,397,2,-8,true],
  [1,295,2,-7,true],[1,339,3,-7,false],[1,413,3,-7,true],
];
const plaster=[0xd5b98b,0xc58254,0xe2d5b9,0xadc2bb,0xb58461,0xe1bb78];
const tiles=[0x893e2d,0x545552,0x9a533a,0x693c32,0x465059];
const oak=0x594032,stone=0x766c60,cream=0xeeddb8;

// The lots belong to the river chart. Test the actual four corners,
// including the rotation at each bend, before fitting the foundations
// to the triangles of a particular landing.
export function waterfrontLots(height=chartHeight){
  const lots=[];
  function place(group,plot,side,face,u,v,angle,w,d,rand,annex=false,frontage){
    const c=Math.cos(angle),s=Math.sin(angle);
    const point=(x,z)=>[u+x*s+face*z*c,v+x*c-face*z*s];
    const corners=[[-w,-d],[w,-d],[w,d],[-w,d]].map(([x,z])=>point(x,z));
    const floors=annex?1:rand()<.52?2:1,wall=annex?oak:plaster[Math.floor(rand()*plaster.length)];
    const roof=tiles[Math.floor(rand()*tiles.length)],rise=annex?1.1:1.75+1.35*rand();
    const eave=annex?2.3:2.85*floors+.44*rand();
    const longitudinal=annex||rand()<.45;
    if(corners.some(([a,b])=>!occupied(a,b,1)||Math.abs(a-lane(b,side))<1.88||
        Math.abs(b-crossing)<4||Math.hypot(a+555,b-355)<3))return;
    // Test oriented rectangles on the four separating axes. A pair
    // of party walls may touch, but rotated eaves need a clear gap.
    for(const other of lots){
      const dx=other.u-u,dz=other.v-v;
      if(Math.hypot(dx,dz)>16)continue;
      const margin=group===other.group&&!annex&&!other.annex?-.001:1.05;
      const a=Math.abs(Math.cos(angle-other.angle)),b=Math.abs(Math.sin(angle-other.angle));
      if(Math.abs(dx*s+dz*c)<w+other.w*a+other.d*b+margin&&
         Math.abs(dx*c-dz*s)<d+other.d*a+other.w*b+margin&&
         Math.abs(dx*Math.sin(other.angle)+dz*Math.cos(other.angle))<other.w+w*a+d*b+margin&&
         Math.abs(dx*Math.cos(other.angle)-dz*Math.sin(other.angle))<other.d+d*a+w*b+margin)return;
    }
    const levels=corners.map(([a,b])=>height(a,b));
    const low=Math.min(...levels),high=Math.max(...levels);
    if(!(low>1&&high-low<.95))return;
    const id=`${cell.key}/${seed}/waterfront/1/${group}/${plot}${annex?'/annex':''}`;
    lots.push({id,plot,frontage,u,v,w,d,side,face,point,corners,floors,wall,roof,rise,eave,angle,
      height:eave+rise+.17,annex,group,longitudinal});
  }
  terraces.forEach(([side,centre,count,setback,joined,shops],group)=>{
    const rand=randomStream(seed+group*3571);
    const face=Math.sign(setback)*side;
    const bearing=Math.atan((lane(centre+9,side)-lane(centre-9,side))/18);
    const widths=Array.from({length:count},()=>2.95+1.52*rand());
    // Only the ground floor comes from the street plan. The existing
    // river parcels own their roof heights and garden setbacks.
    const fronts=shops?streetFrontage({seed,index:group,widths:widths.map(w=>2*w)})
      .map(({width,variant,openings})=>({width,variant,openings})):null;
    const gap=joined?0:3.1;
    let offset=-widths.reduce((sum,w)=>sum+w,0)-gap*(count-1)/2;
    for(const [plot,w] of widths.entries()){
      offset+=w;
      const angle=bearing+(joined?0:.46*(rand()-.5));
      const retreat=(joined?1.6:4)*(rand()-.5);
      const v=centre+offset*Math.cos(bearing)-side*retreat*Math.sin(bearing);
      const edge=joined?lane(centre,side)+offset*Math.sin(bearing):lane(v,side);
      const u=edge+side*(setback+retreat*Math.cos(bearing));
      place(group,plot,side,face,u,v,angle,w,3+1.85*rand(),rand,false,fronts?.[plot]);
      offset+=w+gap;
    }
  });
  // Small outbuildings fill only the remaining spaces behind the row.
  const rand=randomStream(8731);
  for(const home of lots.slice()){
    if(home.face!==home.side||rand()<.38)continue;
    const [u,v]=home.point(home.w*(rand()-.5),home.d+3.8);
    place(home.group,home.plot,home.side,home.face,u,v,home.angle+.35*(rand()-.5),1.85+rand(),1.72,rand,true);
  }
  return lots;
}

const vertexShader=treeAirGLSL+/* glsl */`
attribute vec4 pigment;
varying vec3 finish;
varying vec3 site,face,dye,air,scatter;
void main(){
  site=position;
  face=normal;
  dye=pigment.rgb;
  finish=vec3(uv,pigment.a);
  vec3 ray=position-cameraPosition;
  float d=max(.001,length(ray));
  landscapeTransport(ray/d,d,air,scatter);
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}`;
const fragmentShader=daylightGLSL+sunMapGLSL+/* glsl */`
varying vec3 finish;
varying vec3 site,face,dye,air,scatter;
${finishGLSL}
void main(){
  vec3 n=normalize(face)*(gl_FrontFacing?1.:-1.);
  vec3 view=normalize(cameraPosition-site);
  vec3 vis=dayVisibility(site.xz);
  vec2 shade=throughTrees(site+.065*n,.06,.085);
  vis.r*=mix(1.,shade.x,shade.y);
  vec3 radiance=finishSurface(site,finish,dye,n,view,vis)*air+scatter;
  gl_FragColor=vec4(cameraPosition.y<0.?radiance:dayDisplay(radiance),1.);
}`;

// A single mesh for the two quays, houses and crossing. Flat normals
// keep the gables sharp and let both sides of the eaves catch light.
export function createWaterfront(origin,groundAt,sun,treeLight){
  const [,,,X,Y,Z]=origin.basis;
  if(Y<=0||Math.hypot(radius*X+575,radius*Z-355)>1800)return null;
  const {project}=createPlacement(origin),obstacles=[],buildings=[],parcels=[];
  const positions=[],colours=[],coordinates=[],indices=[],colour=new THREE.Color();
  // Keep the metre coordinates of the original workpiece. A new
  // landing changes the projection, never the positions of its joints.
  function vertex(x,y,z,a,b,c){
    const p=[x,y,z];
    p.local=[a,b,c];
    return p;
  }
  function panel(tint,...points){
    const i=positions.length/3;
    colour.setHex(tint);
    let finish=tiles.includes(tint)?tile:plaster.includes(tint)?lime:
      tint===stone||tint===0x998e77?masonry:tint===0x896348?boards:
      tint===0x554f38||tint===0x746952?gravel:
      tint===0x243b46||tint===0x283941||tint===0x749094?glass:timber;
    if(points[0].finish!==undefined)finish=points[0].finish;
    const origin=points[0].local;
    const axis=k=>points[k].local.map((v,j)=>v-origin[j]);
    const length=v=>Math.hypot(...v);
    const unit=v=>{const scale=1/length(v);return v.map(t=>t*scale);};
    const dot=(v,w)=>v[0]*w[0]+v[1]*w[1]+v[2]*w[2];
    let u=axis(1),v=axis(points.length-1);
    // A transverse end cap has no extent along the run of the bridge.
    // It shows solid wood, without board joints or nail heads.
    if(finish===boards&&!u[0]&&!v[0])finish=timber;
    // Grain follows the longer edge of beams and upright posts.
    if(finish===timber&&length(v)>length(u))[u,v]=[v,u];
    u=unit(u);
    const skew=dot(u,v);
    v=unit(v.map((x,j)=>x-skew*u[j]));
    for(const point of points){
      positions.push(...point);
      const q=point.local,gain=point.gain??1;
      if(point.uv)coordinates.push(...point.uv);
      else if(finish===gravel)coordinates.push(q[0],q[2]);
      else if(finish===boards)coordinates.push(Math.abs(v[1])>.9?q[1]:q[2],q[0]);
      else coordinates.push(dot(q,u),dot(q,v));
      colours.push(colour.r*gain,colour.g*gain,colour.b*gain,finish);
    }
    indices.push(i,i+1,i+2);
    if(points.length===4)indices.push(i,i+2,i+3);
  }
  function block(p,tint,l,r,b,t,f,h){
    const a=p(l,b,f),c=p(r,b,f),d=p(r,b,h),e=p(l,b,h);
    const A=p(l,t,f),C=p(r,t,f),D=p(r,t,h),E=p(l,t,h);
    panel(tint,a,c,C,A);panel(tint,c,d,D,C);panel(tint,d,e,E,D);panel(tint,e,a,A,E);
    panel(tint,A,C,D,E);
  }
  function ground(u,v,lift=0){
    const {x,z}=project(u,v);
    return vertex(x,groundAt(x,z)+lift,z,u,0,v);
  }
  // Gravel follows the ground across each lane. Widen it into a
  // forecourt at the crossing and let grass reclaim the ends of the lane.
  function path(section,start,end,width,lift){
    let last;
    for(let i=start;i<=end;i++){
      const radius=width(i),row=[-1,-.72,0,.72,1].map(x=>{
        const offset=x*radius*(1+.14*noise(i*.61,3*x));
        const [u,v]=section(i,offset);
        const point=ground(u,v,lift-.036*Math.abs(x));
        point.gain=1+.36*noise(u*.78,v*.74);
        return point;
      });
      if(last)for(let k=0;k<4;k++){
        const verge=k===0||k===3;
        const tint=verge?0x554f38:0x746952;
        panel(tint,last[k],last[k+1],row[k+1],row[k]);
      }
      last=row;
    }
  }
  for(const side of [-1,1]){
    const start=laneStart(side);
    path((v,x)=>[lane(v,side)+x,v],start,start+266,v=>laneRadius(v,side),.089);
    // Stone paving meets the lane before the first shop. The kerb turns
    // down on both ends and the chart anchors the courses around the bend.
    const {from,to,depth}=shopWalk(side);
    let previous;
    for(let v=from;v<=to;v++){
      const row=[];
      for(let i=0;i<=depth+2;i++){
        const edge=i===0||i===depth+2||v===from||v===to;
        const kerb=i<=2;
        const u=lane(v,side)+side*(kerb?1.18+.16*i:i-2);
        const point=ground(u,v,edge?-.025:kerb?.133:.113);
        point.uv=[1.93*u,1.93*v];
        row.push(point);
        if(previous&&i)panel(kerb?0x998e77:stone,previous[i-1],previous[i],point,row[i-1]);
      }
      previous=row;
    }
    const reach=side*(lane(crossing,side)-channel(crossing));
    path((i,z)=>[channel(crossing)+side*(span+i*(reach-span)/16),crossing+z+.5*Math.sin(Math.PI*i/16)],
      0,16,i=>1.73+.004*i*i,.116);
  }
  function garden(point,w,d){
    // Low walls enclose three sides of the rear garden. Build from
    // short stepped courses so each end remains planted on the slope.
    function wall(ax,az,bx,bz){
      const steps=Math.ceil(Math.hypot(ax-bx,az-bz)/1.4);
      const x=(bx-ax)/steps,z=(bz-az)/steps;
      const scale=.17/Math.hypot(x,z);
      for(let i=0;i<steps;i++){
        const at=(t,o)=>point(ax+x*(i+t)-o*z*scale,az+z*(i+t)+o*x*scale);
        const [px,y,pz]=ground(...at(.5,0));
        const p=(a,b,c)=>{
          const [u,v]=at(a,c),{x,z}=project(u,v);
          return vertex(x,y+b,z,u,b,v);
        };
        block(p,stone,0,1,-.35,.69,-1,1);
        block(p,0x998e77,0,1,.69,.79,-1.16,1.16);
        obstacles.push({x:px,z:pz,radius:.52});
      }
    }
    const edge=w+.35;
    for(const s of [-edge,edge])wall(s,d,s,d+5);
    wall(-edge,d+5,-1,d+5);
    wall(1,d+5,edge,d+5);
  }
  const lots=waterfrontLots(),sheet=shopSheet(lots);
  for(const {id,frontage,face,point,corners,w,d,floors,wall,roof,rise,eave,height,annex,longitudinal,side:bank,group,u,v} of lots){
    const bottom=corners.map(([u,v])=>ground(u,v)[1]);
    const base=Math.max(...bottom)+.12;
    if(!(Math.min(...bottom)>.4&&base-Math.min(...bottom)<1.6))continue;
    const p=(a,y,b)=>{
      const {x,z}=project(...point(a,b));
      return vertex(x,base+y,z,a,y,b);
    };
    const ridge=eave+rise;
    const firstTriangle=indices.length/3,firstObstacle=obstacles.length;
    buildings.push({id,frontage,corners:corners.map(([u,v])=>{
      const {x,z}=project(u,v);
      return [x,z];
    }),base,height});
    block(p,stone,-w,w,Math.min(...bottom)-base-.42,0,-d,d);
    block(p,wall,-w,w,0,eave,-d,d);
    if(frontage){
      const street=(x,y,z)=>p(face*x,y,-d-z);
      buildShopfront({p:street,block,panel,frontage,sheet,step(x,width){
        const [px,,pz]=street(x,0,.4);
        const drop=base-groundAt(px,pz)-.11;
        const count=Math.max(1,Math.ceil(drop/.19));
        for(let i=0;i<count;i++){
          const level=.018-i*Math.max(0,drop)/count;
          block(street,stone,x-width/2,x+width/2,-1.7,level,.085+i*.26,.345+i*.26);
        }
        // Doors are scenery. Stop the walker at the bottom riser, so
        // their feet cannot pass under the steps or inside a closed shop.
        const n=Math.ceil(width/.48);
        for(let i=0;i<n;i++){
          const [sx,,sz]=street(x+width*((i+.5)/n-.5),0,.26*count-.12);
          obstacles.push({x:sx,z:sz,radius:.29});
        }
      }});
    }
    if(!annex&&!frontage){
      // A curved spur joins each threshold to the nearest point of
      // the lane, with a broader patch of gravel at the junction.
      const [x,z]=point(0,-d);
      const length=Math.abs(x-lane(z,bank)),n=Math.ceil(length);
      path((i,b)=>{
        const t=i/n;
        return [x+t*(lane(z,bank)-x),z+b+.36*Math.sin(Math.PI*t)];
      },0,n,i=>.62+.54*(i/n)**2,.099);
      if(!terraces[group][4]&&terraces[group][3]>0&&Math.abs(v-crossing)>15&&
         !lots.some(other=>other.annex&&Math.hypot(other.u-u,other.v-v)<10))
        garden(point,w,d);
    }
    const roofPoint=longitudinal?(x,y,z)=>p(z,y,x):p;
    const breadth=longitudinal?d:w,depth=longitudinal?w:d;
    const attached=terraces[group][4]&&!annex;
    for(const side of [-1,1]){
      const z=side*d;
      const end=side*depth;
      panel(wall,roofPoint(-breadth,eave,end),roofPoint(breadth,eave,end),roofPoint(0,ridge,end));
      // Recessed blue panes with pale frames and timber lintels.
      function front(tint,x,y,a,b,offset){
        const q=z+side*offset;
        panel(tint,p(x-a,y,q),p(x+a,y,q),p(x+a,y+b,q),p(x-a,y+b,q));
      }
      function windowAt(x,y){
        front(cream,x,y,.72,1.39,.045);
        for(const shift of [-.29,.29])front(0x243b46,x+shift,y+.12,.25,1.14,.074);
        front(oak,x,y+1.39,.83,.14,.08);
      }
      if(annex){
        front(0x362b22,0,-.12,1.41,2.2,.04);
        front(0x816146,0,.05,.052,1.94,.075);
      }else{
        for(let j=frontage&&side===-1?1:0;j<floors;j++){
          for(const s of [-1,1])windowAt(.62*s*w,.76+2.95*j);
          if(j)windowAt(0,.76+2.95*j);
          if(!attached)for(const b of [-.5*d,.5*d]){
            const x=side*(w+.04),y=.82+2.95*j;
            panel(0x283941,p(x,y,b-.62),p(x,y,b+.62),p(x,y+1.27,b+.62),p(x,y+1.27,b-.62));
          }
        }
        if(!longitudinal)front(oak,0,eave+.36,.43,.69,.04);
        if(frontage&&side===-1){
          // A string course hides the plaster joint. Louvres break up
          // the deep shadow in each loft opening.
          block(p,oak,-w,w,eave-.066,eave+.06,-d-.087,-d);
          if(!longitudinal)for(let k=0;k<6;k++){
            const y=eave+.39+k*.11;
            block(p,0x886049,-.41,.41,y,y+.073,-d-.103,-d-.038);
          }
        }
        if(!frontage||side!==-1){
          front(cream,0,0,.78,2.38,.05);
          front(0x48342a,0,0,.65,2.24,.08);
          front(0x749094,0,1.25,.42,.71,.105);
          if(side===-1)block(p,stone,-.96,.96,-.55,.025,-d-.48,-d-.01);
        }
      }
      // A shared wall ends at the property's edge. Vary the ridge
      // direction independently of the door's bearing.
      const overhang=attached&&!longitudinal?0:.46;
      const x=side*(breadth+overhang),y=eave-overhang*rise/breadth;
      const f=depth+(attached&&longitudinal?0:.38),q=roofPoint;
      panel(roof,q(0,ridge+.17,-f),q(0,ridge+.17,f),q(x,y+.17,f),q(x,y+.17,-f));
      panel(oak,q(x,y,-f),q(x,y,f),q(x,y+.17,f),q(x,y+.17,-f));
      panel(oak,q(0,ridge,-f),q(0,ridge,f),q(x,y,f),q(x,y,-f));
      for(const b of [-f,f])panel(oak,q(0,ridge,b),q(0,ridge+.17,b),q(x,y+.17,b),q(x,y,b));
    }
    if(!annex){
      block(p,stone,.83,1.53,eave,ridge+.59,.96,1.76);
      block(p,oak,.73,1.63,ridge+.59,ridge+.78,.86,1.86);
    }
    // Discs overlap across the footprint, including the interior: a
    // fresh landing inside a house must also find a safe spawn.
    const nx=Math.ceil(w/1.26),nz=Math.ceil(d/1.26);
    for(let i=0;i<nx;i++)for(let j=0;j<nz;j++){
      const [x,,z]=p((2*i+1-nx)*w/nx,0,(2*j+1-nz)*d/nz);
      obstacles.push({x,z,radius:Math.hypot(w/nx,d/nz)});
    }
    // Exact contiguous emission ownership. No render, collider or source geometry changes.
    parcels.push({id,triangles:[firstTriangle,indices.length/3],obstacles:[firstObstacle,obstacles.length],base});
  }

  // The mesh and the walker use the same piecewise linear arch. Match
  // both landings independently, even on an asymmetric floodplain.
  const centre=project(channel(crossing),crossing);
  const c=Math.cos(centre.turn),s=Math.sin(centre.turn);
  const bridge=(u,y,v)=>vertex(centre.x+c*u-s*v,y,centre.z+s*u+c*v,u,y,v);
  function landing(u){
    const [x,,z]=bridge(u,0,0);
    return groundAt(x,z)+.07;
  }
  const left=landing(-span),right=landing(span);
  const level=u=>left+(right-left)*(.5+u/(2*span))+1.68*(1-(u/span)**2);
  function deck(x,z,normal){
    const dx=x-centre.x,dz=z-centre.z,u=c*dx+s*dz;
    if(Math.abs(u)>span||Math.abs(c*dz-s*dx)>half)return;
    const i=Math.min(span-2,2*Math.floor(u/2)),y=level(i),slope=(level(i+2)-y)/2;
    const top=y+slope*(u-i),edge=Math.max(0,Math.abs(u)-span+1);
    // Even a seven-centimetre kerb stops sufficiently short steps.
    // Blend to the live ground at the approach, including across its width.
    const floor=edge?groundAt(x,z,normal):top;
    if(normal){
      const blend=edge&&normal[1]>0?edge:0;
      const nx=-c*slope*(1-blend)+(blend?blend*normal[0]:0);
      const ny=1-blend+(blend?blend*normal[1]:0);
      const nz=-s*slope*(1-blend)+(blend?blend*normal[2]:0);
      const k=1/Math.hypot(nx,ny,nz);
      normal[0]=nx*k;normal[1]=ny*k;normal[2]=nz*k;
    }
    return top+edge*(floor-top);
  }
  for(let u=-span;u<span;u+=2){
    const a=level(u),b=level(u+2);
    const p=(x,y,z)=>bridge(x,y+a+(b-a)*(x-u)/2,z);
    block(p,0x896348,u,u+2,-.31,0,-half,half);
    panel(oak,p(u,-.31,-half),p(u,-.31,half),p(u+2,-.31,half),p(u+2,-.31,-half));
    for(const z of [-half+.1,half-.1]){
      block(p,oak,u,u+2,.98,1.12,z-.08,z+.08);
      block(p,oak,u,u+2,.44,.53,z-.05,z+.05);
      block(p,oak,u-.08,u+.08,-.32,1.17,z-.08,z+.08);
      if(u===span-2)block(p,oak,span-.08,span+.08,-.32,1.17,z-.08,z+.08);
      if(u%8===0&&Math.abs(u)<span)block(p,stone,u-.44,u+.44,-9,-.27,z-.42,z+.42);
      for(const x of [u,u+1]){
        const [px,,pz]=bridge(x,0,z);
        obstacles.push({x:px,z:pz,radius:.32});
      }
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(coordinates,2));
  geometry.setAttribute('pigment',new THREE.Float32BufferAttribute(colours,4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const cladding=waterfrontMaterial();
  const material=new THREE.ShaderMaterial({vertexShader,fragmentShader,side:THREE.DoubleSide,
    uniforms:{...treeAirUniforms(sun,treeLight),cladding:{value:cladding},shopSheet:{value:sheet.texture}}});
  const mesh=new THREE.Mesh(geometry,material);
  return {mesh,obstacles,deck,buildings,parcels,dispose(){geometry.dispose();material.dispose();cladding.dispose();sheet.texture?.dispose();}};
}
