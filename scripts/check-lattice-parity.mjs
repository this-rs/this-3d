// One corpus of lattices and networks through crates/lattice and through its
// JavaScript twin: ropes, sheets, cloth and nets of any shape that bend, fold,
// catch the wind, keep off themselves, soften, tear, leave by pieces and are
// told from another zero; networks of them with points, in every scheme; and
// what each is drawn with, however it is folded and torn.
// What comes of them must be the same text, and so the same bits, after every
// tick; what one refuses the other must refuse, in the same words.
import {equal, fail, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createCouplingNetwork} from '../web/src/coupling-network.js';
import {CHECKPOINT_PRODUCER} from '../web/src/checkpoint-producer-generated.js';
import {createLatticeSkin, latticeNode} from '../web/presentation/lattice-skin.js';
import {latticeSide} from '../web/src/lattice-world.js';
import {LATTICE_FORMAT, clothLattice, createSpringLattice, ropeLattice, sheetFaces, sheetLattice, stableStep} from '../web/src/spring-lattice.js';
import {pointSide, strut, tether} from '../web/support/coupling-points.mjs';

let seed=0x2545f491;
const random=()=>{seed^=seed<<13;seed>>>=0;seed^=seed>>>17;seed^=seed<<5;seed>>>=0;return seed/4294967296;};
const between=(a,b)=>a+(b-a)*random(), whole=(a,b)=>Math.floor(between(a,b+1)), one=list=>list[whole(0,list.length-1)], chance=p=>random()<p;
const vector=size=>[between(-size,size),between(-size,size),between(-size,size)];

const common=()=>({dt:1/480,...(chance(.8)&&{gravity:[0,-9.81,0]}),...(chance(.2)&&{integrator:'euler'}),...(chance(.5)&&{contact:{radius:between(.02,.07),...(chance(.6)&&{friction:between(0,.8)})}})});
const forShape=()=>({...common(),spacing:between(.04,.1)});
const giving=()=>({...(chance(.6)&&{damping:between(0,.05)}),...(chance(.4)&&{breakStrain:between(.02,.3),...(chance(.5)&&{toughness:between(1e-4,.02)})})});
const breeze=()=>chance(.6)&&{air:{density:1.2,...(chance(.5)&&{pressure:between(.5,2)}),...(chance(.5)&&{friction:between(0,.2)})}};
/** What a shape is asked for, and which. */
function shapeOf(){
  const kind=whole(0,2), shared={...forShape(),...giving()};
  if(kind===0){const segments=whole(1,24);return {shape:'rope',options:{...shared,segments,mass:between(.002,.01),stiffness:between(20,300),...(chance(.7)&&{from:vector(2)}),...(chance(.7)&&{direction:vector(1)}),...(chance(.6)&&{bend:between(1e-6,2e-4)}),pinned:Array.from({length:segments+1},(_,i)=>i).filter(()=>chance(.1))}};}
  const columns=whole(1,8), rows=whole(1,8), more={columns,rows,...(chance(.7)&&{origin:vector(2)}),...(chance(.4)&&{along:[0,-1,0]}),...(chance(.2)&&{across:[.6,0,.8]}),...breeze(),pinned:Array.from({length:columns*rows},(_,i)=>i).filter(()=>chance(.1))};
  if(kind===1)return {shape:'sheet',options:{...shared,...more,mass:between(.002,.01),stiffness:between(20,300),...(chance(.7)&&{shear:between(5,100)}),...(chance(.6)&&{bend:between(1e-6,1e-3)})}};
  return {shape:'cloth',options:{...shared,...more,young:between(1e3,3e5),thickness:between(3e-4,2e-3),density:between(200,900)}};
}
const make={rope:ropeLattice,sheet:sheetLattice,cloth:clothLattice};
/** Beads anywhere, and links, bends and faces between any of them. */
function netOf(){
  const n=whole(1,14), index=()=>whole(0,n-1), seen=new Set(), links=[], bends=[], faces=[], three=()=>[index(),index(),index()];
  for(let k=0;k<whole(0,3*n);k++){const a=index(), b=index(), key=Math.min(a,b)+':'+Math.max(a,b);if(a===b||seen.has(key))continue;seen.add(key);links.push({a,b,stiffness:between(0,200),...(chance(.5)&&{rest:between(.01,.6)}),...giving()});}
  for(let k=0;k<whole(0,n);k++){const [a,b,c]=three();if(a!==b&&b!==c&&a!==c)bends.push({a,b,c,stiffness:between(0,.02),...(chance(.5)&&{rest:between(0,2)}),...(chance(.4)&&{damping:between(0,1e-4)}),...(chance(.5)&&{yield:between(.01,.8)})});}
  for(let k=0;k<whole(0,n);k++){const face=three();if(new Set(face).size===3)faces.push(face);}
  return {format:LATTICE_FORMAT,...common(),nodes:Array.from({length:n},()=>({mass:between(.01,.2),position:vector(.4),...(chance(.5)&&{velocity:vector(1)}),...(chance(.15)&&{pinned:true})})),links,...(bends.length&&{bends}),...(faces.length&&{faces}),...breeze()};
}
/** What a host asks of it, tick after tick; now and then what nobody may ask. */
function scriptOf(spec,ticks){
  const n=spec.nodes.length, free=spec.nodes.flatMap(({pinned},i)=>pinned?[]:[i]), pins=spec.nodes.flatMap(({pinned},i)=>pinned?[i]:[]), some=(list,p)=>list.filter(()=>chance(p));
  const model=createSpringLattice(spec);let wind;
  return Array.from({length:ticks},()=>{
    if(chance(.03)){const by=chance(.1)?[0,0]:[whole(-9,9),whole(-9,9),whole(-9,9)];try{model.rebase(by);}catch{/* refused, and so it will be */}return {rebase:by};}
    if(chance(.1)&&spec.air)wind=chance(.3)?undefined:chance(.6)?vector(6):Array.from({length:3*(spec.faces?.length??0)},()=>between(-4,4));
    const input={...(chance(.2)&&{forces:some(free,.3).map(node=>({node,force:vector(.3)}))}),...(chance(.2)&&{impulses:some(free,.3).map(node=>({node,impulse:vector(.003)}))}),
      ...(pins.length&&chance(.4)&&{pins:some(pins,.7).map(node=>({node,position:model.state().positions[node].map(v=>v+between(-.004,.004))}))}),...(wind&&{wind})};
    if(chance(.04)){const pieces=model.components(), piece=whole(0,Math.max(...pieces)), nodes=pieces.flatMap((p,i)=>p===piece?[i]:[]);input.retire=chance(.8)?nodes:nodes.slice(1);}
    // One thing wrong at a time: which of two is told first is nobody's concern.
    if(chance(.03)){for(const key of Object.keys(input))delete input[key];Object.assign(input,one([{forces:[{node:n,force:[0,0,0]}]},{forces:[{node:0,force:[0,0,1e9]}]},{pins:[{node:free[0]??0,position:[0,0,0]}]},{wind:[1,2]},{impulses:[{node:0,impulse:[0,0,0],why:1}]},{retire:[n+3]},{retire:[0,0]}]));}
    const row={input,...(chance(.2)&&{look:true}),...(chance(.2)&&{tell:true})};
    try{model.step(input);}catch{/* the same */}
    return row;
  });
}

const cases=[], refused=error=>({refused:error.message});
while(cases.length<260){
  let spec;
  if(chance(.5))spec=netOf();
  else{const {shape,options}=shapeOf();spec=make[shape](options);if(chance(.3)&&spec.bends)spec.bends=spec.bends.map(bend=>({...bend,yield:between(.02,.5)}));}
  if(stableStep(spec)<spec.dt)continue;
  cases.push({kind:'lattice',spec,script:scriptOf(spec,whole(10,90))});
}
for(let i=0;i<150;i++)cases.push({kind:'shape',...shapeOf()});
for(const options of [{segments:0},{segments:3,direction:[0,0,0]},{segments:3,spacing:0},{segments:3,bend:-1}])cases.push({kind:'shape',shape:'rope',options:{...forShape(),mass:1,stiffness:1,...options}});
for(const options of [{columns:0,rows:2},{columns:2,rows:5000},{columns:100,rows:100},{columns:2,rows:2,shear:-1}])cases.push({kind:'shape',shape:'sheet',options:{...forShape(),mass:1,stiffness:1,...options}});
cases.push({kind:'shape',shape:'cloth',options:{...forShape(),columns:3,rows:3,young:0,thickness:1e-3,density:300}});
// Documents with one thing wrong with them.
for(let i=0;i<160;i++){
  const spec=netOf(), wrong=structuredClone(spec), spoil=(object,key,value)=>{object[key]=value;}, link=one(wrong.links), bend=one(wrong.bends??[]), node=one(wrong.nodes);
  one([()=>spoil(wrong,'format','this.spring-lattice/2'),()=>spoil(wrong,'dt',0),()=>spoil(wrong,'dt','1'),()=>spoil(wrong,'gravity',[0,1]),()=>spoil(wrong,'integrator','rk4'),()=>spoil(wrong,'nodes',[]),()=>spoil(wrong,'links',null),()=>spoil(wrong,'bends',3),()=>spoil(wrong,'tide',1),
    ()=>spoil(node,'mass',-1),()=>spoil(node,'position',[0,0,2e6]),()=>spoil(node,'pinned',1),()=>spoil(node,'charge',1),()=>link&&spoil(link,'b',link.a),()=>link&&wrong.links.push({...link,a:link.b,b:link.a}),()=>link&&spoil(link,'stiffness',null),()=>link&&Object.assign(link,{toughness:1,breakStrain:undefined}),()=>link&&spoil(link,'rest',0),
    ()=>bend&&spoil(bend,'c',99),()=>bend&&spoil(bend,'rest',2.1),()=>bend&&spoil(bend,'yield',0),()=>spoil(wrong,'faces',[[0,0,1]]),()=>spoil(wrong,'air',{}),()=>spoil(wrong,'air',{density:1,wind:2}),()=>spoil(wrong,'contact',{radius:0}),()=>spoil(wrong,'contact',{radius:1,friction:-1})])();
  cases.push({kind:'lattice',spec:JSON.parse(JSON.stringify(wrong)),script:[{input:{}}]});
}
for(let i=0;i<120;i++){
  const kind=one(['explicit','foreseen','iterated']), dt=1/480, slow=()=>kind==='iterated'?dt:dt*one([1,2,3,4,6]), sides=[], links=[];
  for(let k=0;k<whole(1,3);k++)sides.push({id:'point'+k,mass:between(.05,2),position:vector(.5),velocity:vector(1),period:slow(),...(chance(.5)&&{own:between(0,300)})});
  if(chance(.7)||sides.length<2){
    const spec=ropeLattice({dt,gravity:[0,-9.81,0],segments:whole(1,9),spacing:.05,mass:between(.01,.05),stiffness:between(50,900),damping:between(0,.1),direction:vector(1),pinned:chance(.5)?[0]:[],...(chance(.3)&&{contact:{radius:.02}})});
    sides.splice(whole(0,sides.length),0,{id:'net',spec,pace:sides.reduce((all,{period})=>{const stride=Math.round(period/dt), gcd=(a,b)=>b?gcd(b,a%b):a;return all/gcd(all,stride)*stride;},1)});
  }
  const net=sides.find(({spec})=>spec), points=sides.filter(({mass})=>mass), hard=()=>({stiffness:between(0,kind==='iterated'?20000:200),damping:between(0,kind==='iterated'?50:.5)});
  if(net)for(let k=0;k<whole(1,3);k++)links.push({between:['net',one(points).id],node:whole(net.spec.nodes[0].pinned?1:0,net.spec.nodes.length-1),...hard()});
  if(points.length>1&&(chance(.6)||!links.length))links.push({between:[points[0].id,points[1].id],...hard(),...(kind!=='iterated'&&chance(.4)&&{after:points[whole(0,1)].id})});
  if(!links.length)continue;
  const scheme=kind==='iterated'?{kind,tolerance:one([1e-12,1e-9]),most:chance(.1)?2:50,weight:one([.5,.5,1])}:{kind};
  cases.push({kind:'network',network:{dt,sides,links,scheme},turns:whole(4,40),windows:whole(1,3),...(net&&chance(.6)&&{to:'net',given:{...(net.spec.nodes[0].pinned&&{pins:[{node:0,position:vector(.02)}]}),...(chance(.3)&&{forces:[{node:1,force:vector(.2)}]})}})});
}

// Two or three that drag each other until they go as one: what is left to pass on is the last digits of what they have.
for(let i=0;i<20;i++){
  const dt=1/480, sides=Array.from({length:whole(2,3)},(_,k)=>({id:'point'+k,mass:between(.05,2),position:vector(.5),velocity:vector(1),period:dt}));
  const links=sides.slice(1).map(({id},k)=>({between:['point'+k,id],stiffness:0,damping:between(1,2)*10**whole(1,5)}));
  cases.push({kind:'network',network:{dt,sides,links,scheme:{kind:'iterated',tolerance:one([1e-12,1e-9]),most:50,weight:one([.5,1])}},turns:whole(100,400),windows:1});
}
// What each is drawn with: in a few poses, some of them flat on itself, with anything broken and anyone gone.
for(let i=0;i<160;i++){
  const net=chance(.4), {shape,options:asked}=net?{}:shapeOf(), spec=net?netOf():make[shape](asked), n=spec.nodes.length, squares=shape==='sheet'||shape==='cloth';
  const options={...(chance(.85)&&{thickness:between(1e-3,.05)}),...(chance(.7)&&{radius:chance(.05)?0:between(1e-3,.05)}),...(chance(.6)&&{sides:one([4,8,16,32,6])}),...(squares&&chance(.7)&&{faces:sheetFaces(asked.columns,asked.rows)}),...(chance(.2)&&{uvs:Array.from({length:chance(.1)?3:2*n},()=>between(-1,2))})};
  const share=chance(.3)?0:random(), looks=Array.from({length:whole(1,5)},()=>{
    const flat=chance(.2), at=spec.nodes.flatMap(({position})=>position.map((x,k)=>flat?(k===2?x:0):x+between(-.05,.05)));
    return {places:chance(.02)?at.slice(3):at,intact:spec.links.map(()=>random()>=share),gone:chance(.6)?[]:Array.from({length:n},(_,i)=>i).filter(()=>chance(.2))};
  });
  const kept=Array.from({length:n},(_,i)=>i).filter(()=>chance(.5));
  cases.push({kind:'skin',spec,options,looks,part:{nodes:kept,links:spec.links.flatMap((_,l)=>chance(.7)?[l]:[]),places:kept.map(()=>vector(.3))}});
}

// The JavaScript side of each.
const producer=CHECKPOINT_PRODUCER, tryTo=(run,then)=>{try{return then(run());}catch(error){return refused(error);}};
function runLattice({spec,script}){
  let lattice;
  try{lattice=createSpringLattice(spec);}catch(error){return refused(error);}
  const stable=stableStep(spec), told=[];let half=null;
  script.forEach((row,at)=>{
    if(at===Math.floor(script.length/2)){half=JSON.parse(JSON.stringify(lattice.checkpoint()));const other=createSpringLattice(spec);other.restore(half);lattice=other;}
    if(row.rebase){told.push(tryTo(()=>lattice.rebase(row.rebase),()=>null));return;}
    const {input}=row, line={};
    if(row.look)line.ahead=tryTo(()=>{const {impulses,retire,...rest}=input;return lattice.ahead(rest);},ahead=>Array.from(ahead));
    try{line.broken=lattice.step(input).broken;}catch(error){Object.assign(line,refused(error));}
    if(row.tell){
      const {kinetic,elastic,potential}=lattice.energy(), {linear,angular}=lattice.momentum();
      line.figures={energy:[kinetic,elastic,potential],account:lattice.account(),linear,angular,pieces:lattice.components(),reactions:spec.nodes.flatMap(({pinned},i)=>pinned?[tryTo(()=>lattice.reaction(i,input.wind?{wind:input.wind}:{}),force=>force)]:[])};
    }
    told.push(line);
  });
  return {signature:lattice.signature,stable:Number.isFinite(stable)?stable:null,told,half,end:lattice.checkpoint()};
}
function runShape({shape,options}){
  try{
    const spec=make[shape](options), lattice=createSpringLattice(spec);
    return {signature:lattice.signature,nodes:spec.nodes.length};
  }catch(error){return refused(error);}
}
function runNetwork({network:{dt,sides,links,scheme},turns,windows,to,given}){
  const build=checkpoint=>createCouplingNetwork({dt,scheme,quantities:[{name:'momentum',unit:'kg·m/s',components:3}],sides:sides.map(({spec,pace,...point})=>spec?latticeSide(spec,{id:point.id,pace,turns:false}):pointSide(point)),
    links:links.map(({between,node,stiffness,damping,after})=>({between,quantity:'momentum',law:node===undefined?strut({stiffness,damping}):tether({node,stiffness,damping}),...(after&&{after})}))},checkpoint?{checkpoint}:{});
  let network;
  try{network=build();}catch(error){return refused(error);}
  const told=[];
  for(let turn=0;turn<turns;turn++){
    if(turn===Math.floor(turns/2))network=build(JSON.parse(JSON.stringify(network.checkpoint())));
    try{
      const {passed,residual,iterations=0,miss=0}=network.advance(network.tick,{windows,...(to&&{given:{[to]:given}})});
      told.push({passed:passed.map(({momentum})=>momentum),residual:Object.values(residual).map(left=>left&&left.momentum),iterations,miss});
    }catch(error){told.push(refused(error));break;}
  }
  return {signature:network.signature,manifest:network.manifest,told,end:network.checkpoint()};
}

function runSkin({spec,options,looks,part}){
  let skin;
  try{skin=createLatticeSkin(spec,options);}catch(error){return refused(error);}
  const plain=({positions,normals,uvs,indices,low,high},vertices=positions.length/3)=>({positions:Array.from(positions.subarray(0,3*vertices)),normals:Array.from(normals.subarray(0,3*vertices)),uvs:Array.from(uvs),indices:Array.from(indices),low,high});
  const told=looks.map(({places,intact,gone})=>tryTo(()=>skin.update(places,{intact,gone}),changed=>({changed,...plain(skin,skin.vertices)})));
  return {told,part:plain(skin.part(part)),node:JSON.stringify(latticeNode('a "net"',skin.part(part),{material:'silk'}))};
}

// The first place where two answers differ, and what is there.
function same(theirs,mine,label){
  if(JSON.stringify(theirs)===JSON.stringify(mine))return;
  const go=(a,b,path)=>{
    if(a&&b&&typeof a==='object'&&typeof b==='object'&&Array.isArray(a)===Array.isArray(b)){
      const keys=Object.keys(a), others=Object.keys(b);
      if(keys.join()!==others.join())return path+': '+keys+' ≠ '+others;
      for(const key of keys){const found=go(a[key],b[key],path+'.'+key);if(found)return found;}
      return null;
    }
    return Object.is(a,b)||JSON.stringify(a)===JSON.stringify(b)?null:path+': native '+JSON.stringify(a)?.slice(0,200)+', JavaScript '+JSON.stringify(b)?.slice(0,200);
  };
  fail(label+go(theirs,mine,''));
}
const root=fileURLToPath(new URL('..',import.meta.url)), own=process.env.THIS_3D_LATTICE_CASES;
const command=own?[own,[]]:['cargo',['run','--release','--locked','--quiet','-p','this-3d-lattice','--example','lattice_cases']];
const done=spawnSync(command[0],command[1],{cwd:root,input:JSON.stringify({producer,cases}),encoding:'utf8',maxBuffer:1<<30});
if(done.status!==0){console.error(done.stderr);process.exit(1);}
const native=JSON.parse(done.stdout), tally={ticks:0,broken:0,left:0,folded:0,collided:0,blown:0,refusals:0,windows:0,tries:0,drawn:0};
equal(native.length,cases.length);
cases.forEach((each,at)=>{
  const mine={lattice:runLattice,shape:runShape,network:runNetwork,skin:runSkin}[each.kind](each), theirs=native[at], label=each.kind+' '+at;
  if(each.kind==='shape'&&!mine.refused){
    equal(theirs.signature,mine.signature,label);
    // And the document that the native twin tells is one that JavaScript reads as the same.
    equal(createSpringLattice(JSON.parse(JSON.stringify({format:LATTICE_FORMAT,...theirs.spec},(key,value)=>value===null?undefined:value))).signature,mine.signature,label);
    return;
  }
  const {told:rows=[],...rest}=mine, {told:others=[],...left}=theirs;
  rows.forEach((row,tick)=>same(others[tick],JSON.parse(JSON.stringify(row)),label+', tick '+tick));
  equal(others.length,rows.length,label);
  same(left,JSON.parse(JSON.stringify(rest)),label);
  if(mine.refused||rows.some(row=>row?.refused))tally.refusals++;
  if(each.kind==='lattice'&&mine.end){
    const {ledger,gone=[]}=mine.end;
    tally.ticks+=mine.end.tick;tally.broken+=rows.reduce((sum,row)=>sum+(row?.broken?.length??0),0);tally.left+=gone.length;tally.folded+=ledger.folded>0?1:0;tally.collided+=ledger.collided!==0?1:0;tally.blown+=ledger.wind!==0?1:0;
  }
  if(each.kind==='skin')for(const row of rows)tally.drawn+=(row.indices?.length??0)/3;
  if(each.kind==='network'&&mine.end){tally.windows+=mine.end.tick;tally.tries+=rows.reduce((sum,row)=>sum+(row.iterations??0),0);}
});
// The corpus went through all of it.
for(const [what,least] of Object.entries({ticks:5000,broken:200,left:100,folded:20,collided:30,blown:40,refusals:120,windows:1000,tries:1000,drawn:20000}))ok(tally[what]>=least,what+': '+tally[what]);
console.log('Lattice parity: '+cases.length+' cases to the bit. '+Object.entries(tally).map(([what,many])=>what+' '+many).join(', ')+'.');
