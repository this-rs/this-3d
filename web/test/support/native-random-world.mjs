// Worlds drawn at random for the two readers: actors that walk and jump among
// steps, ramps, walls, roofs, lifts and loose bodies, on a flat ground, a
// terrain or a surface; and queries of every kind, asked of every family.
import {randomOf} from './convex-certificate.mjs';

const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const corners=(x,y,z)=>[...Array(8).keys()].map(i=>[i&1?x:-x,i&2?y:-y,i&4?z:-z]);
const FACES=[0,4,6,0,6,2,1,3,7,1,7,5,0,1,5,0,5,4,2,6,7,2,7,3,0,2,3,0,3,1,4,5,7,4,7,6];

/** `queries` of each kind of call, spread over the run. */
export function randomWorld(seed,{ticks=240,actors:people=1+seed%4,things=14,queries=0,walks=true}={}){
  const r=randomOf(seed), u=(a,b)=>a+(b-a)*r(), whole=(a,b)=>a+Math.floor(r()*(b-a+1)), pick=list=>list[Math.floor(r()*list.length)];
  const direction=()=>{const z=u(-1,1), a=u(0,2*Math.PI), s=Math.sqrt(1-z*z);return [s*Math.cos(a),z,s*Math.sin(a)];};
  const rotation=()=>{const q=[u(-1,1),u(-1,1),u(-1,1),u(-1,1)], n=Math.hypot(...q);return n>.1?q.map(v=>v/n):[0,0,0,1];};
  const nodes=[], bodies=[], actors=[], paths=[], surfaces=[], intents=[], simulation={actors,bodies,paths};
  const node=(id,position,extra={})=>nodes.push({id,position,primitive:{kind:'box',width:1,height:1,depth:1},...extra});
  for(let i=0;i<people;i++){
    const id='walker'+i;
    node(id,[u(-3,3),u(0,1),u(-3,3)]);
    const limbs=[{id:'head',shape:{kind:'sphere',radius:.16},position:[0,.45,0]},{id:'arm',shape:{kind:'capsule',radius:.06,halfHeight:.25},position:[.4,.1,0],rotation:rotation()},{id:'foot',shape:box(.1,.05,.15),position:[0,-.5,.1]}];
    actors.push({id,radius:pick([.35,.2,.5]),halfHeight:pick([.2,.4,.02]),speed:u(1,6),...(r()<.7?{jumpSpeed:u(2,6)}:{}),...(r()<.3?{spawnJitter:.5}:{}),...(r()<.6?{limbs}:{})});
    if(walks)for(let tick=0;tick<ticks;){
      const span=Math.min(ticks-tick,whole(10,60)), angle=u(0,2*Math.PI), pace=pick([1,1,.5,0]);
      intents.push({actor:id,tick,ticks:span,move:[Math.cos(angle)*pace,Math.sin(angle)*pace],...(r()<.3?{jump:true}:{})});
      tick+=span;
    }
  }
  for(let i=0;i<things;i++){
    const id='thing'+String(i).padStart(3,'0'), kind=pick(['step','ramp','wall','ball','lift','crate','pillar','roof','hull','pair']), x=u(-6,6), z=u(-6,6), yaw=u(0,90);
    const layer=r()<.2?{collisionGroups:[whole(0,3),pick([0xffff,1,2,0])]}:{};
    const fixed=(position,shape,turn=[0,yaw,0])=>{node(id,position,{rotation:turn});bodies.push({id,mode:'fixed',shape,...layer});};
    const loose=(position,shape)=>{node(id,position,{rotation:[0,yaw,0]});bodies.push({id,mode:'dynamic',shape,...layer});};
    if(kind==='step'){const h=u(.02,.4);fixed([x,h/2,z],box(u(.3,1.5),h/2,u(.3,1.5)));}
    if(kind==='ramp')fixed([x,u(-.3,.5),z],box(1.5,.1,1.5),[u(-50,50),yaw,0]);
    if(kind==='wall')fixed([x,1,z],box(u(1,4),1,.1));
    if(kind==='roof')fixed([x,u(1,2.2),z],box(1,.05,1),[u(-10,10),yaw,0]);
    if(kind==='pillar')fixed([x,.5,z],{kind:pick(['cylinder','capsule']),radius:.4,halfHeight:.5});
    if(kind==='hull')fixed([x,.3,z],{kind:'convexHull',points:corners(.5,.3,.4).map(p=>p.map(v=>v+u(-.1,.1)))});
    if(kind==='pair')fixed([x,.6,z],{kind:'compound',parts:[{shape:box(.2,.6,.2),position:[-.6,0,0]},{shape:{kind:'sphere',radius:.3},position:[.6,.3,0],rotation:rotation()}]});
    if(kind==='ball')loose([x,1.5,z],{kind:'sphere',radius:u(.2,.5)});
    if(kind==='crate')loose([x,u(.5,2),z],box(.3,.3,.3));
    if(kind==='lift'){
      const position=[x,.1,z];
      node(id,position,{rotation:[0,yaw,0]});bodies.push({id,mode:'kinematic',shape:box(1,.1,1)});
      paths.push({id,keys:[{tick:0,position},{tick:80,position:[x+u(-2,2),.1+u(0,1.5),z+u(-2,2)]},{tick:200,position}]});
    }
  }
  const land=pick(['flat','hills','terrain','sheet']), side=12;
  const grid=(size,height)=>{
    const vertices=[], triangles=[];
    for(let i=0;i<=side;i++)for(let j=0;j<=side;j++)vertices.push((i/side-.5)*size,height(),(j/side-.5)*size);
    for(let i=0;i<side;i++)for(let j=0;j<side;j++){const a=i*(side+1)+j, b=a+side+1;triangles.push(a,a+1,b,a+1,b+1,b);}
    return {vertices,triangles};
  };
  if(land==='terrain')simulation.terrain=grid(24,()=>u(-.2,.1));
  if(land==='hills'||land==='sheet'){
    surfaces.push(land==='hills'?{id:'land',kind:'heights',heights:Array.from({length:(side+1)**2},()=>u(0,.25)),cells:[side,side],size:[14,14]}:{id:'land',kind:'mesh',...grid(14,()=>u(0,.25))});
    simulation.surfaces=surfaces;
    node('land',[0,-.2,0]);bodies.push({id:'land',mode:'fixed',shape:{kind:'surface',surface:'land'}});
  }
  const fixture={format:'this-3d.native-conformance/1',ticks,world:{format:'this.world/1',seed,scene:{version:'2',nodes},simulation},intents};
  // --- Queries.
  const place=()=>[u(-6,6),u(-.3,2.2),u(-6,6)], bodyIds=bodies.map(({id})=>id), actorIds=actors.map(({id})=>id);
  const filters=()=>{
    const out={};
    if(r()<.2)out.mode=pick(['fixed','dynamic','kinematic']);
    if(r()<.2)out.excludeBodyIds=[pick(bodyIds)];
    if(r()<.3)out.collisionGroups=[whole(0,3),pick([0xffff,1,2,3])];
    if(r()<.75){
      out.targets=['bodies','actors','limbs','terrain'].filter(()=>r()<.6);
      if(!out.targets.length)out.targets=['terrain'];
      if(actorIds.length&&r()<.2)out.excludeActorIds=[pick(actorIds)];
      const posed=actors.filter(({limbs})=>limbs);
      if(posed.length&&out.targets.includes('limbs')&&r()<.5)out.limbPoses={[pick(posed).id]:{arm:{position:[u(-1,1),u(-1,1),u(-1,1)],rotation:rotation()}}};
    }
    return out;
  };
  const size=()=>u(.05,.8), volume=()=>pick([
    ()=>({kind:'sphere',radius:size()}),()=>box(size(),size(),size()),()=>({kind:'capsule',radius:size(),halfHeight:size()}),()=>({kind:'cylinder',radius:size(),halfHeight:size()}),
    ()=>({kind:'convexHull',points:corners(size(),size(),size()).map(p=>p.map(v=>v+u(-.02,.02)))}),
    ()=>({kind:'compound',parts:[{shape:box(size(),.1,.1),position:[.3,0,0]},{shape:{kind:'sphere',radius:size()},position:[0,.4,0],rotation:rotation()}]}),
    ()=>({kind:'mesh',vertices:corners(size(),size(),size()).flat(),triangles:FACES})])();
  const way=()=>({direction:direction().map(v=>v*u(.5,3)),maxDistance:u(.5,8)}), limit=()=>r()<.3?{maxHits:whole(1,3)}:{};
  const list=(name,make)=>{fixture[name]=Array.from({length:queries},(_,i)=>({id:'q'+i,tick:whole(0,ticks),...make(),...filters()}));};
  if(queries){
    list('rays',()=>({origin:place(),...way()}));
    list('overlapSpheres',()=>({center:place(),radius:size(),...limit()}));
    list('overlapBoxes',()=>({center:place(),halfExtents:[size(),size(),size()],rotation:rotation(),...limit()}));
    list('overlapCapsules',()=>({center:place(),radius:size(),halfHeight:size(),rotation:rotation(),...limit()}));
    list('sweepSpheres',()=>({center:place(),radius:size(),...way()}));
    list('sweepBoxes',()=>({center:place(),halfExtents:[size(),size(),size()],rotation:rotation(),...way()}));
    list('sweepCapsules',()=>({center:place(),radius:size(),halfHeight:size(),rotation:rotation(),...way()}));
    list('overlaps',()=>({shape:volume(),center:place(),rotation:rotation(),...limit()}));
    const turn=()=>{const a=r();return a<.4?way():{...(a<.8?way():{}),turn:direction().map(v=>v*u(.2,3))};};
    list('sweeps',()=>({shape:volume(),center:place(),rotation:rotation(),...turn()}));
    list('sweepsOfAll',()=>({shape:volume(),center:place(),rotation:rotation(),...turn(),...limit()}));
  }
  return fixture;
}

/** Loose solids of every kind among two bodies of several parts and a floor of nine metres, which paths move. */
export function randomMachine(seed,{ticks=120}={}){
  const r=randomOf(seed), u=(a,b)=>a+(b-a)*r(), pick=list=>list[Math.floor(r()*list.length)];
  const rotation=()=>{const q=[u(-1,1),u(-1,1),u(-1,1),u(-1,1)], n=Math.hypot(...q);return q.map(v=>v/n);};
  const nodes=[], bodies=[], paths=[];
  const put=(id,position,quaternion,body)=>{nodes.push({id,position,quaternion,primitive:{kind:'sphere',radius:.1}});bodies.push({id,...body});};
  const moved=(id,[x,y,z],quaternion,shape)=>{
    put(id,[x,y,z],quaternion,{mode:'kinematic',friction:u(0,1),shape});
    paths.push({id,keys:[{tick:0,position:[x,y,z]},{tick:ticks/2,position:[x+u(-4,4),y+u(-.3,.8),z+u(-4,4)]},{tick:ticks,position:[x,y,z]}]});
  };
  const part=()=>pick([()=>({kind:'capsule',radius:u(.1,.3),halfHeight:u(.1,.6)}),()=>box(u(.1,.4),u(.1,.3),u(.1,.4)),()=>({kind:'cylinder',radius:u(.1,.3),halfHeight:u(.1,.3)}),()=>({kind:'sphere',radius:u(.1,.3)})])();
  moved('floor',[u(-1,1),.4,u(-1,1)],[0,0,0,1],box(4.5,.15,4.5));
  for(const id of ['arm','rake'])moved(id,[u(-3,3),u(1,1.6),u(-3,3)],rotation(),{kind:'compound',parts:[part(),{kind:'capsule',radius:u(.1,.3),halfHeight:u(.1,.6)},part()].map(shape=>({shape,position:[u(-.8,.8),u(-.2,.4),u(-.8,.8)],rotation:rotation()}))});
  for(let i=0;i<8;i++)put('loose'+i,[u(-4,4),u(1,3),u(-4,4)],rotation(),{mode:'dynamic',friction:u(0,1),restitution:u(0,.4),shape:part()});
  return {format:'this-3d.native-conformance/1',ticks,world:{format:'this.world/1',seed,scene:{version:'2',nodes},simulation:{bodies,paths}}};
}
