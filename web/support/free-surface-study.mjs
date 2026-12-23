// The tables of docs/free-surface.md. node support/free-surface-study.mjs wave|ripple|turning|breaking|bubble|slot|hole|bore|cost [sizes]
import {createFreeSurface,FREE_SURFACE_FORMAT} from '../src/free-surface.js';
import {coverGrid} from '../src/plane-shapes.js';
import {createOverturningWave} from './overturning-wave.mjs';

const g=9.81, STILL={density:1000,viscosity:0}, build=spec=>createFreeSurface({format:FREE_SURFACE_FORMAT,...spec});
const cells=(nx,ny,nz,share)=>{const out=new Float64Array(nx*ny*nz);for(let k=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)out[i+nx*(j+ny*k)]=Math.max(0,Math.min(1,share(i,j,k)));return out;};
const disc=(nx,ny,x,y,R,many=400)=>{const out=new Float64Array(nx*ny);for(let i=0;i<nx;i++)for(let a=0;a<many;a++){const X=i+(a+.5)/many-x, rest=R*R-X*X;if(rest<=0)continue;const s=Math.sqrt(rest);for(let j=Math.max(0,Math.floor(y-s));j<=Math.min(ny-1,Math.floor(y+s));j++)out[i+nx*j]+=Math.max(0,Math.min(j+1,y+s)-Math.max(j,y-s))/many;}return out.map(v=>v>1-1e-9?1:v);};
/** A steep wave of one metre over half a metre of water: `a` high. As the surface alone does it, and in cells. */
export const WAVE={L:1,H:.5,a:.09};
const K=2*Math.PI/WAVE.L, OMEGA=Math.sqrt(g*K*Math.tanh(K*WAVE.H)), B=WAVE.a*g/OMEGA/Math.cosh(K*WAVE.H);
export function alone(N){const x=Array.from({length:N},(_,q)=>q*WAVE.L/N), y=x.map(v=>WAVE.H+WAVE.a*Math.cos(K*v));return createOverturningWave({length:WAVE.L,gravity:g,x,y,phi:x.map((v,q)=>B*Math.cosh(K*y[q])*Math.sin(K*v))});}
export function covered(surface,n){
  const line=[];for(let r=-1;r<6;r++)surface.x.forEach((x,q)=>line.push([x+r*WAVE.L,surface.y[q]]));
  const from=line.findIndex(([x])=>x>=0), to=line.findLastIndex(([x])=>x<=5*WAVE.L), points=[[0,0],[5*WAVE.L,0],[5*WAVE.L,line[to][1]],...line.slice(from,to+1).reverse(),[0,line[from][1]]];
  const {cover}=coverGrid({nx:5*n,ny:n,dx:WAVE.L/n,dy:WAVE.L/n,points}), out=new Float64Array(n*n);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++)out[i+n*j]=Math.min(1,cover[2*n+i+5*n*j]);
  return out;
}
export function breaker(n,more={}){
  const h=WAVE.L/n, fill=covered(alone(256).surface(),n), psi=(i,j)=>B*Math.sinh(K*j*h)*Math.cos(K*i*h), flow={x:new Float64Array(n*n),y:new Float64Array(n*n)};
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){const c=i+n*j;if(fill[c]>0||fill[j*n+(i+n-1)%n]>0)flow.x[c]=(psi(i,j+1)-psi(i,j))/h;if(j>0&&(fill[c]>0||fill[c-n]>0))flow.y[c]=(psi(i,j)-psi(i+1,j))/h;}
  return build({nx:n,ny:n,cell:h,wrap:['x'],slip:true,liquid:{density:1000,viscosity:1e-3},fill,flow,...more});
}
const timed=work=>{const start=performance.now(), told=work();return [told,(performance.now()-start)/1000];};
const studies={
  wave(sizes=[16,32,64,128]){
    const L=1, H=.5, a=.01, k=Math.PI/L, omega=Math.sqrt(g*k*998.8/(1000/Math.tanh(k*H)+1.2/Math.tanh(k*(L-H)))), T=2*Math.PI/omega;
    console.log('| Cells a side | Period, off by | Height after 4 periods | Energy after 4 periods |\n| --- | --- | --- | --- |');
    for(const n of sizes){
      const h=L/n, w=build({nx:n,ny:n,cell:h,slip:true,liquid:STILL,gas:{density:1.2,viscosity:0},fill:cells(n,n,1,(i,j)=>(H+a*(Math.sin(k*(i+1)*h)-Math.sin(k*i*h))/(k*h))/h-j)}), seen=[], level=(1000*g*H*H/2+1.2*g*.375)*h, energy=()=>{const e=w.energy();return e.moving+e.lifted-level;}, e0=energy();
      for(let q=0;q<160;q++){w.advance(T/40);const f=w.fraction();let s=0;for(let i=0;i<n;i++){let e=0;for(let j=0;j<n;j++)e+=f[i+n*j];s+=(e*h-H)*Math.cos(k*(i+.5)*h);}seen.push(2*s/n/a);}
      const zeros=[];for(let q=1;q<seen.length;q++)if(seen[q-1]*seen[q]<0)zeros.push(q+seen[q-1]/(seen[q-1]-seen[q]));
      console.log(`| ${n} | ${((2*(zeros.at(-1)-zeros[0])/(zeros.length-1)/40-1)*100).toFixed(3)} % | ${Math.max(...seen.slice(-3)).toFixed(4)} | ${(energy()/e0).toFixed(3)} |`);
    }
  },
  ripple(sizes=[8,16,32,64]){
    // Nothing that weighs: what brings it back is its surface alone.
    const L=.01, H=L/2, a=.01*L, sigma=.072, k=2*Math.PI/L, T=2*Math.PI/Math.sqrt(sigma*k**3/((1000+1.2)/Math.tanh(k*H)));
    console.log('| Cells for its length | Period, off by | Height after 4 periods |\n| --- | --- | --- |');
    for(const n of sizes){
      const h=L/n, w=build({nx:n,ny:n,cell:h,gravity:[0,0,0],wrap:['x'],slip:true,tension:sigma,liquid:STILL,gas:{density:1.2,viscosity:0},fill:cells(n,n,1,(i,j)=>(H+a*(Math.sin(k*(i+1)*h)-Math.sin(k*i*h))/(k*h))/h-j)}), seen=[];
      for(let q=0;q<160;q++){w.advance(T/40);const f=w.fraction();let s=0;for(let i=0;i<n;i++){let e=0;for(let j=0;j<n;j++)e+=f[i+n*j];s+=(e*h-H)*Math.cos(k*(i+.5)*h);}seen.push(2*s/n/a);}
      const zeros=[];for(let q=1;q<seen.length;q++)if(seen[q-1]*seen[q]<0)zeros.push(q+seen[q-1]/(seen[q-1]-seen[q]));
      console.log(`| ${n} | ${((2*(zeros.at(-1)-zeros[0])/(zeros.length-1)/40-1)*100).toFixed(2)} % | ${Math.max(...seen.slice(-22).map(Math.abs)).toFixed(3)} |`);
    }
  },
  turning(sizes=[32,64,128]){
    const stops=[.1,.2,.3,.4,.46], one=alone(256), shapes=stops.map(t=>{one.advance(t-one.time,.0005);return one.surface();});
    console.log('| Cells a metre | '+stops.map(t=>t+' s').join(' | ')+' |\n| --- |'+stops.map(()=>' --- |').join(''));
    for(const n of sizes){const w=breaker(n,{liquid:STILL,gas:{density:1,viscosity:0}});console.log(`| ${n} | `+stops.map((t,q)=>{w.advance(t-(stops[q-1]??0));const f=w.fraction(), e=covered(shapes[q],n);let d=0;for(let c=0;c<f.length;c++)d+=Math.abs(f[c]-e[c]);return (d/n/n*1000).toFixed(2)+' mm';}).join(' | ')+' |');}
  },
  breaking(sizes=[64,128]){
    console.log('| Cells a metre | Time | Energy, J/m | Air under water, cm² | Bubbles | Drops |\n| --- | --- | --- | --- | --- | --- |');
    for(const n of sizes){const w=breaker(n,{tension:.072}), h=WAVE.L/n;for(let q=1;q<=10;q++){w.advance(.2);const e=w.energy(), gas=w.pieces('gas');console.log(`| ${n} | ${(q*.2).toFixed(1)} s | ${((e.moving+e.lifted+e.surface)/h-(1000*WAVE.H**2/2+1.2*.375)*g).toFixed(1)} | ${(1e4*gas.slice(1).filter(p=>p.middle[1]<.55).reduce((a,p)=>a+p.volume/h,0)).toFixed(1)} | ${gas.length-1} | ${w.pieces('liquid').length-1} |`);}}
  },
  bubble(sizes=[20,40,80]){
    console.log('| Cells across | Fastest, m/s | When, s | Middle after 3 s, m |\n| --- | --- | --- | --- |');
    for(const n of sizes){
      const h=1/n, w=build({nx:n,ny:2*n,cell:h,gravity:[0,-.98,0],liquid:{density:1000,viscosity:10},gas:{density:100,viscosity:1},tension:24.5,slip:['-x','+x'],fill:disc(n,2*n,n/2,n/2,n/4).map(v=>1-v)}), rise=[];
      for(let q=0;q<150;q++){w.advance(.02);const f=w.fraction(), v=w.speed().y;let m=0,y=0,s=0;f.forEach((share,c)=>{const b=1-share;m+=b;y+=b*(Math.floor(c/n)+.5)*h;s+=b*(v[c]+(c+n<f.length?v[c+n]:0))/2;});rise.push([s/m,y/m]);}
      const top=rise.reduce((best,v)=>v[0]>best[0]?v:best);console.log(`| ${n} | ${top[0].toFixed(4)} | ${(.02*(rise.indexOf(top)+1)).toFixed(2)} | ${rise.at(-1)[1].toFixed(4)} |`);
    }
  },
  slot(sizes=[16,32,64]){
    console.log('| Cells for half the slot | Half | A quarter |\n| --- | --- | --- |');
    for(const m of [4,8,16,32].filter(m=>m*4<=2*Math.max(...sizes)))console.log(`| ${m} | `+[.5,.25].map(slot=>{
      const n=m/slot, h=1/n, down=Math.round(2.5*slot*n), ny=down+1+Math.round(1.25*n), w=build({nx:n,ny,cell:h,gravity:[0,0,0],liquid:STILL,gas:{density:1,viscosity:0},slip:true,open:['-y'],solids:[{from:[0,down,0],to:[n,down+1,1],through:{axis:'y',openings:[{points:[[0,0],[slot,0],[slot,h],[0,h]]}]}}],fill:cells(n,ny,1,(i,j)=>j<down?0:1)});
      if(n>2*Math.max(...sizes))return '—';
      const T=3.6*slot;for(let q=0;q<12;q++)w.advance(T/12,{given:{'+y':new Float64Array(n).fill(h*h*T/12)}});
      const f=w.fraction();let s=0;for(let i=0;i<n;i++)s+=f[i+n*(down-1-Math.round(2*m))];return (s*h/slot).toFixed(4);
    }).join(' | ')+' |');
  },
  hole(sizes=[4,6]){
    console.log('| Cells for the radius | Q / (A √(2 g H)) while it falls from 6.5 to 5 cm |\n| --- | --- |');
    for(const R of sizes){
      // A quarter of a tank 10 cm wide, a hole of 2 cm of radius in its corner; two walls that hold nothing back are its middle.
      const h=.02/R, n=Math.round(.05/h), down=Math.round(.03/h), up=Math.round(.075/h), ny=down+1+up, w=build({nx:n,ny,nz:n,cell:h,slip:true,open:['-y','+y'],liquid:{density:1000,viscosity:1e-3},fill:cells(n,ny,n,(i,j)=>j>down?1:0),
        solids:[{from:[0,down,0],to:[n,down+1,n],through:{axis:'y',openings:[{points:[[0,0],...Array.from({length:65},(_,q)=>[.02*Math.cos(q*Math.PI/128),.02*Math.sin(q*Math.PI/128)])]}]}}]});
      const above=()=>{const f=w.fraction();let s=0;for(let q=0;q<f.length;q++)if(Math.floor(q/n)%ny>down)s+=f[q];return s*h**3/(n*h)**2;};
      let was=above();const told=[];while(was>.05){w.advance(.0125);const now=above(), H=(was+now)/2;if(H<.065)told.push((was-now)*(n*h)**2/.0125/(Math.PI*.0004/4*Math.sqrt(2*g*H)));was=now;}
      console.log(`| ${R} | ${(told.reduce((a,b)=>a+b,0)/told.length).toFixed(3)} |`);
    }
  },
  bore(sizes=[8]){
    console.log('| Cells for the water it runs into | Height behind / Bélanger | Roller, h₁² | Air under water, h₁² |\n| --- | --- | --- | --- |');
    const h1=.1, h2=.25, c=Math.sqrt(g*h2*(h1+h2)/(2*h1)), u=c*(h2-h1)/h2;
    for(const m of sizes){
      const h=h1/m, nx=22*m, ny=5*m, N=32, T=16*h1/c, w=build({nx,ny,cell:h,slip:true,open:['+y'],liquid:{density:1000,viscosity:1e-3},tension:.072,fill:cells(nx,ny,1,(i,j)=>j<m?1:0)}), given=new Float64Array(ny).map((_,j)=>Math.max(0,Math.min(1,h2/h-j))*u*h*h*T/N);
      let rolls=0, caught=0, depth;
      for(let q=0;q<N;q++){w.advance(T/N,{given:{'-x':given}});const f=w.fraction(), v=w.speed().x;depth=Array.from({length:nx},(_,i)=>{let s=0;for(let j=0;j<ny;j++)s+=f[i+nx*j];return s*h;});if(q<N/2)continue;for(let s=0;s<f.length;s++)if(f[s]>.5&&s%nx<nx-1&&(v[s]+v[s+1])/2>c)rolls+=h*h/(N/2);caught+=w.pieces('gas').slice(1).reduce((a,p)=>a+p.volume/h,0)/(N/2);}
      const toe=depth.findLastIndex(d=>d>1.2*h1), behind=depth.slice(m,toe-6*m).reduce((a,b)=>a+b)/(toe-7*m);console.log(`| ${m} | ${(behind/h2).toFixed(3)} | ${(rolls/h1/h1).toFixed(2)} | ${(caught/h1/h1).toFixed(2)} |`);
    }
  },
  cost(sizes=[32,64,128]){
    console.log('| Scene | Cells | Steps | ms a step |\n| --- | --- | --- | --- |');
    for(const n of sizes){const w=breaker(n,{tension:.072});w.advance(.5);const [r,s]=timed(()=>w.advance(.3));console.log(`| The wave as it breaks | ${n}² | ${r.steps} | ${(1000*s/r.steps).toFixed(1)} |`);}
    for(const n of sizes.filter(n=>n<=48)){const w=build({nx:n,ny:n,nz:n,cell:1/n,slip:true,liquid:{density:1000,viscosity:1e-3},tension:.072,fill:cells(n,n,n,(i,j,k)=>Math.min(1,Math.max(0,.4*n-i))*Math.min(1,Math.max(0,.5*n-k))*Math.min(1,Math.max(0,.6*n-j)))});w.advance(.15);const [r,s]=timed(()=>w.advance(.05));console.log(`| A block of water that falls apart | ${n}³ | ${r.steps} | ${(1000*s/r.steps).toFixed(0)} |`);}
  },
};
if(import.meta.url===`file://${process.argv[1]}`){
  const [name,sizes]=process.argv.slice(2);
  if(!studies[name])throw new Error('one of '+Object.keys(studies).join(', '));
  studies[name](sizes?.split(',').map(Number));
}
