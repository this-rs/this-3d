// One corpus of liquids through crates/liquid and through its JavaScript twins:
// coupons of every closure, handed all they ask for or less; films on trays of
// any slope, given to and taken from; trays with a coupon, shut, sealed, off
// the grid, at any stride; films with a surface that pulls, an edge of their
// own, holes and islands; bodies of any closure and outline, wetted, drained,
// dried and handed what they get; and what a renderer is handed. What comes of
// them must be the same text, and so the same bits; what one refuses the other
// must refuse, in the same words.
import {equal, fail, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createCouplingNetwork} from '../web/src/coupling-network.js';
import {CHECKPOINT_PRODUCER} from '../web/src/checkpoint-producer-generated.js';
import {filmMaterial, filmSceneNode, filmTransmission} from '../web/presentation/film-scene.js';
import {POROUS_FORMAT, createPorousCoupon} from '../web/src/porous-coupon.js';
import {FILM_FORMAT, createFilm} from '../web/src/film.js';
import {LIQUID, filmSide, mediumSide, soaking} from '../web/src/liquid-sides.js';
import {cosine, exponential, logarithm, power, sine} from '../web/src/portable-math.js';
import {MEDIUM_FORMAT, createPorousMedium} from '../web/src/porous-medium.js';
import {createThinFilm2D} from '../web/src/thin-film.js';
import {trayRecipe as fineTray} from '../web/support/spill-recipe.mjs';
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

// Second order: shapes anywhere on the grid, an edge of its own, a bed, a slip.
const roundOf=(length,width,least)=>{const radius=between(least,.45*Math.min(length,width));return {x:between(radius,length-radius),y:between(radius,width-radius),radius};};
const cornersOf=(length,width)=>{const n=whole(3,7), x=between(.3,.7)*length, y=between(.3,.7)*width, wide=between(.1,.28)*Math.min(length,width);let turn=between(0,6);const points=many(n,()=>{turn+=2*Math.PI/n*between(.7,1.2);const r=wide*between(.6,1);return [x+r*Math.cos(turn),y+r*Math.sin(turn)];});return {points:chance(.5)?points:points.reverse()};};
const filmOf2=()=>{
  const nx=whole(4,20), ny=whole(1,9), length=between(.05,.4), width=between(.03,.3), slope=chance(.2)?0:between(-.3,1), pulls=chance(.6), n=nx*ny, shapes=ny>2&&nx>5?whole(0,2):0, thick=between(1e-4,2e-3);
  const [first,second]=[many(shapes>0?1:0,()=>chance(.5)?roundOf(length,width,1e-3):cornersOf(length,width)),many(shapes>1?1:0,()=>chance(.5)?roundOf(length,width,1e-3):cornersOf(length,width))];
  return {format:FILM_FORMAT,nx,ny,length,width,slope,viscosity:scale(-5,-3),...(chance(.2)&&{gravity:between(0,12)}),...(pulls&&{tension:scale(-6,-4)}),...(pulls&&chance(.6)&&{contact:{...(chance(.8)&&{angle:between(0,.8)}),precursor:scale(-4.3,-3.5)}}),...(chance(.3)&&{slip:scale(-6,-4)}),
    ...(chance(.2)&&{bed:many(n,()=>between(0,5e-4))}),...(slope>0&&chance(.4)&&{inflow:scale(-7.5,-6)}),...(slope>0&&chance(.4)&&{outlet:{from:between(0,.4)*width,to:between(.6,1)*width}}),...(first.length&&{holes:first}),...(second.length&&{islands:second}),...(chance(.3)&&{tolerance:scale(-4,-2)}),
    ...(chance(.9)&&{thickness:chance(.4)?thick:many(n,()=>chance(.3)?0:between(0,thick))})};
};
for(let i=0;i<170;i++){
  const spec=filmOf2(), n=spec.nx*spec.ny;
  cases.push({kind:'film',spec,script:many(whole(2,7),()=>{const cells=many(n,c=>c).filter(()=>chance(.1));return {dt:scale(-2,.3),...(chance(.5)&&{exchange:cells.map(cell=>({cell,volume:chance(.03)?-1e-4:between(0,2e-8)}))}),...(spec.slope>0&&chance(.2)&&{inflow:scale(-7,-6)})};})});
}
for(let i=0;i<80;i++){
  const wrong=filmOf2(), spoil=(key,value)=>{wrong[key]=value;}, disc={x:wrong.length/2,y:wrong.width/2,radius:wrong.width/9};
  one([()=>spoil('format','x'),()=>spoil('nx',3),()=>spoil('ny',1.5),()=>spoil('length',null),()=>spoil('slope',2),()=>spoil('viscosity',0),()=>spoil('tension',2),()=>spoil('inflow',-1),()=>spoil('tolerance',1),()=>spoil('tide',1),()=>{delete wrong.tension;spoil('contact',{precursor:1e-4});},()=>spoil('contact',{precursor:1e-4,angel:1}),()=>spoil('contact',3),
    ()=>spoil('bed',[1]),()=>spoil('bed',11),()=>spoil('thickness',[1]),()=>spoil('thickness',11),()=>spoil('outlet',{from:.1,to:0}),()=>{spoil('slope',-.1);delete wrong.outlet;spoil('inflow',1e-6);},()=>spoil('holes',3),()=>spoil('holes',[{x:0,y:0}]),()=>spoil('holes',[{x:0,y:0,radius:.01}]),()=>spoil('holes',[{points:[[0,0],[1,0]]}]),()=>spoil('holes',[{points:[[0,0],[1e-3,1e-3],[2e-3,2e-3]]}]),
    ()=>spoil('islands',[{points:[[0,0],[1e9,0],[0,1e-3]]}]),()=>{spoil('holes',[disc]);spoil('islands',[disc]);},()=>{spoil('slope',.3);spoil('inflow',1e-6);spoil('holes',[]);spoil('islands',[{points:[[0,0],[wrong.length/wrong.nx,0],[wrong.length/wrong.nx,wrong.width],[0,wrong.width]]}]);}])();
  cases.push({kind:'film',spec:wrong,script:[]});
}
const curveOf=()=>one([()=>({kind:'brooks-corey',entry:scale(2,4),lambda:between(.4,5),...(chance(.2)&&{power:between(1,12)})}),()=>({kind:'van-genuchten',suction:scale(2,4),n:between(1.2,8),...(chance(.2)&&{connectivity:between(-1,2)})}),()=>({kind:'gardner',suction:scale(2,4)}),()=>({kind:'haverkamp',suction:scale(2,4),beta:between(1.2,6),conduction:scale(2,4),gamma:between(1.5,9)})])();
// One that holds more tightly than it draws in: the same curve, some times as strong.
const tighterOf=closure=>{const by=between(1.1,3);return Object.fromEntries(Object.entries(closure).map(([key,v])=>[key,key==='entry'||key==='suction'||(closure.kind==='haverkamp'&&key==='conduction')?v*by:v]));};
const bodyOf=()=>{
  const nx=whole(1,6), ny=whole(1,5), dx=between(.005,.02), dy=between(.005,.02), closure=curveOf();
  return {format:MEDIUM_FORMAT,nx,ny,dx,dy,thickness:between(2e-3,.05),layers:whole(1,8),porosity:between(.2,.8),permeability:chance(.5)?scale(-13,-10):many(3,()=>scale(-13,-10)),closure,...(chance(.35)&&{drying:tighterOf(closure)}),viscosity:scale(-3,-1),...(chance(.3)&&{density:between(700,1400)}),...(chance(.7)&&{gravity:chance(.5)?[0,0,-9.81]:[between(-5,5),between(-5,5),-9]}),
    ...(nx*ny>3&&chance(.5)&&{footprint:chance(.5)?roundOf(nx*dx,ny*dy,.3*Math.min(nx*dx,ny*dy)):cornersOf(nx*dx,ny*dy)}),...(chance(.7)&&{saturation:between(0,1)}),...(chance(.2)&&{drained:true}),...(chance(.2)&&{tolerance:scale(-3,-1)})};
};
const told=(count,of)=>chance(.6)?of():many(count,of);
for(let i=0;i<170;i++){
  const spec=bodyOf();let model;try{model=createPorousMedium(spec);}catch{continue;}
  const under=()=>Object.fromEntries(['top','bottom','rim'].filter(()=>chance(.6)).map(name=>{const n=model.faces(name).length;return [name,one([()=>({pressure:told(n,()=>chance(.2)?null:between(-3e3,1e3)),...(chance(.3)&&{share:told(n,()=>between(0,1))}),...(chance(.4)&&{open:true})}),()=>({open:true,...(chance(.5)&&{drying:scale(-8,-5)})}),()=>({drying:told(n,()=>scale(-8,-5))}),()=>({given:many(n,()=>chance(.3)?null:between(-1,2)*1e-11)})])()];}));
  cases.push({kind:'body',spec,script:many(whole(2,6),()=>({dt:scale(-1,2),under:plainly(under())}))});
}
function plainly(sides){for(const what of Object.values(sides))if(typeof what.pressure!=='number'&&what.pressure===null)delete what.pressure;return sides;}
for(let i=0;i<80;i++){
  const wrong=bodyOf(), spoil=(key,value)=>{wrong[key]=value;};
  one([()=>spoil('format','x'),()=>spoil('nx',0),()=>spoil('layers',300),()=>spoil('dx',0),()=>spoil('porosity',2),()=>spoil('viscosity',null),()=>spoil('permeability',[1,2]),()=>spoil('permeability',1),()=>spoil('gravity',[0,0]),()=>spoil('drained',1),()=>spoil('tolerance',1),()=>spoil('tide',1),()=>spoil('footprint',{x:0}),()=>spoil('footprint',{x:0,y:0,radius:1}),()=>spoil('saturation',2),()=>spoil('saturation',[1]),
    ()=>spoil('closure',null),()=>spoil('closure',{kind:'sponge'}),()=>spoil('closure',{kind:'gardner',suction:0}),()=>spoil('closure',{kind:'gardner',suction:1,n:2}),()=>spoil('closure',{kind:'van-genuchten',suction:1,n:1}),()=>spoil('closure',{kind:'haverkamp',suction:1}),()=>spoil('closure',{kind:'brooks-corey',entry:1,lambda:99}),()=>{spoil('closure',{kind:'gardner',suction:100});spoil('drying',{kind:'gardner',suction:50});}])();
  cases.push({kind:'body',spec:wrong,script:[]});
}

// A film with a body lying on its plane, the body in as many parts for each of its cells as it likes.
for(let i=0;i<70;i++){
  const nx=whole(4,9), ny=whole(2,6), length=between(.05,.2), width=between(.04,.12), parts=whole(1,2), slope=between(0,.6), rim=chance(.5), round=roundOf(length,width,.2*Math.min(length,width)), dt=one([.05,.1]), pace=()=>dt*one([1,1,2,3]), closure=curveOf(), density=between(800,1300), mu=scale(-2.5,-1);
  const film={format:FILM_FORMAT,nx,ny,length,width,slope,viscosity:mu/density,...(rim&&{islands:[round]}),...(chance(.4)&&{tension:scale(-6,-4.5)}),thickness:between(2e-4,2e-3),...(chance(.3)&&{outlet:{from:0,to:width}})};
  if(slope===0)delete film.outlet;
  const body={format:MEDIUM_FORMAT,nx:parts*nx,ny:parts*ny,dx:length/nx/parts,dy:width/ny/parts,...((rim||chance(.6))&&{footprint:round}),thickness:between(1e-3,8e-3),layers:whole(1,4),porosity:between(.3,.6),permeability:scale(-12.5,-10.5),closure,...(chance(.3)&&{drying:tighterOf(closure)}),viscosity:mu,density,gravity:[9.81*sine(slope),0,-9.81*cosine(slope)],...(chance(.4)&&{saturation:between(.1,1)})};
  cases.push({kind:'soaked',network:{dt,film,body,density,filmPeriod:pace(),bodyPeriod:pace(),top:!rim||chance(.5),rim},turns:whole(4,20),windows:whole(1,2),...(slope>.05&&chance(.3)&&{inflow:scale(-7,-6)}),...(chance(.5)&&{weather:{...(chance(.6)&&{top:{drying:scale(-8,-6)}}),...(chance(.5)&&{bottom:{open:true}})}})});
}
cases.push({kind:'fine',nx:24,layers:8,dt:.1,turns:900},{kind:'fine',nx:12,layers:4,dt:.2,turns:200});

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
  film({spec,script}){
    let film;try{film=createFilm(spec);}catch(error){return refused(error);}
    const told=script.map(({dt,...given},at)=>{
      if(at===Math.floor(script.length/2))film=createFilm(spec,{checkpoint:plain(film.checkpoint())});
      return tryTo(()=>film.advance(dt,given),r=>({all:[r.time,r.steps,r.inflow,r.outflow,r.fall,r.exchange,r.volume,r.residual],edge:Array.from(r.edge),holes:Array.from(r.holes)}));
    });
    const {positions,indices}=film.surface();
    return {told,room:Array.from(film.room()),wet:Array.from(film.wet()),positions:Array.from(positions),indices,end:film.checkpoint()};
  },
  body({spec,script}){
    let body;try{body=createPorousMedium(spec);}catch(error){return refused(error);}
    // What is not told of a face is no number.
    const names=['top','bottom','rim'], numbers=v=>Array.isArray(v)?v.map(x=>x??NaN):v, read=under=>Object.fromEntries(Object.entries(under).map(([name,what])=>[name,Object.fromEntries(Object.entries(what).map(([key,v])=>[key,numbers(v)]))]));
    const told=script.map(({dt,under},at)=>{
      if(at===Math.floor(script.length/2))body=createPorousMedium(spec,{checkpoint:plain(body.checkpoint())});
      return tryTo(()=>body.propose(dt,read(under)),proposal=>{const {taken,dried}=proposal, r=proposal.commit();return {all:[r.time,r.steps,r.came.top,r.came.bottom,r.came.rim,r.air,r.held,r.residual],taken:names.map(name=>Array.from(taken[name])),dried:names.map(name=>Array.from(dried[name]))};});
    });
    return {told,ground:body.ground().areas,faces:names.map(name=>body.faces(name).map(({column,layer,area,over,out,at})=>[column,layer,area,...(out?[over,...out,...at]:[])])),pressure:Array.from(body.pressure(),p=>Number.isFinite(p)?p:-1e300),end:body.checkpoint()};
  },
  tray({options,turns,windows}){
    const build=checkpoint=>{const {filmSide,couponSide,law,dt}=trayRecipe(options);return createCouplingNetwork({dt,quantities:[VOLUME],sides:[filmSide,couponSide],links:[{between:['film','coupon'],quantity:VOLUME.name,law}]},checkpoint?{checkpoint}:{});};
    return through(build,turns,windows);
  },
  soaked({network:{dt,film,body,density,filmPeriod,bodyPeriod,top,rim},turns,windows,inflow,weather}){
    const build=checkpoint=>createCouplingNetwork({dt,quantities:[{name:LIQUID,unit:'m³'}],sides:[filmSide(film,{period:filmPeriod,density}),mediumSide(body,{period:bodyPeriod})],links:[{between:['film','body'],quantity:LIQUID,law:soaking({top,rim})}]},checkpoint?{checkpoint}:{});
    return through(build,turns,windows,{...(inflow&&{film:{inflow}}),...(weather&&{body:weather})});
  },
  fine:({nx,layers,dt,turns})=>through(checkpoint=>fineTray({nx,layers,dt,...(checkpoint&&{checkpoint})}),turns,1),
  scene({field,wet,slope,position,light}){
    return {node:tryTo(()=>filmSceneNode(field,{wet,slope,position,material:'liquid'})),material:tryTo(()=>filmMaterial({id:'liquid',ior:light.ior,attenuationColor:light.attenuationColor,attenuationDistance:light.attenuationDistance})),
      light:tryTo(()=>filmTransmission(light),t=>[t.reflectance,t.cosRefracted,t.chord,...t.crossing,...t.transmitted,...t.reflected])};
  },
};
function through(build,turns,windows,given={}){
  let network;try{network=build();}catch(error){return refused(error);}
  const told=[], figure=figures=>Object.values(figures)[0][0]??Object.values(figures)[0];
  for(let turn=0;turn<turns;turn++){
    if(turn===Math.floor(turns/2))network=build(plain(network.checkpoint()));
    try{const {passed,residual}=network.advance(network.tick,{windows,given});told.push({passed:passed.map(figure),residual:Object.values(residual).map(figure)});}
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
const native=JSON.parse(done.stdout), tally={refusals:0,steps:0,partial:0,windows:0,passed:0,quads:0,filmSteps:0,fallen:0,bodySteps:0,dried:0,soaked:0,givenBack:0};
equal(native.length,cases.length);
cases.forEach((each,at)=>{
  const mine=plain(run[each.kind](each)), label=each.kind+' '+at;
  same(native[at],mine,label);
  if(mine.refused||mine.told?.some(row=>row?.refused)||mine.node?.refused)tally.refusals++;
  if(each.kind==='coupon'&&mine.told){tally.steps+=mine.told.length;tally.partial+=each.script.reduce((sum,{share})=>sum+share.filter(v=>v<1).length,0);}
  if(each.kind==='thin'&&mine.told)tally.steps+=mine.told.reduce((sum,row)=>sum+(row.refused?0:row[1]),0);
  if(each.kind==='film'&&mine.told)for(const row of mine.told)if(row.all){tally.filmSteps+=row.all[1];tally.fallen+=row.all[4]>0?1:0;}
  if(each.kind==='body'&&mine.told)for(const row of mine.told)if(row.all){tally.bodySteps+=row.all[1];tally.dried+=row.all[5]>0?1:0;}
  if((each.kind==='soaked'||each.kind==='fine')&&mine.end){tally.soaked+=mine.told.filter(row=>row.passed?.[0]>0).length;tally.givenBack+=mine.told.filter(row=>row.passed?.[0]<0).length;}
  if(each.kind==='tray'&&mine.end){tally.windows+=mine.end.tick;tally.passed+=mine.told.filter(row=>row.passed?.[0]>0).length;}
  if(each.kind==='scene')tally.quads+=mine.node?.quads??0;
});
// The corpus went through all of it.
for(const [what,least] of Object.entries({refusals:140,steps:5000,partial:900,windows:2000,passed:900,quads:1200,filmSteps:4000,fallen:80,bodySteps:4000,dried:60,soaked:800,givenBack:20}))ok(tally[what]>=least,what+': '+tally[what]);
console.log('Liquid parity: '+cases.length+' cases to the bit. '+Object.entries(tally).map(([what,many])=>what+' '+many).join(', ')+'.');
