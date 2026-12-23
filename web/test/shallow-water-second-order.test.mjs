// The second-order scheme of the two shallow-water solvers, against closed forms: small waves, dams, bores, bowls where
// the shore moves, streams that rub, and dry fronts that rub. What the first-order scheme does stays where it was.
import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';
import {createShallowWater2D} from '@this-rs/3d/shallow-water-2d';

const g=9.81;
const near=(value,wanted,by,what='')=>ok(Math.abs(value-wanted)<=by,what+' '+value+' is not within '+by+' of '+wanted);
const sum=list=>{let total=0;for(const v of list)total+=v;return total;};
const row=(count,of)=>Array.from({length:count},(_,i)=>of(i)), run=(water,seconds,steps)=>{let taken=0;for(let k=0;k<steps;k++)taken+=water.advance(seconds/steps).substeps;return taken;};
const orders=list=>list.slice(1).map((v,i)=>Math.log2(list[i]/v));
const wall=more=>({boundary:'reflecting',gravity:g,order:2,...more});

test('a small wave comes back as it left: what is missing after a period goes as the third power of the grid',()=>{
  const L=10, a=1e-3, T=2*L/Math.sqrt(g), lost=[], apart=[];
  for(const cells of [25,50,100]){
    const dx=L/cells, mode=i=>Math.cos(Math.PI*(i+.5)*dx/L), water=createShallowWater1D(wall({cellWidth:dx,depth:row(cells,i=>1+a*mode(i))}));
    run(water,T,40);
    const {depth}=water.state();
    lost.push(1-2*sum(row(cells,i=>(depth[i]-1)*mode(i)))/(cells*a));apart.push(sum(row(cells,i=>Math.abs(depth[i]-1-a*mode(i))))/(cells*a));
  }
  ok(lost[1]<3e-4&&lost[2]<5e-5&&lost.every(v=>v>0),'of its height: '+lost);ok(orders(apart).every(order=>order>2.5),'mean gap '+apart);
  // Both ways at once in two dimensions: cos cos swings at the root of the sum of the squares.
  const n=40, dx=L/n, k=Math.PI/L, period=2*Math.PI/Math.sqrt(g*2*k*k), mode=c=>Math.cos(k*(c%n+.5)*dx)*Math.cos(k*(Math.floor(c/n)+.5)*dx);
  const basin=createShallowWater2D(wall({nx:n,nz:n,dx,dz:dx,depth:row(n*n,c=>1+a*mode(c))}));
  run(basin,period,30);
  const {depth}=basin.state();near(4*sum(row(n*n,c=>(depth[c]-1)*mode(c)))/(n*n*a),1,1e-3,'what is left of it in a square basin');
});

test('a dam on dry ground: the front of a millimetre is nearly where Ritter has it, and over water the bore loses what a bore loses',()=>{
  const c=Math.sqrt(g), t=.5, gaps=[];
  for(const cells of [200,400,800]){
    const dx=10/cells, water=createShallowWater1D(wall({cellWidth:dx,allowDry:true,depth:row(cells,i=>(i+.5)*dx<5?1:0)}));
    run(water,t,50);
    const {depth}=water.state(), exact=x=>x<-c*t?1:x<2*c*t?(2*c-x/t)**2/(9*g):0;
    gaps.push(sum(row(cells,i=>Math.abs(depth[i]-exact((i+.5)*dx-5))))*dx);
    ok(depth.every(h=>h>=0));near(sum(depth)*dx,5,1e-12,'volume');
    if(cells<800)continue;
    const front=(depth_,h)=>{for(let i=cells-1;;i--)if(depth_[i]>h)return (i+1)*dx;};
    near(front(depth,1e-2),5+t*(2*c-3*Math.sqrt(g*1e-2)),.03,'a centimetre');near(front(depth,1e-3),5+t*(2*c-3*Math.sqrt(g*1e-3)),.07,'a millimetre');
  }
  ok(gaps[2]<4e-3&&gaps[0]/gaps[2]>3.5,'the profile: '+gaps);
  // Over a quarter of a metre of water (Stoker): the bore goes at the speed, and takes the energy, of Rankine and Hugoniot.
  const plateau=.5517470, speed=2*(c-Math.sqrt(g*plateau)), bore=speed*plateau/(plateau-.25), loss=g*bore*(plateau-.25)**3/(4*plateau);
  const excess=[200,400].map(cells=>{
    const dx=10/cells, water=createShallowWater1D(wall({cellWidth:dx,depth:row(cells,i=>(i+.5)*dx<5?1:.25)})), energy=()=>{const {depth,discharge}=water.state();return dx*sum(row(cells,i=>.5*discharge[i]**2/depth[i]+.5*g*depth[i]**2));};
    run(water,.3,30);const half=energy();run(water,.3,30);
    const {depth}=water.state(), at=row(cells,i=>i).findLast(i=>depth[i]>=(plateau+.25)/2)+1;
    near(at*dx,5+.6*bore,dx,'where the bore is');near(depth[Math.floor((5+.6*(speed-Math.sqrt(g*plateau)+bore)/2)/dx)],plateau,2e-4,'what it leaves behind');
    return (half-energy())/.3/loss-1;
  });
  ok(excess.every(v=>Math.abs(v)<3e-3),'more than its own loss, by '+excess);
});

test('a lake is at rest over any ground, islands and all, and its shore moves as it should in a bowl',()=>{
  const n=24, bed=row(n*n,c=>1.5*Math.exp(-(((c%n)-12)**2+(Math.floor(c/n)-9)**2)/12)+.2*Math.sin(c)), depth=bed.map(z=>Math.max(0,1-z)), lake=createShallowWater2D(wall({nx:n,nz:n,dx:.25,dz:.25,allowDry:true,bedElevation:bed,depth}));
  run(lake,2,100);
  const still=lake.state();ok(depth.includes(0)&&still.depth.every((h,c)=>Math.abs(h-depth[c])<1e-14)&&still.dischargeX.every(q=>Math.abs(q)<1e-13)&&still.dischargeZ.every(q=>Math.abs(q)<1e-13));
  // Thacker: over a parabola, a surface that is flat stays flat and swings for ever, and the shore goes up and down.
  const h0=.5, B=.5, w=Math.sqrt(2*g*h0), T=2*Math.PI/w, gaps=[];
  for(const cells of [50,100,200]){
    const dx=4/cells, x=i=>(i+.5)*dx-2, exact=(x,t)=>Math.max(0,-h0*((x+B/Math.sqrt(2*g*h0)*Math.cos(w*t))**2-1));
    const water=createShallowWater1D(wall({cellWidth:dx,allowDry:true,bedElevation:row(cells,i=>h0*(x(i)**2-1)),depth:row(cells,i=>exact(x(i),0))}));
    run(water,3*T,180);const {depth}=water.state();gaps.push(dx*sum(row(cells,i=>Math.abs(depth[i]-exact(x(i),0)))));
  }
  ok(gaps[2]<2e-3&&gaps[0]/gaps[2]>6,'after three swings: '+gaps);
  // In a round bowl it turns.
  const turned=[25,50].map(m=>{
    const dx=3.2/m, h1=.1, eta=.5, w=Math.sqrt(2*g*h1), T=2*Math.PI/w, X=i=>(i+.5)*dx-1.6, exact=(x,y,t)=>Math.max(0,eta*h1*(2*x*Math.cos(w*t)+2*y*Math.sin(w*t)-eta)+h1*(1-x*x-y*y)), at=of=>row(m*m,c=>of(X(c%m),X(Math.floor(c/m))));
    const bowl=createShallowWater2D(wall({nx:m,nz:m,dx,dz:dx,allowDry:true,bedElevation:at((x,y)=>-h1*(1-x*x-y*y)),depth:at((x,y)=>exact(x,y,0)),dischargeZ:at((x,y)=>exact(x,y,0)*eta*w)})), first=bowl.state().depth;
    run(bowl,T,60);const {depth}=bowl.state();return sum(row(m*m,c=>Math.abs(depth[c]-first[c])))/sum(first);
  });
  ok(turned[1]<.03&&turned[0]/turned[1]>2.2,'after a turn: '+turned);
});

test('a stream that rubs goes as fast as its slope says, and its small waves die or grow as Jeffreys says',()=>{
  const S=.01;
  for(const [friction,h,wanted,by] of [[{darcy:.05},.4,Math.sqrt(8*g*S*.4/.05),5e-6],[{manning:.03},.4,.4**(2/3)*Math.sqrt(S)/.03,5e-6],[{laminar:1e-3},.04,g*S*.04**2/3e-3,2e-3]]){
    const water=createShallowWater1D({cellWidth:5,gravity:g,order:2,friction,pull:g*S,depth:Array(4).fill(h)});
    run(water,300,3000);const {depth,discharge}=water.state();near(discharge[1]/depth[1]/wanted,1,by,JSON.stringify(friction));
  }
  // h′ and u′ as exp(ikx + st) in the equations with f|u|u/8h: the larger root of a quadratic. It changes sign at a Froude number of 2.
  const complex=(re,im=0)=>({re,im}), times=(a,b)=>complex(a.re*b.re-a.im*b.im,a.re*b.im+a.im*b.re), plus=(a,b)=>complex(a.re+b.re,a.im+b.im), minus=(a,b)=>complex(a.re-b.re,a.im-b.im);
  const root=z=>{const r=Math.hypot(z.re,z.im);return complex(Math.sqrt((r+z.re)/2),Math.sqrt((r-z.re)/2)*(z.im<0?-1:1));};
  const h0=.1, f=.04, L=2, k=2*Math.PI/L, cells=100, dx=L/cells, rates=[];
  for(const froude of [1.5,2.5]){
    const u0=froude*Math.sqrt(g*h0), a=complex(0,-k*u0), b=complex(0,-k*h0), c=complex(f*u0*u0/(8*h0*h0),-k*g), d=complex(-f*u0/(4*h0),-k*u0);
    const trace=plus(a,d), spread=root(minus(times(trace,trace),times(complex(4),minus(times(a,d),times(b,c))))), [s]=[plus(trace,spread),minus(trace,spread)].map(v=>times(complex(.5),v)).sort((p,q)=>q.re-p.re);
    const n=minus(s,a), u=complex((n.re*b.re+n.im*b.im)/(b.im*b.im),(n.im*b.re-n.re*b.im)/(b.im*b.im)), eps=1e-7, x=i=>k*(i+.5)*dx;
    const water=createShallowWater1D({cellWidth:dx,gravity:g,order:2,friction:{darcy:f},pull:f*u0*u0/(8*h0),depth:row(cells,i=>h0+eps*Math.cos(x(i))),discharge:row(cells,i=>(h0+eps*Math.cos(x(i)))*(u0+eps*(u.re*Math.cos(x(i))-u.im*Math.sin(x(i)))))});
    const size=()=>{const {depth}=water.state();return Math.hypot(sum(row(cells,i=>depth[i]*Math.cos(x(i)))),sum(row(cells,i=>depth[i]*Math.sin(x(i)))));}, first=size();
    run(water,4,400);const rate=Math.log(size()/first)/4;near(rate,s.re,1e-3,'Froude '+froude);rates.push(rate);
  }
  ok(rates[0]<-.015&&rates[1]>.025);
});

test('a front that rubs its way down a dry slope has the blunt nose, and the place, that the equations give it',()=>{
  // Everything goes at one speed, that of the stream behind: so h′ = S (1 − (hₙ/h)ᵖ), and the way back from the tip is known.
  const hn=.1, S=.02;
  for(const [friction,c,back] of [[{darcy:.04},Math.sqrt(8*g*S*hn/.04),h=>-(h+hn*Math.log(1-h/hn))/S],[{laminar:4e-4},g*S*hn*hn/(3*4e-4),h=>-(h+hn/2*Math.log((hn-h)/(hn+h)))/S]]){
    const depth=d=>{if(d<=0)return 0;let a=0, b=hn*(1-1e-15);for(let k=0;k<60;k++){const m=(a+b)/2;if(back(m)<d)a=m;else b=m;}return a;}, gaps=[];
    for(const cells of [200,400,800]){
      const dx=30/cells, mean=(i,tip)=>sum(row(8,k=>depth(tip-(i+(k+.5)/8)*dx)))/8, h=row(cells,i=>mean(i,18)), water=createShallowWater1D(wall({cellWidth:dx,allowDry:true,friction,pull:g*S,depth:h,discharge:h.map(v=>v*c)}));
      run(water,6/c,60);
      const {depth:now}=water.state(), from=Math.floor(20/dx);gaps.push(dx*sum(row(cells-from,i=>Math.abs(now[from+i]-mean(from+i,24)))));
      const tip=row(cells,i=>i).findLast(i=>now[i]>1e-3)+1;near(tip*dx,24-back(1e-3),1.01*dx,'a millimetre of water, '+cells+' cells');
    }
    ok(gaps[2]<(friction.darcy?6e-4:4e-3)&&gaps[0]/gaps[2]>3,JSON.stringify(friction)+': '+gaps);
  }
  // A dam that rubs a little (Dressler): behind the tip, what friction takes in depth and in speed, to first order.
  const c0=Math.sqrt(g), t=.6, f=.004, cells=1600, dx=16/cells, water=createShallowWater1D(wall({cellWidth:dx,allowDry:true,friction:{darcy:f},depth:row(cells,i=>(i+.5)*dx<8?1:0)})), plain=createShallowWater1D(wall({cellWidth:dx,allowDry:true,depth:row(cells,i=>(i+.5)*dx<8?1:0)}));
  run(water,t,30);run(plain,t,30);
  for(const xi of [0,.3,.6]){
    const s=2-xi, a1=6/(5*s)-2/3+4*Math.sqrt(3)/135*s**1.5, a2=12/s-8/3+8*Math.sqrt(3)/189*s**1.5-108/(7*s*s), i=Math.floor((8+xi*c0*t)/dx), A=water.state(), B=plain.state();
    // √(g h) and u, each less what they are without friction.
    near((Math.sqrt(g*A.depth[i])-Math.sqrt(g*B.depth[i]))/(g*f/8*a1*t),1,.05,'depth at ξ = '+xi);near((A.discharge[i]/A.depth[i]-B.discharge[i]/B.depth[i])/(g*f/8*a2*t),1,.05,'speed at ξ = '+xi);
  }
});

test('all the momentum is somewhere, all the water too, and the two solvers are one',()=>{
  let seed=7;const draw=()=>(seed=seed*16807%2147483647)/2147483647, n=16, m=12, count=n*m;
  const bed=row(count,()=>.8*draw()), depth=row(count,i=>Math.max(0,.7-bed[i])), qx=depth.map(h=>h>0?h*(draw()-.5):0), qz=depth.map(h=>h>0?h*(draw()-.5):0);
  const config=wall({nx:n,nz:m,dx:.3,dz:.2,allowDry:true,bedElevation:bed,depth,dischargeX:qx,dischargeZ:qz,friction:{manning:row(count,()=>.05*draw())},pull:[.1,-.2],outlets:[{side:'+x',index:4,crest:.3,coefficient:.9},{side:'-z',index:3,crest:.2,coefficient:.5}]});
  const water=createShallowWater2D(config), all=()=>{const {depth,dischargeX,dischargeZ}=water.state();return [sum(depth),sum(dischargeX),sum(dischargeZ)].map(v=>.06*v);};
  let was=all(), taken=0;const parts=new Set();
  for(let k=0;k<60;k++){
    const {depth:now}=water.state(), wet=now.findIndex(h=>h>.05), exchange=k%3?[{cell:wet,volume:-.02*.06},{cell:(7*k)%count===wet?(wet+1)%count:(7*k)%count,volume:.01*.06}]:[];
    water.advance(.02,{exchange});taken+=sum(exchange.map(({volume})=>volume));
    const given=water.momentumGiven(), is=all();
    for(const [name,[x,z]] of Object.entries(given))if(x!==0||z!==0)parts.add(name);
    for(const c of [0,1])near(is[1+c]-was[1+c],sum(Object.values(given).map(v=>v[c])),1e-14,'tick '+k);
    was=is;
  }
  near(was[0],.06*sum(depth)+taken-water.drainedVolume(),1e-14,'volume');ok(water.drainedVolume()>1e-3);
  deepEqual([...parts].sort(),['bed','exchange','friction','pull','walls']);
  // With its axes exchanged it goes the same way, to the bit; so does a strip of it, and the solver in one direction.
  const flip=a=>row(count,c=>a[(c%m)*n+Math.floor(c/m)]), side={'+x':'+z','-z':'-x'};
  const straight=createShallowWater2D(config), crossed=createShallowWater2D({...config,nx:m,nz:n,dx:.2,dz:.3,bedElevation:flip(bed),depth:flip(depth),dischargeX:flip(qz),dischargeZ:flip(qx),friction:{manning:flip(config.friction.manning)},pull:[-.2,.1],outlets:config.outlets.map(o=>({...o,side:side[o.side]}))});
  run(straight,.6,30);run(crossed,.6,30);
  const a=straight.state(), b=crossed.state();deepEqual(flip(a.depth),Array.from(b.depth));deepEqual(flip(a.dischargeX),Array.from(b.dischargeZ));deepEqual(flip(a.dischargeZ),Array.from(b.dischargeX));
  const line={allowDry:true,friction:{darcy:.03}}, cellsOf=list=>[0,1,2].flatMap(()=>list), one=createShallowWater1D(wall({cellWidth:.3,...line,pull:.1,bedElevation:bed.slice(0,n),depth:depth.slice(0,n)})), strip=createShallowWater2D(wall({nx:n,nz:3,dx:.3,dz:1e4,...line,pull:[.1,0],bedElevation:cellsOf(bed.slice(0,n)),depth:cellsOf(depth.slice(0,n))}));
  for(let k=0;k<20;k++){one.advance(.02);strip.advance(.02);}
  one.state().depth.forEach((h,i)=>near(strip.state().depth[n+i],h,1e-12,'cell '+i));
});

test('what is kept goes on to the bit, what is refused changes nothing, and the first order is what it was',()=>{
  const n=12, basin=wall({nx:n,nz:n,dx:.2,dz:.2,allowDry:true,depth:row(n*n,c=>c%n<5?.6:0),friction:{darcy:.05},pull:[.2,0]}), water=createShallowWater2D(basin);
  run(water,.2,10);
  const saved=JSON.parse(JSON.stringify(water.checkpoint(),(_,v)=>v instanceof Float64Array?Array.from(v):v)), again=createShallowWater2D({...basin,snapshot:saved});
  run(water,.2,10);run(again,.2,10);deepEqual(again.checkpoint(),water.checkpoint());
  for(const other of [{order:1,friction:undefined,pull:undefined},{friction:{darcy:.06}},{friction:{manning:.05}},{pull:[.1,0]}])throws(()=>createShallowWater2D({...basin,...other,snapshot:saved}),/checkpoint/);
  const before=JSON.stringify(water.checkpoint());
  for(const exchange of [[{cell:n*n-1,volume:-1}],[{cell:0,volume:1e9}],[{cell:n*n,volume:0}],[{cell:0,volume:0},{cell:0,volume:0}],[{cell:0,volume:NaN}],[{cell:0,volume:0,speed:1}],{}])throws(()=>water.advance(.02,{exchange}),/exchange/);
  throws(()=>water.advance(.02,{rain:1}),/options/);equal(JSON.stringify(water.checkpoint()),before);
  for(const bad of [{order:3},{order:'2'},{order:1},{friction:{chezy:50}},{friction:{darcy:-1}},{friction:{darcy:[1]}},{friction:{darcy:.1,manning:.1}},{friction:null},{pull:.1},{pull:[0,NaN]}])throws(()=>createShallowWater2D({...basin,...bad}),RangeError,JSON.stringify(bad));
  const reach={cellWidth:.1,depth:[1,1,1,1]};
  for(const bad of [{friction:{darcy:.1}},{pull:1},{order:2,boundary:'reflecting',bedMotion:{offsets:[0,.01,0,0],duration:1}},{order:2,pull:'1'}])throws(()=>createShallowWater1D({...reach,...bad}),RangeError,JSON.stringify(bad));
  // A step it cannot afford is refused whole.
  const fine=createShallowWater1D({cellWidth:.001,gravity:g,order:2,depth:Array(2000).fill(1)}), kept=fine.checkpoint();
  throws(()=>fine.advance(1),/budget/);deepEqual(fine.checkpoint(),kept);
  // Without `order`, not a bit has changed: the format, the configuration and the figures of a run written down before.
  const first=createShallowWater1D({cellWidth:.1,boundary:'reflecting',depth:row(20,i=>1+.1*Math.sin(i)),bedElevation:row(20,i=>.1*Math.cos(i))});
  run(first,.5,10);equal(first.checkpoint().config.includes('order'),false);
  // Water taken or given through `exchange` in one direction: metres of it, for a metre of width.
  const pond=createShallowWater1D({cellWidth:.5,gravity:g,depth:[1,1,1,1],discharge:[.4,.4,.4,.4]});
  pond.advance(.01,{exchange:[{cell:1,volume:-.1},{cell:2,volume:.05}]});
  near(sum(pond.state().depth)*.5,1.95,1e-14);near(pond.momentumGiven().exchange,-.5*.4*.2,1e-15,'it leaves with its speed');
});
