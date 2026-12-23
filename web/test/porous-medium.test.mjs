// A porous body in every direction, against closed forms and against equations solved another way: it drinks, lets sink and
// spread, holds back, gives back and dries. The one that only drinks through one face has its own (porous-coupon.test.mjs).
import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createPorousMedium,MEDIUM_FORMAT} from '@this-rs/3d/porous-medium';

const g=9.81, rho=1000, mu=1e-3, body=(more,options)=>createPorousMedium({format:MEDIUM_FORMAT,nx:1,ny:1,dx:.01,dy:.01,thickness:.02,layers:32,porosity:.4,permeability:2e-12,viscosity:mu,closure:{kind:'gardner',suction:1000},...more},options);
const row=(count,of)=>Array.from({length:count},(_,i)=>of(i)), sum=list=>{let s=0;for(const v of list)s+=v;return s;}, down=[0,0,-g];
const near=(value,wanted,by,what='')=>ok(Math.abs(value-wanted)<=by,what+' '+value+' is not within '+by+' of '+wanted), closes=medium=>{const l=medium.ledger();ok(Math.abs(l.residual)<=1e-14*l.capacity,'every drop: '+l.residual);};
const halve=(low,high,above)=>{for(let k=0;k<200;k++){const m=(low+high)/2;if(above(m))high=m;else low=m;}return (low+high)/2;};
const sharpens=(gaps,by,what)=>gaps.slice(1).forEach((gap,i)=>ok(Math.abs(gaps[i])/Math.abs(gap)>by,what+': '+gaps));

test('dry, against liquid, it drinks as its own equation says: a part that is full, then a front, to second order',()=>{
  // S(η), η = z/√t: φ η S′/2 = −(K Θ′ S′)′, summed in S from the front, where η = c; the full part behind passes K entry/η.
  const lambda=2, entry=3000, k=1e-12, thick=.12, phi=.5, K=k/thick, steep=S=>entry/lambda*S**(3+2/lambda-1/lambda-1);
  const run=c=>{
    const N=20000, s0=1e-6, h=(1-s0)/N, f=(S,e,G)=>[K*steep(S)/G,-phi*e/2];let S=s0, e=c, G=-phi*c*S/2;
    for(let i=0;i<N;i++){const a=f(S,e,G), b=f(S+h/2,e+h/2*a[0],G+h/2*a[1]), d=f(S+h/2,e+h/2*b[0],G+h/2*b[1]), z=f(S+h,e+h*d[0],G+h*d[1]);e+=h/6*(a[0]+2*b[0]+2*d[0]+z[0]);G+=h/6*(a[1]+2*b[1]+2*d[1]+z[1]);S+=h;}
    return [e,G];
  };
  const c=halve(1e-6,1,c=>{const [full,G]=run(c);return full>0&&-G*full>=K*entry;}), [full,G]=run(c), t=10;
  const gaps=[16,32,64].map(layers=>{
    const m=body({thickness:2e-3,layers,porosity:phi,permeability:k,viscosity:thick,closure:{kind:'brooks-corey',entry,lambda}}), {came}=m.advance(t,{top:{pressure:0}}), S=m.saturation();
    closes(m);const dz=2e-3/layers;row(layers,i=>i).forEach(i=>{const z=2e-3-(i+.5)*dz;if(z<full*Math.sqrt(t)-dz)equal(S[i],1);if(z>c*Math.sqrt(t)+dz)near(S[i],0,1e-6,'beyond the front');});
    return came.top/1e-4/(-2*G*Math.sqrt(t))-1;
  });
  ok(Math.abs(gaps[2])<1e-4,'drunk: '+gaps);sharpens(gaps,3.5,'drunk');
  // More than what a front with nothing behind it but full pores takes, which is Washburn's.
  ok(-2*G>1.06*Math.sqrt(2*K*entry*phi)&&-2*G<1.08*Math.sqrt(2*K*entry*phi));
});

test('under a head and its own weight a sharp front goes down as Green and Ampt say',()=>{
  const lambda=40, entry=3000, k=1e-11, head=.05, Ks=k*rho*g/mu, pull=(entry*(1+1/(3*lambda+1))/(rho*g)+head)*.4;
  let I=1e-6;for(let i=0;i<500;i++)I=Ks*400+pull*Math.log(1+I/pull);
  const m=body({thickness:.6,layers:60,permeability:k,gravity:down,closure:{kind:'brooks-corey',entry,lambda}}), {came}=m.advance(400,{top:{pressure:rho*g*head}});
  near(came.top/1e-4/I,1,2e-3,'gone in');closes(m);
  // Without its weight, a fifth less.
  ok(I>1.2*Math.sqrt(2*Ks*400*pull));
});

test('a front that spreads as it sinks is that of Ogata and Banks',()=>{
  // Where k is S and the suction its logarithm, the equation is that of something carried and spread at constant rates.
  const suction=1500, phi=.4, k=2e-12, D=k*suction/(mu*phi), V=k*rho*g/(mu*phi), T=2, t=8000;
  const erfc=x=>{let sum=0;const N=4000, top=Math.max(x,-6)+8;for(let i=0;i<=N;i++){const y=Math.max(x,-6)+(top-Math.max(x,-6))*i/N;sum+=(i===0||i===N?1:i%2?4:2)*Math.exp(-y*y);}return sum*(top-Math.max(x,-6))/N/3*2/Math.sqrt(Math.PI);};
  const exact=z=>(erfc((z-V*t)/(2*Math.sqrt(D*t)))+Math.exp(V*z/D)*erfc((z+V*t)/(2*Math.sqrt(D*t))))/2;
  const gaps=[25,50,100].map(layers=>{const m=body({thickness:T,layers,gravity:down,closure:{kind:'gardner',suction}});m.advance(t,{top:{pressure:0}});const S=m.saturation(), wanted=row(layers,i=>exact((i+.5)*T/layers));return sum(wanted.map((v,i)=>Math.abs(S[layers-1-i]-v)))/sum(wanted);});
  ok(gaps[2]<1.2e-3,'gaps: '+gaps);sharpens(gaps,3.4,'profile');
});

test('over a water table what drinks and what drains come to rest each on its own curve, to the last digits',()=>{
  const grain=(suction,n)=>x=>(1+(x/suction)**n)**-(1-1/n), T=1, layers=40;
  for(const [full,holds] of [[0,grain(2000,3)],[1,grain(4000,3)]]){
    const m=body({thickness:T,layers,permeability:1e-10,gravity:down,saturation:full,closure:{kind:'van-genuchten',suction:2000,n:3},drying:{kind:'van-genuchten',suction:4000,n:3}});
    for(let t=1e3;t<=1e8;t*=10)m.advance(t,{bottom:{pressure:0}});
    m.saturation().forEach((S,i)=>near(S,holds(rho*g*(i+.5)*T/layers),2e-6,(full?'drained':'drunk')+' at layer '+i));
    m.pressure().forEach((p,i)=>near(p,-rho*g*(i+.5)*T/layers,.05,'at rest'));closes(m);
  }
  // Where the pores empty only past a threshold, what is below it is full.
  const m=body({thickness:T,layers,permeability:1e-10,gravity:down,saturation:1,closure:{kind:'brooks-corey',entry:3000,lambda:3}});
  for(let t=1e3;t<=1e7;t*=10)m.advance(t,{bottom:{open:true}});
  m.saturation().forEach((S,i)=>{const x=rho*g*(i+.5)*T/layers;near(S,x<3000?1:(x/3000)**-3,1e-4,'let out through its open foot, layer '+i);});closes(m);
});

test('of two halves side by side the fuller gives until the two pull alike, and keeps more',()=>{
  const N=64, wets=x=>(x/1500)**-2, dries=x=>(x/2600)**-2, common={nx:N,dy:.05,layers:1,permeability:1e-10,saturation:row(N,c=>c<N/2?.9:.05),closure:{kind:'brooks-corey',entry:1500,lambda:2}};
  const m=body({...common,drying:{kind:'brooks-corey',entry:2600,lambda:2}}), plain=body(common);
  for(let t=1e2;t<=1e8;t*=10){m.advance(t);plain.advance(t);}
  const S=m.saturation(), p=m.pressure(), x=-p[0];
  p.forEach(v=>near(v,-x,1e-3,'one pull'));near(S[0],dries(x),1e-6,'the fuller');near(S[N-1],wets(x),1e-6,'the drier');
  // What came through first and went on has left some behind.
  S.slice(N/2).forEach(v=>ok(v>=wets(x)-1e-6&&v<=dries(x)+1e-6));ok(S[N/2]>S[N-1]+.03);closes(m);
  plain.saturation().forEach(v=>near(v,.475,1e-6,'with one curve, the same everywhere'));
});

test('a disc anywhere on the grid drinks through its rim as Bessel says',()=>{
  const J0=x=>{let s=0, t=1;for(let k=1;k<120;k++){s+=t;t*=-(x*x/4)/(k*k);}return s;}, zeros=row(9,k=>halve((k+.5)*Math.PI,(k+1)*Math.PI,m=>J0(m)*J0((k+.5)*Math.PI)<=0));
  const a=.0413, k=1e-11, D=k*1000/(mu*.4), t=8, wanted=1-sum(zeros.map(z=>4/(z*z)*Math.exp(-D*z*z*t/(a*a))));
  const gaps=[12,24,48].map(N=>{const m=body({nx:N,ny:N,dx:.1/N,dy:.1/N,footprint:{x:.0503,y:.0489,radius:a},thickness:.01,layers:1,permeability:k}), {came,capacity}=m.advance(t,{rim:{pressure:0}});near(capacity,.4*.01*Math.PI*a*a,1e-16);closes(m);return came.rim/capacity/wanted-1;});
  ok(Math.abs(gaps[2])<6e-3,'drunk: '+gaps);sharpens(gaps,2,'drunk');
});

test('through a block under a head on one side and open on the other goes what Charny says',()=>{
  // The mean of the driving integral over the height falls in a straight line: with no weight along, whatever the field.
  const N=20, layers=10, L=1, T=.5, k=1e-11, high=3, m=body({nx:N,dx:L/N,dy:.1,thickness:T,layers,permeability:k,gravity:down,saturation:1,closure:{kind:'brooks-corey',entry:500,lambda:3}}), rim=m.faces('rim');
  const pressure=rim.map(({out,layer})=>out[0]<-.5?rho*g*(high-(layer+.5)*T/layers):NaN), under={rim:{pressure,open:true}};
  // The two long sides are walls.
  const wall=rim.map(({out})=>Math.abs(out[1])>.5);under.rim.given=rim.map((_,i)=>wall[i]?0:NaN);
  m.advance(1e6,under);const {came,taken}=(p=>({came:p.taken.rim,taken:p.taken}))(m.propose(100,under));
  const through=sum(came.filter((v,i)=>rim[i].out[0]<-.5))/100, out=-sum(came.filter((v,i)=>rim[i].out[0]>.5))/100;
  near(through/(k*rho*g/mu*.1*(high*T-T*T/2)/L),1,1e-6,'what goes through');near(out/through,1,1e-9,'and comes out');equal(sum(taken.top)+sum(taken.bottom),0);
  // A dam that is not full: over a head and beside an open face, to what the fringe above it carries.
  const dam=body({nx:20,dx:L/20,dy:.1,thickness:1,layers:20,permeability:k,gravity:down,saturation:1,closure:{kind:'brooks-corey',entry:100,lambda:5}}), sides=dam.faces('rim'), up=.8, low=.2;
  const at=sides.map(({out,layer})=>{const z=(layer+.5)/20, h=out[0]<-.5?up:out[0]>.5?low:0;return z<h?rho*g*(h-z):NaN;}), held={rim:{pressure:at,open:true,given:sides.map(({out})=>Math.abs(out[1])>.5?0:NaN)}};
  dam.advance(1e7,held);const goes=dam.propose(1000,held).taken.rim, passes=sum(goes.filter((_,i)=>sides[i].out[0]<-.5))/1000;
  near(passes/(k*rho*g/mu*.1*(up*up-low*low)/(2*L)),1,.03,'through the dam');ok(sum(goes.filter((v,i)=>sides[i].out[0]>.5&&(sides[i].layer+.5)/20>low))<-.05*passes*1000,'part of it above the water below');
});

// Where the water table was seen in a tank of sand, 3 m × 2 m × 5 cm, half of it fed 14.8 cm/h over 50 cm: hours, and cm
// from the middle and from the top. Vauclin, Khanji and Vachaud (Water Resources Research 15, 1979), figure 10, as read by
// L. Shu (github.com/SHUD-System/Vauclin1979). How that sand holds water and lets it through they had measured apart.
const SEEN=[[2,28.4,121.9],[2,100.4,128.3],[3,2.4,97.9],[3,70,107.2],[3,160,124.7],[4,2.4,87.8],[4,70.3,96.8],[4,130.5,110.1],[4,160.6,117.5],[8,2,79],[8,11.3,80.6],[8,36.3,80.3],[8,70.3,85.8],[8,130.1,97.7],[8,160.6,104.9]];
test('in a sand whose curves were measured, the water table rises to where it was seen',()=>{
  const nx=30, layers=20, wide=3/nx, high=2/layers, table=.65, cm=.01*rho*g, z=k=>(k+.5)*high, holds=h=>h<=0?1:40000/(40000+h**2.9);
  const m=body({nx,dx:wide,dy:.05,thickness:2,layers,porosity:.3,permeability:.35/3600*mu/(rho*g),gravity:down,closure:{kind:'haverkamp',suction:40000**(1/2.9)*cm,beta:2.9,conduction:2.99e6**.2*cm,gamma:5},saturation:row(nx*layers,c=>holds((z(c%layers)-table)*100))});
  const rim=m.faces('rim'), given=m.faces('top').map(({column,area})=>(column+.5)*wide<.5?.148*area/6:0), under={top:{given},rim:{pressure:rim.map(({out,layer})=>out[0]>.5&&z(layer)<table?rho*g*(table-z(layer)):NaN),open:true,given:rim.map(({out})=>out[0]>.5?NaN:0)}};
  const gaps=[];let hour=0;
  for(const [t,x,y] of SEEN){
    for(;hour<t-1e-9;hour+=1/6)m.advance(600,under);
    const p=m.pressure(), level=i=>{const c=Math.max(0,i)*layers;for(let k=layers-1;;k--)if(p[c+k]>=0)return z(k)+p[c+k]/(p[c+k]-p[c+k+1])*high;}, u=x/100/wide-.5, i=Math.floor(u);
    gaps.push(200-100*(level(i)+(u-i)*(level(i+1)-level(i)))-y);
  }
  ok(sum(gaps.map(Math.abs))/15<2&&gaps.every(gap=>Math.abs(gap)<3.5),'centimetres, nothing fitted: '+gaps.map(gap=>gap.toFixed(1)));closes(m);
});

test('it dries at the pace of the air until its face is dry, then at its own',()=>{
  // A slab sealed at its back: S at the face is 1 − B(τ + 1/3 − 2Σ e^(−n²π²τ)/(n²π²)), and then goes as e^(−π²τ/4).
  const T=.02, D=2e-12*1000/(mu*.4), e=1.2*D*.4/T, face=t=>{const tau=D*t/(T*T);let s=tau+1/3;for(let n=1;n<400;n++)s-=2/(n*n*Math.PI**2)*Math.exp(-n*n*Math.PI**2*tau);return 1-1.2*s;}, dry=halve(0,1e4,t=>face(t)<=0);
  const m=body({saturation:1}), air={top:{drying:e}}, first=m.advance(dry*.98,air);
  near(first.dried/(e*1e-4*dry*.98),1,1e-12,'as fast as the air takes');near(m.saturation()[31],face(dry*.98),.03,'its face, by then');
  const marks=row(4,()=>{m.advance(T*T/D*.5,air);return m.propose(1,air).dried.top[0]/(e*1e-4);});
  ok(marks[0]<.3);marks.slice(1).forEach((v,i)=>near(v/marks[i],Math.exp(-(Math.PI**2)/8),1e-4,'as it slows down'));
  equal(m.ledger().received,0);closes(m);ok(m.ledger().dried>0);
});

test('starved it takes what it is given; no liquid is made, and what is sealed or has no pull stays dry',()=>{
  const m=body({nx:4,ny:3,layers:8,gravity:down}), asked=m.propose(1,{top:{pressure:0}}).taken.top, given=asked.map((v,i)=>i%2?v:v/4);
  const {came}=m.advance(1,{top:{given}});near(came.top,sum(given),0);closes(m);equal(m.ledger().received,came.top);
  for(const [more,under] of [[{},{}],[{permeability:0},{top:{pressure:0}}],[{},{top:{open:true},rim:{open:true}}]]){const still=body({...more});still.advance(10,under);equal(still.ledger().held,0);}
  // Laid flat with its weight along it, and then without: what comes through the uphill rim goes further with it.
  const run=gravity=>{const slab=body({nx:20,layers:1,permeability:1e-10,gravity,closure:{kind:'gardner',suction:200}}), rim=slab.faces('rim');slab.advance(20,{rim:{pressure:rim.map(({out})=>out[0]<-.5?0:NaN)}});closes(slab);return slab.ledger().held;};
  ok(run([g*.5,0,0])>1.3*run([0,0,0]));
  // Twice as easy along x as along y.
  const plate=body({nx:21,ny:21,layers:1,permeability:[4e-12,1e-12,1e-12],saturation:row(441,c=>c===220?1:0)});plate.advance(30);const S=plate.saturation(), wide=(step)=>Math.sqrt(sum(row(21,i=>S[220+(i-10)*step]*(i-10)**2))/sum(row(21,i=>S[220+(i-10)*step])));near(wide(1)/wide(21),2,.03,'how it spreads, one way over the other');
});

test('what is kept goes on to the bit, what is refused changes nothing',()=>{
  const spec={format:MEDIUM_FORMAT,nx:6,ny:5,dx:.01,dy:.01,footprint:{points:[[.004,.006],[.051,.011],[.038,.047]]},thickness:.02,layers:6,porosity:.4,permeability:1e-11,viscosity:mu,gravity:[1,0,-9],closure:{kind:'van-genuchten',suction:1500,n:2.5},drying:{kind:'van-genuchten',suction:2500,n:2.5},saturation:.2}, one=createPorousMedium(spec);
  one.advance(3,{top:{pressure:20}});one.advance(3,{top:{drying:1e-6},bottom:{open:true}});
  const two=createPorousMedium(spec,{checkpoint:JSON.parse(JSON.stringify(one.checkpoint()))}), under={rim:{pressure:one.faces('rim').map(({layer})=>layer<2?30:NaN),drying:2e-6}};
  one.advance(2,under);two.advance(2,under);deepEqual(two.checkpoint(),one.checkpoint());closes(one);
  const before=JSON.stringify(one.checkpoint()), saved=one.checkpoint(), late=one.propose(1,under);
  for(const [seconds,conditions,why] of [[0,{},/step/],[1,{top:{pressure:[1]}},/one for each/],[1,{side:{}},/unknown/],[1,{top:{given:0,pressure:0}},/what is given/],[1,{top:{wet:1}},/unknown/],[1,{top:{given:1}},/room for it/],[1,{bottom:{given:-1}},/that much liquid/]])throws(()=>one.advance(seconds,conditions),why);
  equal(JSON.stringify(one.checkpoint()),before);one.advance(1);throws(()=>late.commit(),/no longer/);
  for(const [name,value] of [['medium','x'],['amount',[1]],['time',NaN],['pace',-1],['format','this.porous-medium/2'],['producer','x']])throws(()=>createPorousMedium(spec,{checkpoint:{...saved,[name]:value}}),undefined,name);
  throws(()=>createPorousMedium({...spec,porosity:.5},{checkpoint:saved}),/another body/);
  for(const [more,why] of [[{layers:0},/grid/],[{porosity:0},/porosity/],[{permeability:-1},/permeability/],[{closure:{kind:'x'}},/closure/],[{closure:{kind:'gardner',suction:1,n:2}},/unknown/],[{drying:{kind:'van-genuchten',suction:900,n:2.5}},/more easily/],[{footprint:{x:.01,y:.01,radius:.02}},/over an edge/],[{saturation:2},/saturation/],[{colour:1},/unknown/],[{gravity:[0,0]},/gravity/]])throws(()=>createPorousMedium({...spec,...more}),why,JSON.stringify(more));
  one.dispose();throws(()=>one.saturation(),/disposed/);
});
