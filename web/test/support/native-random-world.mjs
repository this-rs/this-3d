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

/** Ten bodies of one to four parts, each turned in it, thrown about over a flat ground: none has an axis of inertia of its own. */
export function randomThrown(seed,{ticks=120}={}){
  const r=randomOf(seed+31), u=(a,b)=>a+(b-a)*r(), pick=list=>list[Math.floor(r()*list.length)], rotation=()=>{const q=[u(-1,1),u(-1,1),u(-1,1),u(-1,1)], n=Math.hypot(...q);return q.map(v=>v/n);};
  const part=()=>pick([()=>box(u(.05,.4),u(.05,.4),u(.05,.4)),()=>({kind:'sphere',radius:u(.05,.4)}),()=>({kind:'capsule',radius:u(.05,.2),halfHeight:u(.05,.4)}),()=>({kind:'cylinder',radius:u(.05,.3),halfHeight:u(.05,.3)})])();
  const nodes=[], bodies=[];
  for(let i=0;i<10;i++){
    nodes.push({id:'b'+i,position:[u(-3,3),u(1,5),u(-3,3)],quaternion:rotation(),primitive:{kind:'sphere',radius:.1}});
    bodies.push({id:'b'+i,mode:'dynamic',shape:{kind:'compound',parts:Array.from({length:1+Math.floor(r()*4)},()=>({shape:part(),position:[u(-.4,.4),u(-.3,.3),u(-.4,.4)],rotation:rotation()}))},velocity:[u(-8,8),u(-4,4),u(-8,8)],friction:u(0,1),restitution:u(0,.4)});
  }
  return {format:'this-3d.native-conformance/1',ticks,world:{format:'this.world/1',scene:{version:'2',nodes},simulation:{bodies}}};
}

/**
 * A country that a host lays while the world runs, somewhere in the document:
 * tiles of hills with or without an apron, some laid anew over the old, hulls
 * and pieces of several parts, crates and balls and drums dropped on them,
 * walkers, a ferry, a zone; and a frame that keeps moving. With `solids`, the
 * same country, where what moves is born thrown, turning, or as another solid.
 */
export function randomCountry(seed,{ticks=150,queries=0,solids=false}={}){
  const r=randomOf(seed), u=(a,b)=>a+(b-a)*r(), whole=(a,b)=>a+Math.floor(r()*(b-a+1)), pick=list=>list[Math.floor(r()*list.length)];
  const rotation=()=>{const q=[u(-1,1),u(-1,1),u(-1,1),u(-1,1)], n=Math.hypot(...q);return q.map(v=>v/n);}, upright=()=>{const a=u(-3,3);return [0,Math.sin(a/2),0,Math.cos(a/2)];};
  const base=[whole(-600,600),0,whole(-600,600)].map(v=>v+pick([0,.1,.37])), [a,b,c,d]=[u(.2,.5),u(.2,.5),u(0,6),u(.2,1.2)], hills=(x,z)=>d*Math.sin(x*a+c)*Math.cos(z*b);
  const SIZE=10, CELLS=pick([5,8,10]), apron=pick([0,0,1,2]), belowWorld=-30;
  const nodes=[], bodies=[], actors=[], intents=[], origins=[], spawns=[], despawns=[];
  const node=(id,position,primitive={kind:'sphere',radius:.1})=>nodes.push({id,position,primitive});
  const model=(id,mode,activation,shape,more={})=>{
    node(id,[0,0,0],shape.kind==='box'?{kind:'box',width:2*shape.halfExtents[0],height:2*shape.halfExtents[1],depth:2*shape.halfExtents[2]}:shape.kind==='sphere'?shape:undefined);
    bodies.push({id,mode,activation,shape,...more});
  };
  model('tile','fixed','streamed',{kind:'surface',surface:'flat'},{friction:u(0,1),restitution:pick([0,0,.3])});
  model('gem','fixed','streamed',{kind:'convexHull',points:corners(.8,.4,.6).map(p=>p.map(v=>v+u(-.2,.2)))});
  model('steps','fixed','streamed',{kind:'compound',parts:[0,1,2].map(k=>({shape:box(.8,.08,.3),position:[0,.08+.15*k,.5*k]}))});
  model('crate','dynamic','host',box(.3,.2,.25));model('ball','dynamic','host',{kind:'sphere',radius:.3});
  const at=(x,y,z)=>[base[0]+x,base[1]+hills(x,z)+y,base[2]+z];
  for(let i=0;i<2;i++){
    const id='walker'+i;
    node(id,at(u(-8,8),.4,u(-8,8)));actors.push({id,speed:u(2,8),...(r()<.5?{jumpSpeed:4}:{})});
    for(let tick=0;tick<ticks;){const span=Math.min(ticks-tick,whole(10,50)), angle=u(0,2*Math.PI);intents.push({actor:id,tick,ticks:span,move:[Math.cos(angle)*.99,Math.sin(angle)*.99],...(r()<.3?{jump:true}:{})});tick+=span;}
  }
  // What the document has there itself: a drum and a pill from the start, a ferry, a zone that sees who is born in it.
  node('drum',at(u(-5,5),2,u(-5,5)));bodies.push({id:'drum',mode:'dynamic',shape:{kind:'cylinder',radius:.4,halfHeight:.15},velocity:[u(-9,9),0,u(-9,9)]});
  node('pill',at(u(-5,5),2,u(-5,5)));bodies.push({id:'pill',mode:'dynamic',shape:{kind:'capsule',radius:.2,halfHeight:.3},velocity:[u(-25,25),0,u(-25,25)]});
  const ferry=at(u(-3,3),1.2,u(-3,3));
  node('ferry',ferry);bodies.push({id:'ferry',mode:'kinematic',shape:box(1.5,.1,1.5)});
  node('zone',at(0,1,0));bodies.push({id:'zone',mode:'fixed',sensor:true,shape:{kind:'sphere',radius:2.5}});
  let frame=[0,0,0], laid=[], next=0;
  const tile=(i,j,atTick)=>{
    const rows=CELLS+1+2*apron, id='tile-'+next++;
    spawns.push({body:id,like:'tile',atTick,position:[base[0]+i*SIZE-frame[0],base[1]-frame[1],base[2]+j*SIZE-frame[2]],
      surface:{kind:'heights',cells:[CELLS,CELLS],size:[SIZE,SIZE],...(apron?{apron}:{}),heights:Array.from({length:rows*rows},(_,n)=>hills((i-.5)*SIZE+(Math.floor(n/rows)-apron)*SIZE/CELLS,(j-.5)*SIZE+(n%rows-apron)*SIZE/CELLS))}});
    return {id,i,j};
  };
  const frames=[[0,frame]];
  for(let tick=0;tick<ticks;tick++){
    if(tick===3||tick>3&&r()<.06){
      frame=r()<.1?[whole(-9e4,9e4),whole(-50,50),whole(-9e4,9e4)]:[0,1,2].map(k=>Math.round(base[k])+(k===1?whole(-3,3):whole(-40,40)));
      origins.push({atTick:tick,origin:frame});frames.push([tick+1,frame]);
    }
    if(tick===0)for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)laid.push(tile(i,j,0));
    // One laid anew, in the tick in which the old one goes.
    if(tick>5&&r()<.08&&Math.hypot(...frame.map((v,k)=>v-base[k]))<900){const k=whole(0,laid.length-1), {id,i,j}=laid[k];despawns.push({body:id,atTick:tick});laid[k]=tile(i,j,tick);}
    if(r()<.12&&Math.hypot(...frame.map((v,k)=>v-base[k]))<900){
      const like=pick(['crate','ball','crate','ball','gem','steps']), id=like+'-'+next++, [x,z]=[u(-9,9),u(-9,9)], still=like==='gem'||like==='steps';
      const position=at(x,still?.1:u(.5,4),z).map((v,k)=>v-frame[k]);
      spawns.push({body:id,like,atTick:tick,position,...(r()<.7?{rotation:still?upright():rotation()}:{})});
      if(r()<.3&&tick+8<ticks)despawns.push({body:id,atTick:tick+whole(2,8)});
    }
  }
  if(solids){
    // Drawn apart, so that all the rest is as without them.
    const s=randomOf(seed+7777), v=(a,b)=>a+(b-a)*s(), one=list=>list[Math.floor(s()*list.length)], some=(chance,made)=>s()<chance?made():{};
    const turned=()=>{const q=[v(-1,1),v(-1,1),v(-1,1),v(-1,1)], n=Math.hypot(...q);return q.map(k=>k/n);};
    const bare=()=>one([()=>box(v(.05,.4),v(.05,.4),v(.05,.4)),()=>({kind:'sphere',radius:v(.05,.4)}),()=>({kind:'capsule',radius:v(.05,.2),halfHeight:v(.05,.4)}),()=>({kind:'cylinder',radius:v(.05,.3),halfHeight:v(.05,.3)})])();
    const several=()=>({kind:'compound',parts:Array.from({length:1+Math.floor(s()*4)},()=>({shape:bare(),position:[v(-.4,.4),v(-.3,.3),v(-.4,.4)],...some(.6,()=>({rotation:turned()}))}))});
    const born=()=>({...some(.6,()=>({velocity:[v(-12,12),v(-6,6),v(-12,12)]})),...some(.6,()=>({spin:[v(-15,15),v(-15,15),v(-15,15)]})),
      ...some(.7,()=>({solid:{shape:s()<.5?bare():several(),...some(.7,()=>({density:v(.1,900)})),...some(.6,()=>({friction:v(0,1)})),...some(.4,()=>({restitution:v(0,.6)}))}}))});
    for(const spawn of spawns)if(['crate','ball'].includes(spawn.like))Object.assign(spawn,born());
    // One that the document names itself, once.
    spawns.push({body:'crate',atTick:1,position:at(1,3,1),solid:{shape:several()},spin:[0,9,0]});
  }
  const surfaces=[{id:'flat',kind:'heights',cells:[1,1],size:[SIZE,SIZE],heights:[0,0,0,0]}];
  const paths=[{id:'ferry',keys:[{tick:0,position:ferry},{tick:Math.floor(ticks/2),position:ferry.map((v,k)=>v+[u(-4,4),u(0,1),u(-4,4)][k])},{tick:ticks,position:ferry}]}];
  const fixture={format:'this-3d.native-conformance/1',ticks,world:{format:'this.world/1',seed,scene:{version:'2',nodes},simulation:{belowWorld,actors,bodies,paths,surfaces}},intents,origins,spawns,despawns};
  // A place of that country, told from where the frame is at that tick.
  const told=(tick,place)=>{const [,origin]=frames.filter(([from])=>from<=tick).at(-1);return place.map((v,k)=>v-origin[k]);};
  const list=(name,count,make)=>{fixture[name]=Array.from({length:count},(_,i)=>{
    let tick=whole(1,ticks), place=told(tick,at(u(-9,9),u(-.2,3),u(-9,9)));
    // While the frame is tens of kilometres away nothing there is asked.
    while(Math.max(...place.map(Math.abs))>5000){tick--;place=told(tick,at(u(-9,9),u(-.2,3),u(-9,9)));}
    return {id:'q'+i,tick,...make(place),...(r()<.8?{targets:['bodies','actors','terrain']}:{})};});};
  if(queries){
    list('rays',queries,origin=>({origin:r()<.3?[Math.round(origin[0]),origin[1]+4,origin[2]]:origin,direction:r()<.5?[0,-1,0]:[u(-1,1),u(-1,.3),u(-1,1)],maxDistance:u(3,20)}));
    list('overlaps',queries,center=>({shape:pick([box(.5,.3,.4),{kind:'sphere',radius:.6},{kind:'cylinder',radius:.4,halfHeight:.3}]),center,rotation:rotation()}));
    list('sweeps',queries,center=>({shape:pick([box(.2,.3,.4),{kind:'sphere',radius:.4},{kind:'capsule',radius:.2,halfHeight:.3}]),center,rotation:rotation(),direction:[u(-1,1),u(-1,0),u(-1,1)],maxDistance:u(1,8)}));
  }
  return fixture;
}

/** Someone who walks and jumps on hills, and eighty tiles a kilometre off that come and go, one, two or three at a time. */
export function farTraffic(ticks=600){
  const r=randomOf(7), SIZE=8, CELLS=8, hills=(x,z)=>.3*Math.sin(x)+.2*Math.cos(z*1.3), there=Array.from({length:80},(_,n)=>n), spawns=[], despawns=[], intents=[];
  const lay=(n,atTick)=>spawns.push({body:'far-'+n,like:'tile',atTick,position:[1000+n%10*SIZE,0,Math.floor(n/10)*SIZE]});
  there.forEach(n=>lay(n,Math.floor(n/32)));
  for(let tick=3,next=80;tick<ticks;tick++){
    const angle=tick/25;
    intents.push({actor:'walker',tick,ticks:1,move:[Math.cos(angle)*.9,Math.sin(angle)*.9],...(tick%45===30?{jump:true}:{})});
    if(r()<.4)for(let k=Math.floor(r()*3);k>=0;k--)despawns.push({body:'far-'+there.splice(Math.floor(r()*there.length),1)[0],atTick:tick});
    if(r()<.4&&there.length<100)for(let k=Math.floor(r()*3);k>=0;k--){lay(next,tick);there.push(next++);}
  }
  const node=(id,position,radius=.1)=>({id,position,primitive:{kind:'sphere',radius}}), surface=id=>({kind:'surface',surface:id});
  return {format:'this-3d.native-conformance/1',ticks,intents,spawns,despawns,world:{format:'this.world/1',scene:{version:'2',nodes:[node('tile',[0,0,0]),node('floor',[0,0,0]),node('walker',[0,.8,0],.35)]},
    simulation:{belowWorld:-50,actors:[{id:'walker',speed:2,jumpSpeed:3}],bodies:[{id:'tile',mode:'fixed',activation:'streamed',friction:.8,shape:surface('flat')},{id:'floor',mode:'fixed',friction:.8,shape:surface('hills')}],
      surfaces:[{id:'flat',kind:'heights',cells:[1,1],size:[SIZE,SIZE],heights:[0,0,0,0]},{id:'hills',kind:'heights',cells:[CELLS,CELLS],size:[2*SIZE,2*SIZE],heights:Array.from({length:(CELLS+1)**2},(_,n)=>hills((Math.floor(n/(CELLS+1))/CELLS-.5)*2*SIZE,(n%(CELLS+1)/CELLS-.5)*2*SIZE))}]}}};
}
