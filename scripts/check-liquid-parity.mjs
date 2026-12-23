// One corpus of liquids through crates/liquid and through its JavaScript twins:
// coupons of every closure, handed all they ask for or less; films on trays of
// any slope, given to and taken from; trays with a coupon, shut, sealed, off
// the grid, at any stride; and what a renderer is handed of them. What comes of
// them must be the same text, and so the same bits; what one refuses the other
// must refuse, in the same words.
import {equal, fail, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createCouplingNetwork} from '../web/src/coupling-network.js';
import {CHECKPOINT_PRODUCER} from '../web/src/checkpoint-producer-generated.js';
import {filmMaterial, filmSceneNode, filmTransmission} from '../web/presentation/film-scene.js';
import {POROUS_FORMAT, createPorousCoupon} from '../web/src/porous-coupon.js';
import {cosine, exponential, logarithm, power, sine} from '../web/src/portable-math.js';
import {createThinFilm2D} from '../web/src/thin-film.js';
import {VOLUME, trayRecipe} from '../web/support/tray-recipe.mjs';

let seed=0x1f123bb5;
const random=()=>{seed^=seed<<13;seed>>>=0;seed^=seed>>>17;seed^=seed<<5;seed>>>=0;return seed/4294967296;};
const between=(a,b)=>a+(b-a)*random(), whole=(a,b)=>Math.floor(between(a,b+1)), one=list=>list[whole(0,list.length-1)], chance=p=>random()<p, many=(n,of)=>Array.from({length:n},(_,i)=>of(i)), scale=(a,b)=>10**between(a,b);
const cases=[], refused=error=>({refused:error.message}), tryTo=(run,then=v=>v)=>{let value;try{value=run();}catch(error){return refused(error);}return then(value);};

// --- What each is asked.
cases.push({kind:'sums',of:many(4000,()=>[chance(.02)?one([1,Math.SQRT2,2,1e-310,1e300]):scale(-9,9),chance(.05)?between(-740,708):between(-30,30)])});
const closureOf=()=>one([()=>({kind:'front',suction:between(0,2e4)}),()=>({kind:'linear',suction:between(0,2e4),layers:whole(2,24)}),()=>({kind:'brooks-corey',entry:between(0,2e4),lambda:between(.3,6),layers:whole(2,24)})])();
const couponOf=()=>({format:POROUS_FORMAT,areas:many(whole(1,6),()=>scale(-6,-3)),thickness:between(1e-3,.02),porosity:between(.1,.9),permeability:chance(.1)?0:scale(-14,-11),viscosity:scale(-3,0),closure:closureOf()});
for(let i=0;i<160;i++){const spec=couponOf();cases.push({kind:'coupon',spec,script:many(whole(3,14),()=>({dt:scale(-1,1.5),share:spec.areas.map(()=>chance(.5)?1:chance(.03)?1.1:chance(.03)?-.1:between(0,1))}))});}
for(let i=0;i<80;i++){
  const wrong=couponOf(), spoil=(key,value)=>{wrong[key]=value;};
  one([()=>spoil('format','x'),()=>spoil('areas',[]),()=>spoil('areas',[0]),()=>spoil('areas','1'),()=>spoil('thickness',0),()=>spoil('thickness',null),()=>spoil('porosity',1),()=>spoil('permeability',-1),()=>spoil('viscosity',0),()=>spoil('tide',1),()=>spoil('closure',3),()=>spoil('closure',{kind:'sponge'}),
    ()=>spoil('closure',{kind:'front',suction:-1}),()=>spoil('closure',{kind:'front',suction:1,layers:3}),()=>spoil('closure',{kind:'linear',suction:1,layers:1}),()=>spoil('closure',{kind:'linear',suction:1,layers:2.5}),()=>spoil('closure',{kind:'brooks-corey',entry:1,lambda:0,layers:4}),()=>spoil('closure',{kind:'brooks-corey',entry:1,lambda:1,layers:400})])();
  cases.push({kind:'coupon',spec:wrong,script:[]});
}
const filmOf=()=>{
  const nx=whole(4,18), ny=whole(1,10), width=between(.05,.4), slope=between(-.4,1.2), dy=width/ny, first=whole(0,ny-1), last=whole(first,ny-1);
  return {nx,ny,length:between(.1,.8),width,slope,...(chance(.7)&&{gravity:between(0,12)}),viscosity:scale(-5,-3),...(slope>0&&chance(.6)&&{inflow:scale(-7,-5)}),...(slope>0&&chance(.6)&&{outlet:{from:first*dy,to:(last+1)*dy}}),
    thickness:chance(.4)?between(0,2e-3):many(nx*ny,()=>chance(.3)?0:between(0,3e-3))};
};
for(let i=0;i<160;i++){
  const spec=filmOf(), n=spec.nx*spec.ny;
  cases.push({kind:'thin',spec,script:many(whole(3,12),()=>{const cells=many(n,c=>c).filter(()=>chance(.15));return {dt:scale(-2,.5),...(chance(.6)&&{exchange:cells.map(cell=>({cell,volume:chance(.02)?-1e-3:between(0,3e-8)}))})};})});
}
for(let i=0;i<60;i++){
  const wrong=filmOf(), spoil=(key,value)=>{wrong[key]=value;};
  one([()=>spoil('nx',3),()=>spoil('ny',0),()=>spoil('nx',600),()=>spoil('length',0),()=>spoil('slope',2),()=>spoil('viscosity',0),()=>spoil('gravity',-1),()=>spoil('inflow',-1),()=>spoil('tide',1),()=>spoil('thickness',[1]),()=>spoil('thickness',null),()=>spoil('thickness',11),()=>spoil('outlet',{from:0}),
    ()=>{spoil('slope',.2);spoil('outlet',{from:0,to:wrong.width/wrong.ny/2});},()=>{spoil('slope',.2);spoil('outlet',{from:wrong.width/wrong.ny/3,to:wrong.width});if(wrong.ny===1)spoil('outlet',3);},()=>{spoil('slope',-.2);spoil('inflow',1e-6);delete wrong.outlet;},()=>{spoil('slope',-.2);delete wrong.inflow;spoil('outlet',{from:0,to:wrong.width});}])();
  cases.push({kind:'thin',spec:wrong,script:[]});
}
for(let i=0;i<60;i++){
  const nx=one([12,18,24]), ny=nx/2, x=between(.2,.3), y=between(.05,.15);
  cases.push({kind:'tray',turns:whole(4,60),windows:whole(1,3),options:{nx,ny,dt:one([.05,.1,.2]),filmStride:one([1,1,2,3]),closure:one(['front','linear','brooks-corey']),layers:whole(3,16),...(chance(.3)&&{outlet:false}),...(chance(.1)&&{permeability:0}),...(chance(.1)&&{suction:0}),...(chance(.1)&&{gravity:0}),...(chance(.2)&&{inflow:0}),
    ...(chance(.7)&&{thickness:between(0,2e-3)}),...(chance(.5)&&{rectangle:{x:[x,x+between(.02,.2)],y:[y,y+between(.02,.12)]}})}});
}
cases.push({kind:'tray',turns:3,windows:1,options:{rectangle:{x:[.2,.7],y:[.1,.2]}}});
for(let i=0;i<120;i++){
  const nx=whole(2,14), ny=whole(2,14), dry=chance(.1)?1:between(0,.4);
  cases.push({kind:'scene',field:{nx,ny,dx:between(.005,.05),dy:between(.005,.05),thickness:many(nx*ny,()=>chance(dry)?0:between(0,3e-3)),tick:whole(0,900)},wet:one([1e-6,1e-4,1e-3]),slope:between(-1.5,1.5),position:many(3,()=>between(-2,2)),
    light:{thickness:between(0,.01),cosIncidence:between(.01,1),ior:between(1,2.3),attenuationColor:many(3,()=>between(.05,1)),attenuationDistance:scale(-3,0)}});
}

// --- The JavaScript side of each.
const producer=CHECKPOINT_PRODUCER, plain=value=>JSON.parse(JSON.stringify(value));
const run={
  sums:({of})=>of.map(([x,y])=>[exponential(y),logarithm(x),power(x,y),sine(y),cosine(y)]),
  coupon({spec,script}){
    let coupon;try{coupon=createPorousCoupon(spec);}catch(error){return refused(error);}
    const told=script.map(({dt,share},at)=>{
      if(at===Math.floor(script.length/2))coupon=createPorousCoupon(spec,{checkpoint:plain(coupon.checkpoint())});
      return tryTo(()=>coupon.demand(dt),demand=>tryTo(()=>coupon.advance(dt,demand.map((v,i)=>v*share[i])),r=>[r.time,r.absorbed,r.substeps,r.stored,r.received,r.capacity,r.residual]));
    });
    return {told,held:coupon.state().held,end:coupon.checkpoint()};
  },
  thin({spec,script}){
    let film;try{film=createThinFilm2D(spec);}catch(error){return refused(error);}
    const kept=()=>{const saved=film.checkpoint();return {...saved,thickness:Array.from(saved.thickness)};};
    const told=script.map(({dt,exchange},at)=>{
      if(at===Math.floor(script.length/2)){const {thickness,...rest}=spec;film=createThinFilm2D({...rest,snapshot:plain(kept())});}
      return tryTo(()=>film.advance(dt,exchange?{exchange}:undefined),r=>[r.time,r.substeps,r.inflow,r.outflow,r.exchange,r.volume,r.residual]);
    });
    return {told,end:kept()};
  },
  tray({options,turns,windows}){
    const build=checkpoint=>{const {filmSide,couponSide,law,dt}=trayRecipe(options);return createCouplingNetwork({dt,quantities:[VOLUME],sides:[filmSide,couponSide],links:[{between:['film','coupon'],quantity:VOLUME.name,law}]},checkpoint?{checkpoint}:{});};
    return through(build,turns,windows);
  },
  scene({field,wet,slope,position,light}){
    return {node:tryTo(()=>filmSceneNode(field,{wet,slope,position,material:'liquid'})),material:tryTo(()=>filmMaterial({id:'liquid',ior:light.ior,attenuationColor:light.attenuationColor,attenuationDistance:light.attenuationDistance})),
      light:tryTo(()=>filmTransmission(light),t=>[t.reflectance,t.cosRefracted,t.chord,...t.crossing,...t.transmitted,...t.reflected])};
  },
};
function through(build,turns,windows){
  let network;try{network=build();}catch(error){return refused(error);}
  const told=[], figure=figures=>Object.values(figures)[0][0]??Object.values(figures)[0];
  for(let turn=0;turn<turns;turn++){
    if(turn===Math.floor(turns/2))network=build(plain(network.checkpoint()));
    try{const {passed,residual}=network.advance(network.tick,{windows});told.push({passed:passed.map(figure),residual:Object.values(residual).map(figure)});}
    catch(error){told.push(refused(error));break;}
  }
  return {signature:network.signature,manifest:network.manifest,told,end:network.checkpoint()};
}

// --- Side by side: the first place where two answers differ, and what is there.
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
const root=fileURLToPath(new URL('..',import.meta.url)), own=process.env.THIS_3D_LIQUID_CASES;
const command=own?[own,[]]:['cargo',['run','--release','--locked','--quiet','-p','this-3d-liquid','--example','liquid_cases']];
const done=spawnSync(command[0],command[1],{cwd:root,input:JSON.stringify({producer,cases}),encoding:'utf8',maxBuffer:1<<30});
if(done.status!==0){console.error(done.stderr);process.exit(1);}
const native=JSON.parse(done.stdout), tally={refusals:0,steps:0,partial:0,windows:0,passed:0,quads:0};
equal(native.length,cases.length);
cases.forEach((each,at)=>{
  const mine=plain(run[each.kind](each)), label=each.kind+' '+at;
  same(native[at],mine,label);
  if(mine.refused||mine.told?.some(row=>row?.refused)||mine.node?.refused)tally.refusals++;
  if(each.kind==='coupon'&&mine.told){tally.steps+=mine.told.length;tally.partial+=each.script.reduce((sum,{share})=>sum+share.filter(v=>v<1).length,0);}
  if(each.kind==='thin'&&mine.told)tally.steps+=mine.told.reduce((sum,row)=>sum+(row.refused?0:row[1]),0);
  if(each.kind==='tray'&&mine.end){tally.windows+=mine.end.tick;tally.passed+=mine.told.filter(row=>row.passed?.[0]>0).length;}
  if(each.kind==='scene')tally.quads+=mine.node?.quads??0;
});
// The corpus went through all of it.
for(const [what,least] of Object.entries({refusals:140,steps:5000,partial:900,windows:2000,passed:900,quads:1200}))ok(tally[what]>=least,what+': '+tally[what]);
console.log('Liquid parity: '+cases.length+' cases to the bit. '+Object.entries(tally).map(([what,many])=>what+' '+many).join(', ')+'.');
