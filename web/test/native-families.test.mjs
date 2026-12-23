// Actors, their limbs, the terrain and the surfaces, in the World and in the
// native runner: a scene whose every answer is written by hand, then worlds
// drawn at random, where the two readers must tell the same thing. The native
// one looks at every solid of a query; the World looks at a few, by its trees.
import test from 'node:test';
import {deepEqual,equal,ok,rejects,throws} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createWorld} from '@this-rs/3d/world';
import {CALLS,nativeTrace,worldTrace} from './support/native-world-trace.mjs';
import {farTraffic,randomCountry,randomMachine,randomThrown,randomWorld} from './support/native-random-world.mjs';

const RUNNER=process.env.THIS_3D_NATIVE_RUNNER, skip=!RUNNER&&'needs THIS_3D_NATIVE_RUNNER';
const scene=()=>JSON.parse(readFileSync(new URL('../examples/native-conformance/actors.json',import.meta.url)));
const DT=1/60, G=9.81, STANDING=.02+.2+.35, SKIN=.01, [COS,SIN]=[4,1].map(v=>v/Math.hypot(1,4));
const near=(actual,expected,tolerance,label)=>{
  const [a,b]=[actual,expected].map(v=>[v].flat());
  ok(a.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<=tolerance),label+': '+JSON.stringify(actual)+' ≠ '+JSON.stringify(expected));
};

function assertScene(trace,label){
  const at=(id,tick)=>trace.frames[tick-1].events.find(event=>event.id===id), say=(id,tick)=>label+' '+id+' at '+tick;
  const holds=(id,tick,position,flags={},tolerance=2e-6)=>{
    const {position:told,...rest}=at(id,tick);
    near(told,position,tolerance,say(id,tick));
    deepEqual(rest,{id,blocked:false,grounded:true,...flags},say(id,tick));
  };
  equal(trace.frames.length,120);
  // A level walk, then one up a slope of one in four: the sole on it, the sphere of the foot touching beside the
  // axis, and the pace kept along the slope of what the walk asks along it.
  for(const tick of [1,20,35])holds('walker',tick,[tick*3*DT,STANDING,0]);
  for(const tick of [60,90,118]){
    const [x,y]=at('walker',tick).position;
    near(y,(x-2)/4+.35/COS+.2+.02,1e-5,say('walker',tick));
    near(x-at('walker',tick-1).position[0],3*DT*COS*COS,1e-6,say('walker',tick));
    equal(at('walker',tick).blocked,false);
  }
  // Against a wall: the skin away from its face, and told as held up.
  for(const tick of [60,120])holds('stopped',tick,[-3-.1-.35-SKIN,STANDING,-6],{blocked:true});
  // A jump: its first step at the full speed, then gravity. A second one in the air is refused, and it lands where it left.
  const rise=n=>DT*(4*n-G*DT*n*(n-1)/2);
  holds('jumper',11,[-4,STANDING+rise(1),6],{grounded:false,jump:'launched'});
  holds('jumper',16,[-4,STANDING+rise(6),6],{grounded:false,jump:'unsupported'});
  for(const tick of [20,30,45])holds('jumper',tick,[-4,STANDING+rise(tick-10),6],{grounded:false});
  holds('jumper',70,[-4,STANDING,6]);
  // On a platform that rises a metre and goes one across; a jump that its actor does not have.
  for(const tick of [1,50,100])holds('rider',tick,[-6+tick/100,.2+STANDING+tick/100,12],{},3e-6);
  holds('rider',111,[-5,1.2+STANDING,12],{jump:'disabled'},3e-6);
  // Up a step of twenty centimetres.
  holds('stepper',60,[at('stepper',60).position[0],.2+STANDING,-12]);
  ok(at('stepper',60).position[0]>-5+.35);
  // It does nothing, and nothing happens to it.
  for(const {events} of trace.frames)deepEqual(events.find(({id})=>id==='statue'),{id:'statue',blocked:false,grounded:true,position:[-3,Math.fround(STANDING),0]});

  const row=(list,id)=>trace[list].find(sample=>sample.id===id), ray=id=>row('rays',id).hit, up=[0,1,0];
  const met=(id,who,distance,normal,tolerance=1e-6)=>{
    const {kind,id:name,limb,distance:told,normal:facing}=ray(id);
    deepEqual({...(kind?{kind}:{}),id:name,...(limb?{limb}:{})},who,label+' ray '+id);
    near(told,distance,tolerance,label+' ray '+id);near(facing,normal,1e-6,label+' ray '+id);
  };
  const ground={kind:'terrain',id:'ground'}, head={kind:'limb',id:'statue',limb:'head'};
  met('slope',ground,4.5,[-SIN,COS,0]);
  equal(ray('unnamed-ground'),null);
  met('statue',{kind:'actor',id:'statue'},5-STANDING-.55,up);
  met('statue-head',head,5-STANDING-.45-.16,up);
  met('statue-nod',head,5-STANDING-.8-.16,up);
  met('statue-out',ground,5,up);
  // A surface of heights and one of triangles, both a slope of one in two there.
  for(const [id,distance] of [['dune',4.75],['tent',4.125]])met(id,{id},distance,[Math.sqrt(.2),2*Math.sqrt(.2),0]);
  met('no-layer',{kind:'body',id:'ghost'},3.5,up);
  met('layer',ground,5,up);
  met('rider',{kind:'actor',id:'rider'},5-1.2-STANDING-.55,up,3e-6);

  const found=id=>{const {hits,truncated}=row('overlaps',id);return [hits.map(({kind,id:name,limb})=>[kind,name,...(limb?[limb]:[])].join(' ')),truncated];};
  // An octahedron of sixty centimetres: its corner a centimetre into the wall and ten into the ground, then
  // a centimetre off the ground, its flank a centimetre into a box that solids of other layers go through.
  deepEqual(found('hull'),[['body wall','terrain ground'],false],label);
  deepEqual(found('hull-off'),[['body ghost'],false],label);
  deepEqual(found('crowd'),[['actor statue','limb statue head','limb statue arm','terrain ground'],false],label);
  deepEqual(found('crowd-of-one'),[['actor statue'],true],label);
  // A closed room of six metres holds a tent that touches none of its walls.
  deepEqual(found('room'),[['body tent'],false],label);

  const sweep=id=>row('sweeps',id).hit, HALF=Math.PI/2;
  // A bar of two metres turns about its middle, half a metre up, until its end is on the ground.
  near(sweep('bar').share,Math.asin(.45/.95)/HALF,1e-8,label+' bar');
  near(sweep('bar').point,[-8-.95*Math.cos(Math.asin(.45/.95)),0,0],1e-6,label+' bar');
  equal(sweep('bar').distance,0);
  near(sweep('wall').distance,6-3-.1-.25,1e-8,label+' wall');deepEqual([sweep('wall').id,sweep('wall').part],['wall',0]);
  near(sweep('slope').center,[2+4*(.75-.25/COS),.75,10],1e-8,label+' slope');near(sweep('slope').normal,[-SIN,COS,0],1e-6,label+' slope');
  const through=id=>{const {hits,truncated}=row('sweepsOfAll',id);return [hits.map(({limb,id:name})=>limb??name),truncated,hits.map(({distance})=>distance)];};
  const [names,more,distances]=through('through'), drops=[4-STANDING-.45-.16-.1,4-STANDING-.55-.1,3.9];
  deepEqual([names,more],[['head','statue','ground'],false],label);near(distances,drops,1e-6,label+' through');
  const [two,left]=through('through-two');
  deepEqual([two,left],[['head','statue'],true],label);
}

test('a scene of actors, limbs, terrain and surfaces answers in the World as written by hand',async()=>assertScene(await worldTrace(createWorld,scene()),'World'));

/** Every number of one answer against its twin; everything else must be the same. */
function compared(a,b,path,told){
  if(typeof a==='number'&&typeof b==='number'){told(path,Math.abs(a-b));return true;}
  if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return a===b;
  const keys=Object.keys(a).sort();
  return keys.join()===Object.keys(b).sort().join()&&keys.every(key=>compared(a[key],b[key],Array.isArray(a)?path:path+'.'+key,told));
}
// Where the two readers may differ: by rounding, which a cast that comes in at a graze, or turns a cylinder
// about its rim, makes larger. Everything else (who, which part, in which order, how many) is the same.
const APART={position:1e-6,distance:2e-5,share:2e-5,center:2e-5,rotation:2e-5,normal:5e-3};
function agree(native,web,most){
  const note=(name,apart,where)=>{
    ok(apart<=(APART[name]??0),where()+': '+name+' '+apart+' apart');
    most[name]=Math.max(most[name]??0,apart);most.numbers=(most.numbers??0)+1;if(apart===0)most.equal=(most.equal??0)+1;
  };
  const same=(a,b,where)=>ok(compared(a,b,'',(path,apart)=>note(path.split('.').at(-1),apart,where)),where());
  native.frames.forEach((frame,i)=>same(frame,web.frames[i],()=>'frame '+(i+1)));
  for(const list of Object.keys(CALLS))(native[list]??[]).forEach((row,i)=>{
    const other=web[list][i], where=()=>list+' '+JSON.stringify([row,other]).slice(0,1500);
    // Two faces that meet touch all over: only how far the two points are off the plane they share is told.
    const bare=({hits,hit,...rest})=>({...rest,hits:(hits??[hit]).map(each=>{if(!each)return null;const {point,...known}=each;return {...known,...(point===undefined?{}:{pointed:point!==null})};})});
    same(bare(row),bare(other),where);
    (row.hits??[row.hit]).forEach((each,k)=>{
      const twin=(other.hits??[other.hit])[k];
      if(each?.point)note('distance',Math.abs(each.point.reduce((sum,v,axis)=>sum+(v-twin.point[axis])*each.normal[axis],0)),where);
    });
  });
}

test('the native runner answers the same scene as written by hand, and as the World does',{skip},async()=>{
  const native=nativeTrace(RUNNER,scene());
  assertScene(native,'native');
  agree(native,await worldTrace(createWorld,scene()),{});
  // Asking changes nothing: a run that asks nothing goes the same way.
  const {rays,overlaps,sweeps,sweepsOfAll,...silent}=scene();
  deepEqual(nativeTrace(RUNNER,silent).frames,native.frames);
});

test('actors among steps, ramps, roofs, lifts and loose bodies go the same way in both, tick after tick',{skip},async t=>{
  const most={};
  for(let seed=1;seed<=16;seed++){const fixture=randomWorld(seed,{ticks:240});agree(nativeTrace(RUNNER,fixture),await worldTrace(createWorld,fixture),most);}
  t.diagnostic('16 worlds of 240 ticks: '+JSON.stringify(most));
});

test('two actors born one inside the other walk apart, and not further in, the same way in both',{skip},async()=>{
  // Two side by side, two that walk into each other, and one half on the shoulders of another: it comes down as it leaves.
  const pair=[['left',0],['right',.1],['near',6],['far',6.1],['under',12],['over',12.2,.6]], walk=(actor,x)=>({actor,tick:0,ticks:20,move:[x,0]});
  const fixture={format:'this-3d.native-conformance/1',ticks:20,intents:[walk('left',-1),walk('right',1),walk('near',1),walk('far',-1),walk('under',-1),walk('over',1)],
    world:{format:'this.world/1',scene:{version:'2',nodes:pair.map(([id,x,y=0])=>({id,position:[x,y,0],primitive:{kind:'sphere',radius:.35}}))},simulation:{actors:pair.map(([id])=>({id,speed:3}))}}};
  const native=nativeTrace(RUNNER,fixture), web=await worldTrace(createWorld,fixture);
  agree(native,web,{});
  for(const {frames} of [native,web])
    near(frames.at(-1).events.toSorted((a,b)=>a.position[0]-b.position[0]).map(({position})=>position[0]),[-1,1.1,6,6.1,11,13.2],1e-5,'where they are, a metre on or held');
});

test('what a moving floor and moving bodies of several parts push goes the same way in both, to the last bit',{skip},async()=>{
  for(let seed=1;seed<=16;seed++){
    const fixture=randomMachine(seed), web=await worldTrace(createWorld,fixture);
    nativeTrace(RUNNER,fixture).frames.forEach((frame,i)=>deepEqual(frame,web.frames[i],'world '+seed+', tick '+(i+1)));
  }
});

test('a country laid while the world runs, from a frame that keeps moving, goes the same way in both, to the last bit',{skip},async t=>{
  const seen={recentrings:0,births:0,retired:0,copies:0,sensed:0}, most={};
  for(let seed=1;seed<=16;seed++){
    const fixture=randomCountry(seed,{queries:24}), web=await worldTrace(createWorld,fixture), native=nativeTrace(RUNNER,fixture);
    native.frames.forEach((frame,i)=>deepEqual(frame,web.frames[i],'country '+seed+', tick '+(i+1)));
    agree(native,web,most);
    seen.recentrings+=fixture.origins.length;seen.births+=fixture.spawns.length;seen.retired+=fixture.despawns.length;
    seen.copies=Math.max(seen.copies,...web.frames.map(({copies=[]})=>copies.length));seen.sensed+=web.frames.reduce((sum,{sensorEvents=[]})=>sum+sensorEvents.length,0);
  }
  ok(seen.recentrings>60&&seen.births>300&&seen.retired>100&&seen.copies>12&&seen.sensed>20,JSON.stringify(seen));
  t.diagnostic('16 countries of 150 ticks: '+JSON.stringify({...seen,...most}));
});

test('queries of every kind, on every family, answer the same in both',{skip},async t=>{
  const most={};
  for(let seed=101;seed<=116;seed++){const fixture=randomWorld(seed,{ticks:90,queries:24});agree(nativeTrace(RUNNER,fixture),await worldTrace(createWorld,fixture),most);}
  t.diagnostic('3,840 queries in 16 worlds: '+JSON.stringify(most));
});

test('of the faces of one plane a ray is told the first in the order, however their numbers round; a millimetre nearer is nearer',async t=>{
  // Floors laid flush with the ground, thin to thick, at any place, each with a twin of another thickness; and one a millimetre up.
  const bodies=[], rays=[], half=(...halfExtents)=>({kind:'box',halfExtents});
  for(let i=0;i<60;i++){
    const at=(i%2?1:-1)*(i*i*.27+i*.71), thick=.05+i*.0517, twin=.03+(59-i)*.0391, id=String(i).padStart(2,'0');
    bodies.push({id:'b'+id,position:[at,-thick,5],shape:half(.5,thick,.5)},{id:'a'+id,position:[at,-twin,5],shape:half(.5,twin,.5)},{id:'z'+id,position:[at,.001-twin,9],shape:half(.5,twin,.5)},{id:'c'+id,position:[at,-thick,9],shape:half(.5,thick,.5)});
    const high=2+i*.317;
    for(const [where,z] of [['flush',5],['up',9]])for(const [way,x,back] of [['down',0,0],['slant',.3,-.2]])
      rays.push({id:where+'-'+way+'-'+id,tick:1,origin:[at-x*high,high,z-back*high],direction:[x,-1,back],maxDistance:60,targets:['bodies','terrain']});
  }
  const world={format:'this.world/1',scene:{version:'2',nodes:bodies.map(({id,position})=>({id,position,primitive:{kind:'sphere',radius:.1}}))},simulation:{bodies:bodies.map(({id,shape})=>({id,mode:'fixed',shape}))}};
  // The runner answers sixty-four rays at a time.
  for(let from=0;from<rays.length;from+=60){
    const fixture={format:'this-3d.native-conformance/1',ticks:1,rays:rays.slice(from,from+60),world}, web=await worldTrace(createWorld,fixture), native=RUNNER&&nativeTrace(RUNNER,fixture);
    for(const trace of [web,native].filter(Boolean))for(const {id,hit} of trace.rays){
      const [where,,number]=id.split('-');
      deepEqual([hit.kind,hit.id],['body',(where==='up'?'z':'a')+number],(trace===web?'World ':'native ')+id);
    }
    if(native)agree(native,web,{});
  }
  t.diagnostic(rays.length+' rays');
});

test('the native runner refuses what the World refuses',{skip},async()=>{
  const flat={kind:'mesh',vertices:[0,0,0,1,0,0,0,0,1],triangles:[0,1,2]}, sim=f=>f.world.simulation, actor=(f,id)=>sim(f).actors.find(a=>a.id===id);
  const documents={
    'an actor wider than two metres':f=>{actor(f,'walker').radius=2.1;},'one without a middle':f=>{actor(f,'walker').halfHeight=.019;},'one too fast':f=>{actor(f,'walker').speed=12.1;},
    'a jump of half a metre a second':f=>{actor(f,'jumper').jumpSpeed=.5;},'a jump without gravity':f=>{sim(f).gravity=[0,0,0];},'an actor twice':f=>{sim(f).actors.push({id:'walker'});},
    'an actor of nowhere':f=>{sim(f).actors.push({id:'nobody'});},'an actor that is a body':f=>{sim(f).actors.push({id:'wall'});},
    'two limbs of one name':f=>{actor(f,'statue').limbs.push({id:'head',shape:{kind:'sphere',radius:.1}});},'a limb of parts':f=>{actor(f,'statue').limbs[0].shape={kind:'compound',parts:[{shape:{kind:'sphere',radius:.1}}]};},
    'a limb ten metres off':f=>{actor(f,'statue').limbs[0].position=[0,10.1,0];},'a flat limb':f=>{actor(f,'statue').limbs[0].shape={kind:'convexHull',points:[[0,0,0],[1,0,0],[0,1,0],[1,1,0]]};},
    'a terrain without its corners':f=>{sim(f).terrain.triangles.push(0,1,99);},'half a triangle of terrain':f=>{sim(f).terrain.triangles.push(0);},
    'a surface twice':f=>{sim(f).surfaces.push({...sim(f).surfaces[0]});},'a triangle without an area':f=>{sim(f).surfaces.push({...flat,id:'line',vertices:[0,0,0,1,0,0,2,0,0]});},
    'heights that do not fill the grid':f=>{sim(f).surfaces[0].heights.pop();},'a grid without cells':f=>{sim(f).surfaces[0].cells=[2,0];},
    'a surface that falls':f=>{sim(f).bodies.find(b=>b.id==='tent').mode='dynamic';},'a surface nobody declared':f=>{sim(f).bodies.find(b=>b.id==='tent').shape.surface='tarp';},
    'a world whose bottom is in the sky':f=>{sim(f).belowWorld=1;},'an apron of nine cells':f=>{sim(f).surfaces[0].apron=9;},'a grid with an apron and no heights for it':f=>{sim(f).surfaces[0].apron=1;},
    'a streamed body that falls':f=>{Object.assign(sim(f).bodies.find(b=>b.id==='tent'),{activation:'streamed',mode:'dynamic'});},'one that a host may not name':f=>{sim(f).bodies.find(b=>b.id==='ghost').activation='cloud';},
    'a surface that feels':f=>{sim(f).bodies.find(b=>b.id==='tent').sensor=true;},'a hull that falls':f=>{Object.assign(sim(f).bodies.find(b=>b.id==='ghost'),{mode:'dynamic',shape:{kind:'convexHull',points:[[0,0,0],[1,0,0],[0,1,0],[0,0,1]]}});},
  };
  const refused=fixture=>spawnSync(RUNNER,[],{input:JSON.stringify(fixture)}).status!==0;
  equal(refused(scene()),false);
  for(const [why,change] of Object.entries(documents)){
    const fixture=scene();change(fixture);
    await rejects(createWorld(fixture.world),why);ok(refused(fixture),why);
  }
  const world=await createWorld(scene().world), center=[0,9,0], ball={kind:'sphere',radius:1}, way={direction:[1,0,0],maxDistance:1}, closed=scene().overlaps.find(({id})=>id==='room').shape;
  const queries={
    'no family':['rays',{origin:center,...way,targets:[]}],'a family twice':['rays',{origin:center,...way,targets:['actors','actors']}],'an unknown family':['rays',{origin:center,...way,targets:['props']}],
    'an actor left out of no family':['rays',{origin:center,...way,excludeActorIds:['walker']}],'an unknown actor':['rays',{origin:center,...way,targets:['actors'],excludeActorIds:['nobody']}],
    'limb poses without limbs':['rays',{origin:center,...way,targets:['actors'],limbPoses:{}}],'a limb nobody has':['rays',{origin:center,...way,targets:['limbs'],limbPoses:{statue:{tail:{position:[0,0,0]}}}}],
    'a limb that is no rotation':['rays',{origin:center,...way,targets:['limbs'],limbPoses:{statue:{head:{rotation:[0,0,0,2]}}}}],'a layer beyond sixteen':['rays',{origin:center,...way,collisionGroups:[65536,1]}],
    'a turning ray':['rays',{origin:center,...way,turn:[0,1,0]}],'a box that turns along a plain sweep':['sweepBoxes',{center,halfExtents:[1,1,1],...way,turn:[0,1,0]}],
    'a sweep that goes nowhere':['sweeps',{shape:ball,center}],'a turn of nothing':['sweeps',{shape:ball,center,turn:[0,0,0]}],'more than a turn':['sweeps',{shape:ball,center,turn:[0,6.3,0]}],
    'half a way':['sweeps',{shape:ball,center,direction:[1,0,0],turn:[0,1,0]}],'a sweep with a count':['sweeps',{shape:ball,center,...way,maxHits:3}],'no hits':['sweepsOfAll',{shape:ball,center,...way,maxHits:0}],
    'no shape':['overlaps',{center}],'a shape nobody knows':['overlaps',{shape:{kind:'cone',radius:1},center}],'a radius beside its shape':['overlaps',{shape:ball,center,radius:1}],
    'an open mesh':['overlaps',{shape:{...closed,triangles:closed.triangles.slice(3)},center}],'a flat hull':['overlaps',{shape:{kind:'convexHull',points:[[0,0,0],[1,0,0],[0,1,0],[1,1,0]]},center}],
    'a surface as a volume':['overlaps',{shape:{kind:'surface',surface:'ridge'},center}],'an overlap on its way':['overlaps',{shape:ball,center,...way}],
  };
  for(const [why,[list,query]] of Object.entries(queries)){
    throws(()=>world[CALLS[list]](query),why);
    const {rays,overlaps,sweeps,sweepsOfAll,...fixture}=scene();
    ok(refused({...fixture,[list]:[{id:'bad',tick:0,...query}]}),why);
  }
  world.dispose();
  // What a host asks of a world that runs.
  const laid=()=>{const f=scene();Object.assign(sim(f).bodies.find(b=>b.id==='tent'),{activation:'streamed'});return f;}, tent=(more={})=>({body:'tent-2',like:'tent',atTick:0,position:[40,0,40],...more});
  const orders={'an origin between two metres':{origins:[{atTick:0,origin:[.5,0,0]}]},'an origin beyond what is whole':{origins:[{atTick:0,origin:[1e7+1,0,0]}]},'a copy of nobody':{spawns:[tent({like:'nobody'})]},'a copy of one that is there':{spawns:[tent({like:'wall'})]},
    'one already named':{spawns:[tent({body:'wall'})]},'one that is no name':{spawns:[tent({body:'Tent'})]},'one born too far':{spawns:[tent({position:[4e4,0,0]})]},'one that is no rotation':{spawns:[tent({rotation:[0,0,0,2]})]},
    'one with a ground that is none':{spawns:[tent({surface:{kind:'heights',cells:[2,2],size:[1,1],heights:[0]}})]},'two of one name':{spawns:[tent(),tent()]},'one retired that is not there':{despawns:[{body:'tent',atTick:0}]},'one retired that stays':{despawns:[{body:'wall',atTick:0}]}};
  const given=({origins=[],spawns=[],despawns=[]})=>({...(origins[0]?{origin:origins[0].origin}:{}),spawns,despawns}), host=await createWorld(laid().world);
  equal(refused({...laid(),spawns:[tent()]}),false);
  for(const [why,order] of Object.entries(orders)){throws(()=>host.step([],given(order)),Error,why);ok(refused({...laid(),...order}),why);}
  host.step([],given({spawns:[tent()]}));host.dispose();
  // What one that moves is born with, and what one that does not move is not.
  const stocked=()=>{const f=laid();f.world.scene.nodes.push({id:'load',position:[0,90,0],primitive:{kind:'sphere',radius:.2}});sim(f).bodies.push({id:'load',mode:'dynamic',activation:'host',shape:{kind:'sphere',radius:.2}});return f;};
  const load=more=>({spawns:[{body:'load-2',like:'load',atTick:0,position:[40,9,40],...more}]}), solid=more=>load({solid:{shape:{kind:'sphere',radius:.3},...more}}), parts=count=>Array.from({length:count},()=>({shape:{kind:'sphere',radius:.1}}));
  const births={'faster than a body goes':load({velocity:[1000,1000,1000]}),'a speed of two numbers':load({velocity:[1,2]}),'a turn beyond what is one':load({spin:[0,1001,0]}),'a turn that is null':load({spin:null}),'a solid with no shape':load({solid:{density:3}}),
    'a solid that weighs nothing':solid({density:0}),'a solid that grips too well':solid({friction:1.1}),'a solid that gives back more than it got':solid({restitution:1.01}),'a solid with a name':solid({id:'load-2'}),'a solid of no size':solid({shape:{kind:'sphere',radius:0}}),
    'a solid too large':solid({shape:{kind:'box',halfExtents:[101,1,1]}}),'a sheet for a solid':solid({shape:{kind:'surface',surface:'ridge'}}),'a hull for a solid':solid({shape:{kind:'convexHull',points:[[0,0,0],[1,0,0],[0,1,0],[0,0,1]]}}),
    'a solid of no parts':solid({shape:{kind:'compound',parts:[]}}),'a solid of too many parts':solid({shape:{kind:'compound',parts:parts(17)}}),'parts within parts':solid({shape:{kind:'compound',parts:[{shape:{kind:'compound',parts:parts(1)}}]}}),
    'a part that is no rotation':solid({shape:{kind:'compound',parts:[{shape:{kind:'sphere',radius:.1},rotation:[0,0,0,2]}]}}),
    'a tent that is thrown':{spawns:[tent({velocity:[0,0,0]})]},'a tent that turns':{spawns:[tent({spin:[0,0,0]})]},'a tent that is a ball':{spawns:[tent({solid:{shape:{kind:'sphere',radius:1}}})]}};
  const yard=await createWorld(stocked().world);
  for(const [why,order] of Object.entries(births)){throws(()=>yard.step([],given(order)),Error,why);ok(refused({...stocked(),...order}),why);}
  const good=load({velocity:[400,0,0],spin:[-1000,1000,1000],solid:{shape:{kind:'compound',parts:parts(16)},density:.01,friction:1,restitution:1}});
  equal(refused({...stocked(),...good}),false);yard.step([],given(good));yard.dispose();
  // What only a fixture has: commands ahead of time.
  for(const [why,intents] of Object.entries({'nobody':[{actor:'nobody',tick:0,move:[0,0]}],'two at once':[{actor:'walker',tick:0,ticks:9,move:[1,0]},{actor:'walker',tick:8,move:[0,0]}],
    'faster than its pace':[{actor:'walker',tick:0,move:[1,1]}],'after the end':[{actor:'walker',tick:119,ticks:2,move:[1,0]}],'no time':[{actor:'walker',tick:0,ticks:0,move:[1,0]}]}))ok(refused({...scene(),intents}),why);
});

test('whatever comes and goes far away, whoever walks here walks the same way in both, and never without ground',{skip},async()=>{
  const fixture=farTraffic(), web=await worldTrace(createWorld,fixture), native=nativeTrace(RUNNER,fixture);
  native.frames.forEach((frame,i)=>deepEqual(frame,web.frames[i],'tick '+(i+1)));
  const asked=native.frames.flatMap(({events=[]})=>events).filter(({jump})=>jump);
  ok(asked.length>10&&asked.every(({jump})=>jump!=='unsupported'),JSON.stringify(asked));
});

test('bodies whose parts are turned in them go the same way in both, to the last bit',{skip},async()=>{
  // The axes that such a body turns about are found with sines: those of the system end on another last bit.
  for(let seed=1;seed<=36;seed++){
    const fixture=randomThrown(seed), web=await worldTrace(createWorld,fixture);
    nativeTrace(RUNNER,fixture).frames.forEach((frame,i)=>deepEqual(frame,web.frames[i],'world '+seed+', tick '+(i+1)));
  }
});

test('what is born thrown, turning or as another solid than its model goes the same way in both, to the last bit',{skip},async t=>{
  const seen={thrown:0,turning:0,solids:0,compounds:0,again:0,met:0}, most={};
  for(let seed=1;seed<=16;seed++){
    const fixture=randomCountry(seed,{queries:24,solids:true}), web=await worldTrace(createWorld,fixture), native=nativeTrace(RUNNER,fixture);
    native.frames.forEach((frame,i)=>deepEqual(frame,web.frames[i],'country '+seed+', tick '+(i+1)));
    agree(native,web,most);
    for(const {body,velocity,spin,solid} of fixture.spawns){
      seen.thrown+=!!velocity;seen.turning+=!!spin;seen.solids+=!!solid;seen.compounds+=solid?.shape.parts?.length>1;
      if(solid)seen.met+=web.sweeps.concat(web.rays).filter(({hit})=>hit?.id===body).length;
    }
    // Without what it was born with, it is another story: nothing above holds for want of being told apart.
    const plain={...fixture,spawns:fixture.spawns.map(({velocity,spin,solid,...spawn})=>spawn)}, before=nativeTrace(RUNNER,plain).frames;
    seen.again+=JSON.stringify(before.at(-1).copies)!==JSON.stringify(native.frames.at(-1).copies);
  }
  ok(seen.thrown>90&&seen.turning>90&&seen.solids>110&&seen.compounds>30&&seen.again===16&&seen.met>5,JSON.stringify(seen));
  t.diagnostic('16 countries of 150 ticks: '+JSON.stringify({...seen,...most}));
});
