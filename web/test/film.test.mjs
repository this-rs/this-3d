// The implicit film of second order, against closed forms and against equations solved another way: it runs down, spreads,
// stands at an angle, goes round islands and into holes. The explicit one of first order has its own (thin-film.test.mjs).
import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createFilm,FILM_FORMAT} from '@this-rs/3d/film';
import {createPorousCoupon} from '@this-rs/3d/porous-coupon';
import {cosine,exponential,logarithm,power,sine} from '../src/portable-math.js';

const g=9.81, film=(more,options)=>createFilm({format:FILM_FORMAT,...more},options), row=(count,of)=>Array.from({length:count},(_,i)=>of(i)), sum=list=>{let s=0;for(const v of list)s+=v;return s;};
const near=(value,wanted,by,what='')=>ok(Math.abs(value-wanted)<=by,what+' '+value+' is not within '+by+' of '+wanted), orders=list=>list.slice(1).map((v,i)=>Math.log2(list[i]/v));
const run=(f,seconds,windows,each)=>{let steps=0;for(let k=0;k<windows;k++)steps+=f.advance(seconds/windows,each?.(k)).steps;return steps;};
const shape=(bad,why)=>throws(()=>film({nx:8,ny:8,length:.8,width:.8,slope:0,viscosity:1e-4,thickness:1e-3,...bad}),why??RangeError,JSON.stringify(bad));

test('fed, it is as thick as Nusselt says; let go, it drains as Jeffreys says, to second order',()=>{
  const nu=1e-4, Q=2e-6, W=.24, fed=film({nx:30,ny:12,length:.3,width:W,slope:Math.PI/6,viscosity:nu,thickness:5e-4,inflow:Q,outlet:{from:0,to:W}});
  run(fed,80,40);const {outflow}=fed.advance(2);
  for(const h of fed.thickness())near(h/Math.cbrt(3*nu*Q/(W*g*.5)),1,1e-12);near(outflow/2/Q,1,1e-12);
  // On a wall, from two seconds after it was full: h = √(νx/gt), its mean over each cell.
  const gaps=[50,100,200].map(nx=>{
    const dx=1/nx, mean=t=>row(nx,i=>Math.sqrt(nu/(g*t))*2/3*(((i+1)*dx)**1.5-(i*dx)**1.5)/dx), wall=film({nx,ny:1,length:1,width:.1,slope:Math.PI/2,viscosity:nu,thickness:mean(2),outlet:{from:0,to:.1}});
    run(wall,8,20);const wanted=mean(10);return sum(row(nx,i=>Math.abs(wall.thickness()[i]-wanted[i])))/sum(wanted);
  });
  ok(gaps[2]<2.5e-4&&orders(gaps).every(order=>order>1.4),'mean gap '+gaps);
});

test('what is level does not move: on a slope, over steps, round islands and beside dry ground',()=>{
  const nx=40, ny=12, dx=.01, tilt=.1, bed=row(nx*ny,c=>c%nx>18&&c%nx<26&&Math.floor(c/nx)>3&&Math.floor(c/nx)<8?.002:0);
  for(const more of [{},{bed},{islands:[{x:.31,y:.055,radius:.027}]}]){
    const thickness=row(nx*ny,c=>Math.max(0,((c%nx+.5)*dx-.1)*Math.tan(tilt)-(more.bed?.[c]??0))), pool=film({nx,ny,length:.4,width:.12,slope:tilt,viscosity:1e-4,thickness,...more}), before=pool.thickness();
    ok(before.includes(0));run(pool,20,20);
    pool.thickness().forEach((h,c)=>near(h,before[c],1e-12,Object.keys(more)+' cell '+c));
  }
});

// Kept at what is known further out than eight centimetres, until nothing changes; the last row of `after` is what is told.
function kept(f,exact,far){
  const room=f.room(), cells=row(room.length,c=>c).filter(c=>far(c)>.08&&room[c]>0);let last;
  for(const [count,dt] of [[300,.2],[20,.02]])for(let k=0;k<count;k++){const now=f.thickness();last=f.advance(dt,{exchange:cells.map(cell=>({cell,volume:(exact(cell)-now[cell])*room[cell]}))}).fall/dt;}
  ok(Math.abs(f.ledger().residual)<1e-17);
  return last;
}
test('into a round hole anywhere on the grid it runs as the logarithm says, thinning to nothing at the rim',()=>{
  // Level ground, all of it on its way to a disc of radius a: h⁴ = 6νQ/(πg) ln(r/a).
  const L=.2, nu=1e-4, a=.021, x=.1037, y=.0981, Q=2e-7, exact=r=>r<=a?0:(6*nu*Q/(Math.PI*g)*Math.log(r/a))**.25;
  const [coarse,fine]=[21,41].map(n=>{
    const dx=L/n, far=c=>Math.hypot((c%n+.5)*dx-x,(Math.floor(c/n)+.5)*dx-y), hole=film({nx:n,ny:n,length:L,width:L,slope:0,viscosity:nu,thickness:row(n*n,c=>exact(far(c))),holes:[{x,y,radius:a}]});
    near(sum(hole.room()),L*L-Math.PI*a*a,1e-12,'what is left of the ground');
    const falls=kept(hole,c=>exact(far(c)),far), rows=row(n*n,c=>c).filter(c=>far(c)>.03&&far(c)<.075), h=hole.thickness();
    return {gap:sum(rows.map(c=>Math.abs(h[c]-exact(far(c)))))/sum(rows.map(c=>exact(far(c)))),falls:falls/Q};
  });
  ok(fine.gap<1.5e-3&&coarse.gap/fine.gap>2.8,'thickness: '+[coarse.gap,fine.gap]);near(fine.falls,1,.01,'what falls, over what comes');ok(1-coarse.falls>2.8*(1-fine.falls));
});
test('round a disc anywhere on the grid it runs as it would round one without friction, to second order',()=>{
  // On level ground h⁴ is harmonic; nothing goes through the rim: h⁴ = A + B x (1 + a²/r²).
  const L=.2, a=.031, x=.1037, y=.0981, H=1e-3, lean=6, gaps=[21,41].map(n=>{
    const dx=L/n, X=c=>(c%n+.5)*dx-x, Y=c=>(Math.floor(c/n)+.5)*dx-y, far=c=>Math.hypot(X(c),Y(c)), exact=c=>H*(1+lean*X(c)*(1+a*a/Math.max(far(c)**2,a*a)))**.25;
    const isle=film({nx:n,ny:n,length:L,width:L,slope:0,viscosity:1e-4,thickness:row(n*n,exact),islands:[{x,y,radius:a}]}), rows=row(n*n,c=>c).filter(c=>isle.room()[c]>.5*dx*dx&&far(c)<.075);
    equal(kept(isle,exact,far),0);const h=isle.thickness();
    // Over what the island changes.
    return sum(rows.map(c=>Math.abs(h[c]-exact(c))))/sum(rows.map(c=>Math.abs(H*(1+lean*X(c))**.25-exact(c))));
  });
  ok(gaps[1]<1.5e-3&&gaps[0]/gaps[1]>3.5,'gaps: '+gaps);
});

// A drop between two dry sides, at rest: the head is one everywhere. Times h′, that is an equation of first order, summed by hand.
function atRest({tension,angle,precursor:b,gravity=g},volume){
  const B=tension*angle*angle/b, hold=h=>B*((b/h)**3-(b/h)**2), held=h=>B*(-(b**3)/(2*h*h)+b*b/h);
  const of=top=>{
    // Outside, a film of thickness o under the same head; the slope is nothing there and at the top.
    let low=b, high=b*1.499;const lean=(h,o,p)=>gravity*(h*h-o*o)/2-(held(h)-held(o))-p*(h-o);
    const head=o=>gravity*o-hold(o);
    for(let k=0;k<200;k++){const o=(low+high)/2;if(lean(top,o,head(o))>0)low=o;else high=o;}
    const o=(low+high)/2, p=head(o), N=40000;let half=0, area=0;
    // x along h: h = o′ + (top − o′)(1 − cos)/2, away from both ends where the slope is nothing.
    const from=o+(top-o)*1e-5, at=k=>from+(top-from)*(1-Math.cos(Math.PI*k/N))/2;
    for(let k=0;k<N;k++){const h=at(k+.5), dh=(top-from)*Math.PI*Math.sin(Math.PI*(k+.5)/N)/(2*N), slope=Math.sqrt(Math.max(1e-300,2*lean(h,o,p)/tension));half+=dh/slope;area+=(h-o)*dh/slope;}
    // How steep it gets: at two thirds of the way from the film to where the ground no longer holds, about.
    const steep=Math.max(...row(400,k=>Math.sqrt(Math.max(0,2*lean(o+(top-o)*(k+.5)/400,o,p)/tension))));
    return {o,top,half,area:2*area,steep};
  };
  return of;
}
test('a drop stands at the angle it is given, as high and as wide as its volume makes it, and a large one is a puddle',()=>{
  const tension=7.3e-5, l=Math.sqrt(tension/g), angle=.2, stands=(nx,precursor)=>{
    const L=.024, dx=L/nx, drop=film({nx,ny:1,length:L,width:.01,slope:0,viscosity:1e-5,tension,contact:{angle,precursor},thickness:row(nx,i=>Math.abs((i+.5)*dx-L/2)<4e-3?4.5e-4:0)});
    run(drop,60,20);const h=drop.thickness(), before=h.slice();run(drop,20,2);
    drop.thickness().forEach((v,i)=>near(v,before[i],1e-8,'at rest'));
    const top=Math.max(...h), wanted=atRest({tension,angle,precursor})(top), out=h[0], area=sum(h.map(v=>(v-out)*dx));
    near(out/wanted.o,1,2e-3,'the film around it');
    // With no precursor at all: a cosh over the capillary length, that ends at the angle.
    const a=(()=>{let low=1e-4, high=.02;for(let k=0;k<100;k++){const m=(low+high)/2, H=angle*l/Math.tanh(m/l);if(2*H*(m-l*Math.tanh(m/l))<area)low=m;else high=m;}return low;})();
    return {gap:Math.abs(area/wanted.area-1),height:(top-out)/(angle*l/Math.tanh(a/l)*(1-1/Math.cosh(a/l))),steep:Math.max(...row(nx-1,i=>Math.abs(h[i+1]-h[i])/dx))/wanted.steep,leans:wanted.steep/angle};
  };
  const [coarse,fine,thin]=[stands(240,2e-5),stands(480,2e-5),stands(960,1e-5)];
  ok(fine.gap<4e-3&&coarse.gap/fine.gap>2.5,'volume for that height: '+coarse.gap+' '+fine.gap);
  ok(1-thin.height<.045&&1-fine.height>1.6*(1-thin.height),'height, over that of a drop with no precursor: '+fine.height+' '+thin.height);near(thin.steep,1,5e-3,'how steep it gets, over what the equation says');ok(fine.leans<thin.leans&&thin.leans<1);
  // A puddle is l θ thick, however wide.
  const L=.08, nx=800, puddle=film({nx,ny:1,length:L,width:.01,slope:0,viscosity:1e-5,tension,contact:{angle,precursor:1e-5},thickness:row(nx,i=>Math.abs((i+.5)*L/nx-L/2)<.02?6e-4:0)});
  run(puddle,400,20);near(puddle.thickness()[nx/2]/(l*angle),1,.03,'a puddle');
});

test('a front that runs down a wall goes as fast, and swells as much, as its own equation says',()=>{
  // In the frame of the front, with a precursor of b times the film: h³(1 + h‴) = U(h − b) + b³. Shot from upstream, where it
  // swings out from 1 as the exponential of a cube root; the phase is what makes it end at b, neither above nor at nothing.
  const b=.1, U=(1-b**3)/(1-b), grow=Math.cbrt(3-U)/2, turn=grow*Math.sqrt(3), step=1/200, eps=1e-6;
  const shoot=(phase,seen)=>{
    let y=[1+eps*Math.cos(phase),eps*(grow*Math.cos(phase)-turn*Math.sin(phase)),eps*((grow*grow-turn*turn)*Math.cos(phase)-2*grow*turn*Math.sin(phase))];
    const f=([h,p,q])=>[p,q,(U*(h-b)+b**3)/h**3-1], plus=(a,k,s)=>a.map((v,i)=>v+s*k[i]);
    for(let k=0;k<40/step;k++){const k1=f(y), k2=f(plus(y,k1,step/2)), k3=f(plus(y,k2,step/2)), k4=f(plus(y,k3,step));y=y.map((v,i)=>v+step/6*(k1[i]+2*k2[i]+2*k3[i]+k4[i]));seen?.(y[0]);if(y[0]>2.5)return 1;if(!(y[0]>b/3))return -1;}
    return 0;
  };
  // On one side of that phase it ends at nothing, having swollen by less than half; on the other it swells for ever.
  const tops=row(48,k=>{let top=0;const end=shoot(k*Math.PI/24,h=>{top=Math.max(top,h);});return end<0?top:0;}), k=tops.findIndex((top,i)=>top>0&&top<1.5&&tops[i+1]===0);
  let low=k*Math.PI/24, high=(k+1)*Math.PI/24;for(let i=0;i<52;i++){const m=(low+high)/2;if(shoot(m)<0)low=m;else high=m;}
  const profile=[];shoot(low,h=>profile.push(h));const ends=profile.findIndex(h=>h<1.2*b), top=Math.max(...profile.slice(0,ends)), dip=Math.min(...profile.slice(ends,ends+Math.round(1/step)));
  const H=1e-3, nu=1e-4, tension=5e-5, l=Math.cbrt(H*tension/g), speed=U*g*H*H/(3*nu), tau=l/speed, seen=[150,300].map(nx=>{
    const L=60*l, dx=L/nx, wall=film({nx,ny:1,length:L,width:.01,slope:Math.PI/2,viscosity:nu,tension,contact:{precursor:b*H},inflow:g*H**3/(3*nu)*.01,outlet:{from:0,to:.01},tolerance:1e-3,thickness:row(nx,i=>H*(b+(1-b)*(1-Math.tanh((i+.5)*dx/l-20))/2))});
    const at=()=>{const h=wall.thickness();for(let i=nx-1;;i--)if(h[i-1]>=H/2&&h[i]<H/2)return (i-.5+(h[i-1]-H/2)/(h[i-1]-h[i]))*dx;};
    run(wall,20*tau,10);const from=at();run(wall,10*tau,5);near((at()-from)/(10*tau*speed),1,2e-3,'how fast');
    return {top:Math.max(...wall.thickness())/H,dip:Math.min(...wall.thickness())/H};
  });
  near(top,1.3143,2e-3,'the swell, by the equation');near(seen[1].top,top,.03,'the swell');ok((top-seen[0].top)/(top-seen[1].top)>2.4,'to second order: '+seen.map(s=>s.top)+' for '+top);
  ok(dip<b&&seen[1].dip<b,'and a dip before it: '+dip+' '+seen[1].dip);
});

test('a drop that wets spreads as Tanner says, and round',()=>{
  // Between two sides, with no weight: as the seventh root of time.
  const tension=7.3e-5, L=.03, nx=600, dx=L/nx, strip=film({nx,ny:1,length:L,width:.01,slope:0,gravity:0,viscosity:1e-5,tension,contact:{precursor:1e-6},thickness:row(nx,i=>{const x=(i+.5)*dx/2e-3;return x<1?1e-3*(1-x*x):0;})});
  // How wide it is at half its height, on the side where the wall is its middle.
  const wide=()=>{const h=strip.thickness(), i=h.findIndex(v=>v<h[0]/2);return (i-.5+(h[i-1]-h[0]/2)/(h[i-1]-h[i]))*dx;}, marks=[];
  let t=0;for(const until of [2,8,32]){run(strip,until-t,4);t=until;marks.push(wide());}
  marks.slice(1).forEach((w,i)=>near(Math.log(w/marks[i])/Math.log(4),1/7,.008,'how it widens'));
  const n=32, size=4e-3, d=size/n, round=film({nx:n,ny:n,length:size,width:size,slope:0,gravity:0,viscosity:1e-5,tension,contact:{precursor:1e-5},thickness:row(n*n,c=>{const r=Math.hypot((c%n+.5)*d,(Math.floor(c/n)+.5)*d)/1.5e-3;return r<1?4e-4*(1-r*r)**2:0;})});
  run(round,.3,3);const h=round.thickness(), cross=(at,pitch)=>{const i=row(n,k=>k).find(k=>h[at(k)]<h[0]/2);return (i-.5+(h[at(i-1)]-h[0]/2)/(h[at(i-1)]-h[at(i)]))*pitch;};
  near(cross(i=>i,d)/cross(i=>i*n+i,d*Math.SQRT2),1,.01,'along x, over along the diagonal');row(n*n,c=>c).forEach(c=>near(h[c],h[(c%n)*n+Math.floor(c/n)],1e-9,'the same both ways'));
});

test('an island parts it, a step holds it back until it is deep enough, and every drop is somewhere',()=>{
  const nx=48, ny=24, common={nx,ny,length:.6,width:.3,slope:10*Math.PI/180,viscosity:1e-4,inflow:1e-6,outlet:{from:.1003,to:.2101}}, islands=[{x:.301,y:.1507,radius:.047}], holes=[{points:[[.42,.05],[.47,.06],[.45,.1]]}];
  const free=film({...common}), parted=film({...common,islands,holes});
  run(free,160,160);run(parted,160,160);
  for(const f of [free,parted])ok(Math.abs(f.ledger().residual)<1e-17,'every drop: '+f.ledger().residual);
  const h=parted.thickness(), room=parted.room(), at=(x,y)=>h[Math.floor(y/.0125)*nx+Math.floor(x/.0125)];
  ok(room.includes(0)&&h.every((v,c)=>room[c]>0||v===0));ok(at(.24,.15)>1.1*8.37e-4,'it piles up before it: '+at(.24,.15));ok(at(.3,.21)>1.3*8.37e-4,'and beside it: '+at(.3,.21));ok(at(.36,.15)<.5*8.37e-4,'and is thin behind: '+at(.36,.15));
  ok(parted.ledger().fallen>1e-6,'some falls through');ok(parted.surface().indices.length<free.surface().indices.length);
  // A slab two millimetres high, across: a film of 0.84 mm goes over it once it has gathered to the top of it.
  const slab=film({...common,nx:240,ny:1,outlet:{from:0,to:.3},bed:row(240,i=>i>=100&&i<140?2e-3:0)}), told=()=>Array.from(slab.thickness().slice(97,102))+'';
  run(slab,63,63);ok(slab.thickness()[100]===0&&slab.thickness()[99]>1e-3,'it gathers: '+told());run(slab,300,100);
  near(slab.advance(1).outflow,1e-6,1e-11,'then it all goes over');ok(slab.thickness()[99]>2.3e-3,told());near(slab.thickness()[120],8.37e-4,3e-6,'and is on it as it is on the plane');
  // Which cells it has reached, while it comes: those behind the front that its volume makes.
  const coming=film({...common,thickness:0});run(coming,40,40);
  const reached=sum(coming.wet().slice(0,nx))*.0125, front=40e-6/(.3*Math.cbrt(3*1e-4*1e-6/(g*Math.sin(common.slope)*.3)));near(reached,front,.0125,'as far as it has come');
});

// A film that comes down a wall, a stretch of which drinks as Washburn says once it is reached: each thickness goes down at
// three times the speed of the liquid and loses what the wall takes under it; the front goes as fast as it is thick.
function byCharacteristics({nu,Q,W,x0,x1,rate,phi,full},until,dt,N=100001){
  const m=g/(3*nu), before=Math.cbrt(Q/(W*m)), step=(x1-x0)/(N-1), when=new Float64Array(N).fill(Infinity), X=[x0], H=[before], out=[], root=Math.sqrt(2*rate);
  let t=x0/(m*before*before), s=x0, front=before, filled=0, first=0;when[0]=t;
  const at=x=>{const q=(x-x0)/step, i=Math.floor(q);return i>=N-1?when[N-1]:when[i+1]<Infinity?when[i]+(q-i)*(when[i+1]-when[i]):when[i];}, soaked=age=>phi*root*Math.sqrt(Math.min(full,Math.max(0,age))), takes=(x,a,b)=>{const t0=at(x);return soaked(b-t0)-soaked(a-t0);};
  for(const end of until){
    while(t<end-1e-12){
      const d=Math.min(dt,end-t), next=s+m*front*front*d, last=Math.min(N-1,Math.floor((next-x0)/step));
      for(let i=filled+1;i<=last;i++)when[i]=t+d*(x0+i*step-s)/(next-s);
      filled=Math.max(filled,last);
      for(let j=first;j<X.length;j++){const h=H[j], x=X[j], half=Math.max(0,h-(x<x1?takes(x,t,t+d/2):0)), middle=x+1.5*m*h*h*d;H[j]=Math.max(0,h-(middle<x1?takes(middle,t,t+d):0));X[j]=x+3*m*half*half*d;}
      s=next;while(first<X.length&&X[first]>=s)first++;
      // The nearest is still behind: between it and the front, h − h_front is half of what the wall has drunk there.
      if(first<X.length)front=H[first]-(s<x1?phi*Math.sqrt(2*rate*(s-X[first])/(m*front*front))/2:0);
      t+=d;X.push(x0);H.push(before);
    }
    let sum=0;for(let i=0;i<N-1&&when[i]<Infinity;i++)sum+=(soaked(t-when[i])+soaked(t-when[i+1]))/2*step;
    out.push(sum*W);
  }
  return out;
}
test('what a wall drinks of it as it comes is what the characteristics say, to second order',()=>{
  const nu=1e-4, W=.1, Q=1e-6/3, T=2e-3, dt=.05, wall={permeability:1e-12,viscosity:.12,porosity:.5}, rate=1e-12*3000/(.12*.5), wanted=byCharacteristics({nu,Q,W,x0:.25,x1:.35,rate,phi:.5,full:T*T/(2*rate)},[40,60],8e-3);
  const gaps=[48,96,192].map(nx=>{
    const dx=.6/nx, area=dx*W, cells=row(nx,i=>i).filter(i=>(i+.5)*dx>.25&&(i+.5)*dx<.35), f=film({nx,ny:1,length:.6,width:W,slope:Math.PI/2,viscosity:nu,inflow:Q,outlet:{from:0,to:W}}), coupon=createPorousCoupon({format:'this.porous-coupon/1',areas:cells.map(()=>area),thickness:T,...wall,closure:{kind:'front',suction:3000}}), drunk=[];
    // It drinks where the front has come, as much as it asks for or as there is.
    for(let k=1;k<=60/dt;k++){
      const wet=f.wet(), h=f.thickness(), given=coupon.demand(dt).map((v,i)=>wet[cells[i]]?Math.min(v,h[cells[i]]*area):0);
      f.advance(dt,{exchange:cells.map((cell,i)=>({cell,volume:-given[i]})).filter(({volume})=>volume!==0)});coupon.advance(dt,given);
      if(k===40/dt||k===60/dt)drunk.push(coupon.ledger().stored);
    }
    return drunk.map((v,i)=>v/wanted[i]-1);
  });
  ok(gaps[0][0]/gaps[1][0]>3&&gaps[1][0]/gaps[2][0]>3,'at 40 s: '+gaps.map(([early])=>early));ok(Math.abs(gaps[2][1])<2e-3&&Math.abs(gaps[1][1])<5e-3,'at 60 s: '+gaps.map(([,late])=>late));
});

test('what is kept goes on to the bit, what is refused changes nothing',()=>{
  const spec={format:FILM_FORMAT,nx:16,ny:12,length:.16,width:.12,slope:.2,viscosity:1e-5,tension:7e-5,contact:{angle:.1,precursor:1e-5},thickness:row(192,c=>c%16>3&&c%16<8?8e-4:0),holes:[{x:.12,y:.061,radius:.013}],bed:row(192,c=>1e-4*(c%3))}, one=createFilm(spec);
  run(one,2,4);const saved=JSON.parse(JSON.stringify(one.checkpoint())), two=createFilm(spec,{checkpoint:saved});
  const take=k=>({exchange:[{cell:20+k,volume:-1e-9},{cell:60,volume:2e-9}]});
  run(one,2,4,take);run(two,2,4,take);deepEqual(two.checkpoint(),one.checkpoint());near(one.ledger().exchanged,4e-9,1e-20);
  const before=JSON.stringify(one.checkpoint());
  for(const [options,why] of [[{exchange:[{cell:0,volume:-1}]},/cannot give/],[{exchange:[{cell:192,volume:0}]},/exchange/],[{exchange:[{cell:1,volume:0},{cell:1,volume:0}]},/exchange/],[{rain:1},/unknown/]])throws(()=>one.advance(.1,options),why);
  throws(()=>one.advance(0),/step/);equal(JSON.stringify(one.checkpoint()),before);
  for(const [name,value] of [['film','x'],['thickness',saved.thickness.map(v=>-v-1)],['time',NaN],['format','this.film/2'],['producer','x']])throws(()=>createFilm(spec,{checkpoint:{...saved,[name]:value}}),undefined,name);
  throws(()=>createFilm({...spec,tension:8e-5},{checkpoint:saved}),/another film/);
  shape({slope:2});shape({ny:0});shape({contact:{angle:.1,precursor:1e-5}},/surface tension/);shape({holes:[{x:.05,y:.4,radius:.1}]},/over an edge/);shape({holes:[{x:.4,y:.4,radius:.1}],islands:[{x:.45,y:.4,radius:.1}]},/overlap/);shape({outlet:{from:0,to:.1}},/downhill/);
  shape({bed:[1]});shape({thickness:-1});shape({islands:[{points:[[.1,.1],[.2,.2],[.3,.3]]}]},/without a surface/);shape({inflow:1e-6},/uphill/);shape({colour:1},/unknown/);
  one.dispose();throws(()=>one.thickness(),/disposed/);
});

test('exponentials, logarithms, powers and sines are right to a few last digits',()=>{
  let seed=99;const draw=()=>(seed=seed*16807%2147483647)/2147483647;
  for(let i=0;i<20000;i++){
    const x=(draw()-.5)*1400, y=2**((draw()-.5)*1900), p=(draw()-.5)*8, q=draw()*20, t=(draw()-.5)*200;
    near(exponential(x)/Math.exp(x),1,1e-15);near(logarithm(y),Math.log(y),1e-15*Math.max(1,Math.abs(Math.log(y))));near(power(q,p)/Math.pow(q,p),1,2e-14);near(sine(t),Math.sin(t),2e-15);near(cosine(t),Math.cos(t),2e-15);
  }
  deepEqual([exponential(0),exponential(-800),exponential(800),logarithm(1),power(0,2),power(3,0),power(2,10),sine(0),cosine(0)],[1,0,Infinity,0,0,1,1024,0,1]);
});
