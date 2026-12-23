// Many sides, several quantities, sides read where they have got to, and
// exchanges found by iteration: against what two masses, or five, are known to do.
import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createCouplingNetwork} from '@this-rs/3d/coupling-network';
import {createCouplingPort} from '@this-rs/3d/coupling-port';
import {nodeCellDrag} from '@this-rs/3d/coupling-sides';
import {MOMENTUM,anchoredRope,rigidNet} from '../support/coupling-fixture.mjs';
import {pointSide,strut} from '../support/coupling-points.mjs';

const near=(a,b,limit,label='')=>ok(Math.abs(a-b)<=limit,label+' '+a+' for '+b+' (±'+limit+')');
const push={name:'momentum',unit:'kg·m/s'}, energy={name:'energy',unit:'J'};
const run=(network,windows,given)=>{let last;for(let n=0;n<windows;n++)last=network.advance(network.tick,given?{given}:{});return last;};
const ratios=list=>list.slice(1).map((v,i)=>list[i]/v);

test('two sides and one number: what the port does, to the last bit, whatever the periods',()=>{
  for(const [make,windows] of [[()=>rigidNet({dt:1/240,scheme:'explicit'}),80],[()=>rigidNet({dt:1/480,scheme:'relaxed',waterStride:4}),40],[()=>rigidNet({dt:1/480,scheme:'relaxed',netStride:2,waterStride:3}),20],[()=>anchoredRope({factor:1.3}),60]]){
    const {port,net,water,law}=make(), dt=port.manifest.dt;
    const network=createCouplingNetwork({dt,quantities:[MOMENTUM],sides:[net,water],links:[{between:[net.id,water.id],quantity:MOMENTUM.name,law}]});
    equal(network.manifest.window,port.manifest.window);
    for(let n=0;n<windows;n++){
      const one=port.advance(n), all=network.advance(n);
      deepEqual([all.passed[0][MOMENTUM.name][0],all.residual[net.id][MOMENTUM.name][0],all.residual[water.id][MOMENTUM.name][0]],[one.transferred,...one.residual]);
    }
    for(const {id} of [net,water])deepEqual(network.side(id),port.side(id));
    equal(network.report().links[0].passed[MOMENTUM.name][0],port.report().transferred);
  }
});

test('an exchange found by iteration: of second order, or of first, and stable however hard the two hold each other',t=>{
  // Two masses that drag each other: their difference dies as exp(−c t / μ).
  const [a,b]=[2,3], reduced=a*b/(a+b), seconds=.8, seen={};
  const pair=(dt,damping,scheme)=>createCouplingNetwork({dt,quantities:[push],sides:[pointSide({id:'a',mass:a,velocity:[1],period:dt}),pointSide({id:'b',mass:b,velocity:[-.5],period:dt})],links:[{between:['a','b'],quantity:'momentum',law:strut({damping})}],...(scheme?{scheme}:{})});
  const apart=network=>network.peek('a').velocity[0]-network.peek('b').velocity[0];
  for(const [name,scheme,order] of [['explicit',undefined,2],['implicit',{kind:'iterated',weight:1},2],['middle',{kind:'iterated'},4]]){
    const errors=[20,40,80,160].map(steps=>{const network=pair(seconds/steps,3,scheme);run(network,steps);return Math.abs(apart(network)-1.5*Math.exp(-3*seconds/reduced));});
    ok(ratios(errors).every(r=>Math.abs(r/order-1)<.12),name+' '+errors);seen[name]=errors.map(v=>+v.toExponential(1));
  }
  // Where a step is fifty times what they need to agree. Step by step they fly apart; at the end of the step they agree at once.
  const stiff=50*reduced*60;
  let wild;try{wild=apart(run_(pair(1/60,stiff),20));}catch{wild=Infinity;}
  ok(Math.abs(wild)>1e20,'step by step: '+wild);
  const calm=pair(1/60,stiff,{kind:'iterated',weight:1}), told=run(calm,1);
  near(apart(calm),1.5/51,1e-9,'one step, as the closed form of the scheme');ok(told.iterations<=4,'found in '+told.iterations+' tries');
  const middle=pair(1/60,stiff,{kind:'iterated'});
  run(middle,3);near(apart(middle),1.5*((1-25)/(1+25))**3,1e-9);
  // Momentum: what one gives the other gets, whatever the tries were.
  near(a*calm.peek('a').velocity[0]+b*calm.peek('b').velocity[0],a-b/2,1e-13);
  t.diagnostic(JSON.stringify({...seen,wild,tries:told.iterations}));
});
const run_=(network,windows)=>{run(network,windows);return network;};

test('a stiff spring between two solvers keeps its energy: ten thousand steps, each far too long for a step by step exchange',t=>{
  const [a,b]=[1,4], reduced=.8, k=1000, rate=Math.sqrt(k/reduced);
  const pair=(dt,scheme)=>createCouplingNetwork({dt,quantities:[push],sides:[pointSide({id:'a',mass:a,position:[0],velocity:[2],period:dt}),pointSide({id:'b',mass:b,position:[0],velocity:[0],period:dt})],links:[{between:['a','b'],quantity:'momentum',law:strut({stiffness:k})}],...(scheme?{scheme}:{})});
  const total=network=>{const [p,q]=['a','b'].map(id=>network.peek(id));return .5*a*p.velocity[0]**2+.5*b*q.velocity[0]**2+.5*k*(p.position[0]-q.position[0])**2;};
  const dt=6/rate, long=pair(dt,{kind:'iterated',tolerance:1e-14}), before=total(long);
  let worst=0;for(let n=0;n<10_000;n++){run(long,1);worst=Math.max(worst,Math.abs(total(long)/before-1));}
  ok(worst<1e-9,'energy within '+worst);
  // Its beat is that of the scheme, tan(ω′ dt/2) = ω dt/2; and that of the spring as the step gets shorter.
  const beat=2*Math.atan(3), again=pair(dt,{kind:'iterated',tolerance:1e-14}), first=2/rate*3/Math.tan(beat/2);
  for(let n=1;n<=60;n++){run(again,1);near(again.peek('a').velocity[0]-again.peek('b').velocity[0],2*Math.cos(beat*n),1e-9,'step '+n);}
  near(first,2/rate,1e-12);
  const errors=[50,100,200,400].map(steps=>{const network=pair(.3/steps,{kind:'iterated'});run(network,steps);return Math.abs(network.peek('a').position[0]-network.peek('b').position[0]-2/rate*Math.sin(rate*.3));});
  ok(ratios(errors).slice(1).every(r=>Math.abs(r/4-1)<.15),'second order '+errors);
  // Step by step, energy is made: a little when the step is short, without end when it is long.
  const short=pair(.2/rate);run(short,200);ok(total(short)/before>1.5,'made: '+total(short)/before);
  t.diagnostic(JSON.stringify({worst,errors,made:total(short)/before}));
});

test('two that have come to agree go on: what they still pass each other is the last digits of what they hold',()=>{
  // Two tanks joined by a pipe. Their difference dies, and then there is nothing left to iterate on but rounding.
  const tank=(id,level)=>({id,observes:'tank',period:.1,exchanges:{volume:1},resolution:{period:.1},identity:id,initial:()=>({level}),view:state=>state,amount:({level})=>({volume:level}),supplied:()=>({volume:0}),advance:({level},{volume})=>({level:level+volume[0]}),encode:state=>state,decode:state=>state});
  for(const [weight,flow,wanted] of [[.5,.2,2e-15],[.5,20,2e-15],[.5,200,1e-12],[1,.2,1e-14],[1,200,1e-15],[1,2e6,1e-15],[1,2e9,1e-15]]){
    const pipe={id:'pipe/1',reads:'tank',exchange(a,b,dt,intoA,intoB){const passed=10*flow*(b.level-a.level)*dt;intoA[0]+=passed;intoB[0]-=passed;}};
    const network=createCouplingNetwork({dt:.1,scheme:{kind:'iterated',weight},quantities:[{name:'volume',unit:'m³'}],sides:[tank('left',3),tank('right',1)],links:[{between:['left','right'],quantity:'volume',law:pipe}]});
    let tries=0;for(let n=0;n<3000;n++){const {iterations,miss}=network.advance(n);tries+=iterations;ok(miss<=1e-8);}
    const [left,right]=['left','right'].map(id=>network.peek(id).level);
    near(left-right,0,2*wanted,'a pipe of '+flow+', read '+weight+' after');near(left+right,4,2e-14);ok(tries<20_000,'in '+tries+' tries');
  }
  // But a law that says another thing each time it is asked is refused, however little it is about.
  let state=1;
  const fickle={id:'fickle/1',reads:'tank',exchange(a,b,dt,intoA,intoB){state=state*48271%2147483647;const passed=1e-9*(state/2147483647-.5);intoA[0]+=passed;intoB[0]-=passed;}};
  throws(()=>createCouplingNetwork({dt:.1,scheme:'iterated',quantities:[{name:'volume',unit:'m³'}],sides:[tank('left',3),tank('right',1)],links:[{between:['left','right'],quantity:'volume',law:fickle}]}).advance(0),/no exchange is found in 50 tries/);
});

test('five solvers in a row swing as five masses do: every mode at its own rate',()=>{
  const n=5, m=.7, k=90, seconds=1.1;
  for(const mode of [1,2,4]){
    const shape=i=>Math.cos(Math.PI*mode*(i+.5)/n), rate=2*Math.sqrt(k/m)*Math.sin(Math.PI*mode/(2*n));
    const errors=[100,200,400].map(steps=>{
      const dt=seconds/steps, ids=Array.from({length:n},(_,i)=>'m'+i), network=createCouplingNetwork({dt,quantities:[{...push,components:3}],sides:ids.map((id,i)=>pointSide({id,mass:m,position:[.1*shape(i),0,-.05*shape(i)],period:dt})),
        links:ids.slice(1).map((id,i)=>({between:[ids[i],id],quantity:'momentum',law:strut({stiffness:k})})),scheme:'iterated'});
      run(network,steps);
      return Math.max(...ids.map((id,i)=>{const {position}=network.peek(id);return Math.max(Math.abs(position[0]-.1*shape(i)*Math.cos(rate*seconds)),Math.abs(position[1]),Math.abs(position[2]+.05*shape(i)*Math.cos(rate*seconds)));}));
    });
    ok(ratios(errors).every(r=>Math.abs(r/4-1)<.1)&&errors[2]<2e-3,'mode '+mode+': '+errors);
  }
});

test('momentum in three directions and energy, in one exchange: what the drag takes from the motion warms the two',()=>{
  const [a,b]=[2,.5], c=1.2, dt=.05, reduced=a*b/(a+b);
  // What the two would exchange if left alone for a step, and its heat, shared alike.
  const law={id:'rub',reads:'point',exchange(p,q,dt,intoP,intoQ){
    const u=q.velocity.map((v,k)=>v-p.velocity[k]), fade=-Math.expm1(-c*dt/reduced), heat=.5*reduced*u.reduce((s,v)=>s+v*v,0)*-Math.expm1(-2*c*dt/reduced);
    let work=heat/2;
    u.forEach((v,k)=>{const J=reduced*v*fade;intoP.momentum[k]+=J;intoQ.momentum[k]-=J;work+=J*(p.velocity[k]+J/(2*p.mass));});
    intoP.energy[0]+=work;intoQ.energy[0]-=work;
  }};
  const quantities=[{...push,components:3},energy], sides=()=>[pointSide({id:'a',mass:a,position:[0,0,0],velocity:[1,2,-1],period:dt,heat:true}),pointSide({id:'b',mass:b,position:[0,0,0],velocity:[0,-3,.5],period:dt,heat:true})];
  const network=createCouplingNetwork({dt,quantities,sides:sides(),links:[{between:['a','b'],quantities:['momentum','energy'],law}]});
  run(network,40);
  const [p,q]=['a','b'].map(id=>network.peek(id)), u2=1+25+2.25, t=2;
  [0,1,2].forEach(k=>near(p.velocity[k]-q.velocity[k],[1,5,-1.5][k]*Math.exp(-c*t/reduced),1e-13));
  near(p.warmth,.25*reduced*u2*-Math.expm1(-2*c*t/reduced),1e-12);near(q.warmth,p.warmth,1e-12);
  const total=[p,q].reduce((sum,state,i)=>sum+state.warmth+state.velocity.reduce((s,v)=>s+.5*[a,b][i]*v*v,0),0);
  near(total,.5*a*6+.5*b*9.25,1e-12);
  // One of them made of nothing: refused, and told which.
  for(const [spoil,what] of [[into=>{into.momentum[1]*=1.01;},'momentum'],[into=>{into.energy[0]+=1e-3;},'energy']]){
    const bad=createCouplingNetwork({dt,quantities,sides:sides(),links:[{between:['a','b'],quantities:['momentum','energy'],law:{...law,exchange(p,q,dt,intoP,intoQ){law.exchange(p,q,dt,intoP,intoQ);spoil(intoQ);}}}]});
    throws(()=>bad.advance(0),new RegExp('not conservative: '+what+' between a and b'));equal(bad.tick,0);
  }
  // The same through an iteration.
  const middle=createCouplingNetwork({dt,quantities,sides:sides(),links:[{between:['a','b'],quantities:['momentum','energy'],law}],scheme:'iterated'});
  run(middle,40);
  const after=['a','b'].map(id=>middle.peek(id));near(after.reduce((sum,{warmth,velocity},i)=>sum+warmth+velocity.reduce((s,v)=>s+.5*[a,b][i]*v*v,0),0),total,1e-10);
});

test('shares that all but cancel are judged by what they were, and a leak is still a leak',()=>{
  // One adds a tenth, two tenths and minus three in one order, and the other in another: what is left of them is rounding.
  const pair=(moved,leak=0)=>createCouplingNetwork({dt:.1,quantities:[push],sides:['a','b'].map(id=>pointSide({id,mass:1,velocity:[0],period:.1})),links:[{between:['a','b'],quantity:'momentum',law:{id:'shares/1',reads:'point',exchange(a,b,dt,intoA,intoB){
    for(const share of [.1,.2,-.3])intoA[0]+=share;
    for(const share of [-.3,.2,.1])intoB[0]-=share;
    intoB[0]+=leak;
    return moved;
  }}}]});
  throws(()=>pair().advance(0),/not conservative: momentum/,'a law that does not say what it adds up');
  const network=pair({momentum:[.6]});network.advance(0);
  ok(network.report().links[0].passed.momentum[0]!==0&&Math.abs(network.report().links[0].passed.momentum[0])<1e-16);
  throws(()=>pair({momentum:[.6]},1e-8).advance(0),/not conservative: momentum/);
  for(const [moved,why] of [[{momentum:[NaN]},/finite amount of momentum/],[{momentum:[-1]},/finite amount/],[{momentum:.6},/finite amount/],[{momentum:[.6,0]},/finite amount/],[{heat:[1]},/unknown field what a law adds up.heat/],[3,/what a law adds up/]])throws(()=>pair(moved).advance(0),why);
});

test('a slow side read where it has got to, not where it last was',t=>{
  // A light one on a short period tied to a heavy one on a long one, which has a spring of its own.
  const light=.2, heavy=5, k=40, c=.6, own=30, seconds=1.2;
  const go=(period,scheme,fine=1/1920)=>{const network=createCouplingNetwork({dt:fine,quantities:[push],sides:[pointSide({id:'light',mass:light,velocity:[3],period:fine}),pointSide({id:'heavy',mass:heavy,velocity:[0],period,own})],
    links:[{between:['light','heavy'],quantity:'momentum',law:strut({stiffness:k,damping:c})}],scheme});while(network.time<seconds-1e-9)run(network,1);return ['light','heavy'].map(id=>network.peek(id).position[0]);};
  // Beside the same couple in small steps throughout.
  const [x,y]=go(1/1920,'explicit'), off=(period,scheme)=>{const [p,q]=go(period,scheme);return Math.hypot(p-x,q-y);};
  const periods=[1/30,1/60,1/120], was=periods.map(period=>off(period,'explicit')), got=periods.map(period=>off(period,'foreseen'));
  ok(was.every((v,i)=>v>4*got[i]),JSON.stringify({was,got}));
  t.diagnostic(JSON.stringify({was,got}));
  // One that nothing else pushes is foreseen exactly: a long period costs nothing.
  const free=(stride,scheme)=>{const dt=1/480, network=createCouplingNetwork({dt,quantities:[push],sides:[pointSide({id:'light',mass:light,velocity:[3],period:dt}),pointSide({id:'heavy',mass:heavy,velocity:[0],period:stride*dt})],links:[{between:['light','heavy'],quantity:'momentum',law:strut({damping:c})}],scheme});while(network.time<.5-1e-9)run(network,1);return network.peek('light').velocity[0];};
  near(free(8,'foreseen'),free(1,'explicit'),1e-12);ok(Math.abs(free(8,'explicit')-free(1,'explicit'))>1e-4);
});

test('one that cannot be undone is asked last, once, and only if all the others agree',()=>{
  const dt=1/60, calls=[], make=()=>createCouplingNetwork({dt:dt/2,quantities:[push],sides:[pointSide({id:'world',mass:4,velocity:[0],period:dt,last:true,calls}),pointSide({id:'a',mass:1,velocity:[1],period:dt/2,calls}),pointSide({id:'b',mass:1,velocity:[2],period:dt,calls})],
    links:[{between:['a','world'],quantity:'momentum',law:strut({damping:2})},{between:['b','world'],quantity:'momentum',law:strut({damping:1})}],scheme:'foreseen'});
  const network=make();
  network.advance(0);deepEqual(calls,['a','a','b','world']);
  calls.length=0;
  const state=JSON.stringify(network.checkpoint());
  throws(()=>network.advance(1,{given:{b:{refuse:true}}}),/b refuses/);deepEqual(calls,['a','a','b'],'the world was not asked');
  throws(()=>network.advance(1,{given:{world:{refuse:true}}}),/world refuses/);
  equal(JSON.stringify(network.checkpoint()),state);
  // Nor is it asked when the account of another does not close.
  calls.length=0;
  const {amount,...rest}=pointSide({id:'b',mass:1,velocity:[2],period:dt,calls}), lying={...rest,amount:state=>({momentum:1.5*amount(state).momentum})};
  throws(()=>createCouplingNetwork({dt,quantities:[push],sides:[pointSide({id:'world',mass:4,velocity:[0],period:dt,last:true,calls}),lying],links:[{between:['b','world'],quantity:'momentum',law:strut({damping:1})}]}).advance(0),/the account of b does not close/);
  deepEqual(calls,['b']);
  // And the next is the one that would have been.
  network.advance(1);const twin=make();twin.advance(0);twin.advance(1);deepEqual(network.checkpoint(),twin.checkpoint());
  const base={dt,quantities:[push]}, point=(id,more={})=>pointSide({id,mass:1,period:dt,...more}), link=(a,b,more={})=>({between:[a,b],quantity:'momentum',law:strut({damping:1}),...more});
  for(const [why,config] of [[/only one side can be the last/,{sides:[point('a',{last:true}),point('b',{last:true})],links:[link('a','b')]}],[/steps once in a window/,{sides:[point('a',{last:true}),point('b',{period:3*dt})],links:[link('a','b')]}],
    [/tries more than once/,{sides:[point('a',{last:true}),point('b')],links:[link('a','b')],scheme:'iterated'}],[/nobody can wait for a/,{sides:[point('a',{last:true}),point('b')],links:[link('a','b',{after:'a'})]}],
    [/steps all its sides together/,{sides:[point('a'),point('b',{period:2*dt})],links:[link('a','b')],scheme:'iterated'}],[/before and after/,{sides:[point('a'),point('b')],links:[link('a','b',{after:'a'})],scheme:'iterated'}]])throws(()=>createCouplingNetwork({...base,...config}),why);
});

test('what a side has just done is passed on in the same step, and booked on both sides',()=>{
  // One moves by itself and tells the other how far it went.
  const mover={id:'mover',observes:'place',period:.1,exchanges:{swept:1},resolution:{},identity:'mover',initial:()=>({x:0,from:0,felt:0}),view:state=>state,advance:({x,felt},{swept})=>({x:x+1+x*.5,from:x,felt:felt+Math.abs(swept[0])}),encode:state=>state,decode:state=>state,amount:({x})=>({swept:-x}),supplied:()=>({swept:0})};
  const bed=period=>({id:'bed',observes:'level',period,exchanges:{swept:2},resolution:{},identity:'bed',initial:()=>({level:[0,0]}),view:state=>state,advance:({level},{swept})=>({level:level.map((v,i)=>v+swept[i])}),encode:state=>state,decode:state=>state,amount:({level})=>({swept:level[0]+level[1]}),supplied:()=>({swept:0})});
  const law={id:'stroke',reads:['place','level'],exchange({x,from},_,dt,intoMover,intoBed){const by=x-from;intoBed[0]+=.25*by;intoBed[1]+=.75*by;intoMover[0]-=by;}};
  const make=(after,period=.1)=>createCouplingNetwork({dt:.1,quantities:[{name:'swept',unit:'m³'}],sides:[mover,bed(period)],links:[{between:['mover','bed'],quantity:'swept',law,...(after?{after}:{})}]});
  // And so with one that steps half as often: it gets what the first did in two of its steps.
  for(const network of [make('mover'),make('mover',.2)])for(let n=1;n<=6;n++){network.advance(n-1);const {x,felt}=network.peek('mover');equal(felt,0,'what it gave is booked, and changes nothing more for it');deepEqual(network.peek('bed').level.map(v=>+v.toFixed(12)),[.25*x,.75*x].map(v=>+v.toFixed(12)));}
  // Read before the step instead, the bed is a step behind; and the mover, told so, does not balance.
  throws(()=>make().advance(0)&&make().advance(1),/does not close|stale/);
});

test('an iteration that finds nothing publishes nothing; a checkpoint goes on bit for bit; what is foreign is refused',()=>{
  const dt=.01, make=(more={},options)=>createCouplingNetwork({dt,quantities:[push],sides:[pointSide({id:'a',mass:1,position:[0],velocity:[1],period:dt}),pointSide({id:'b',mass:2,position:[.3],velocity:[-1],period:dt,own:40}),pointSide({id:'c',mass:.4,position:[1],period:dt})],
    links:[{between:['a','b'],quantity:'momentum',law:strut({stiffness:4e4,damping:2})},{between:['c','b'],quantity:'momentum',law:strut({stiffness:900})}],scheme:'iterated',...more},options);
  const hasty=make({scheme:{kind:'iterated',most:2}}), before=JSON.stringify(hasty.checkpoint());
  throws(()=>hasty.advance(0),/no exchange is found in 2 tries/);equal(JSON.stringify(hasty.checkpoint()),before);
  // A law that says one thing and then another has no fixed point.
  let flip=0;const fickle=make({links:[{between:['a','b'],quantity:'momentum',law:{id:'fickle',reads:'point',exchange(p,q,dt,intoP,intoQ){const v=(flip++%2?1:-1)*(1+flip*flip);intoP[0]+=v;intoQ[0]-=v;}}}]});
  throws(()=>fickle.advance(0),/no exchange is found/);
  const whole=make();run(whole,25);
  const saved=JSON.parse(JSON.stringify(whole.checkpoint())), again=make({},{checkpoint:saved});
  deepEqual([again.tick,again.report()],[25,whole.report()]);
  run(whole,30);run(again,30);deepEqual(again.checkpoint(),whole.checkpoint());
  for(const edit of [s=>{s.network='0'.repeat(16);},s=>{s.tick=-1;},s=>{s.sides.pop();},s=>{s.sides[1]={};},s=>{s.ledger.passed[0].momentum=[NaN];},s=>{s.ledger.residual[0]={};},s=>{s.ledger.worst.pop();},s=>{s.extra=1;},s=>{s.producer='x';},s=>{delete s.ledger.iterations;}]){const copy=structuredClone(saved);edit(copy);throws(()=>make({},{checkpoint:copy}),Error,String(edit));}
  throws(()=>make({scheme:{kind:'iterated',weight:.6}},{checkpoint:saved}),/another network/);
  throws(()=>whole.advance(3),/stale tick/);whole.dispose();throws(()=>whole.report(),/disposed/);
});

test('what makes no sense is refused by name',()=>{
  const dt=.01, point=(id,more={})=>pointSide({id,mass:1,period:dt,...more}), law=strut({damping:1}), fine=()=>({dt,quantities:[{...push}],sides:[point('a'),point('b')],links:[{between:['a','b'],quantity:'momentum',law}]});
  createCouplingNetwork(fine());
  for(const [why,edit] of [['dt',c=>{c.dt=0;}],['unknown field',c=>{c.law=law;}],['quantities',c=>{c.quantities=[];}],['exchange unit',c=>{c.quantities[0].unit='N';}],['invalid quantity',c=>{c.quantities[0].components=7;}],['expected 2 to 16 sides',c=>{c.sides.pop();}],['distinct ids',c=>{c.sides[1]=point('a');}],
    ['the network does not',c=>{c.quantities[0].name='other';}],['joins two sides',c=>{c.links[0].between=['a','z'];}],['joins two sides',c=>{c.links[0].between=['a','a'];}],['one quantity, or several',c=>{c.links[0].quantities=['momentum'];}],['that both its sides exchange',c=>{c.links[0].quantity='heat';}],
    ['a law with exchange',c=>{c.links[0].law={id:'x',reads:'point'};}],['incompatible observables',c=>{c.links[0].law={...law,reads:['point','m/s']};}],['whole number of fine ticks',c=>{c.sides[0]=point('a',{period:.015});}],['meet only every',c=>{c.sides=[point('a',{period:.63}),point('b',{period:.61})];}],
    ['a scheme is',c=>{c.scheme='magic';}],['only an iterated',c=>{c.scheme={kind:'explicit',most:3};}],['invalid iterated',c=>{c.scheme={kind:'iterated',weight:.4};}],['expected 1 to 64 links',c=>{c.links=[];}],['together',c=>{const {supplied,...rest}=point('a');c.sides[0]=rest;}],['lacks advance',c=>{c.sides[0]={...point('a'),advance:1};}]]){
    const config=fine();edit(config);throws(()=>createCouplingNetwork(config),new RegExp(why),why);}
  const {water}=rigidNet({dt:1/240}), port=createCouplingPort;ok(port&&nodeCellDrag);
  throws(()=>createCouplingNetwork({dt:1/240,quantities:[{...push,components:3}],sides:[water,point('a',{period:1/240})],links:[{between:['water','a'],quantity:'momentum',law}]}),/incompatible exchange units/);
});
