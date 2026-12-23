import {createFilm} from './src/film.js';
import {createPorousCoupon} from './src/porous-coupon.js';
// Un film qui descend un mur, et une bande qui boit: par caractéristiques, puis par le film et l'éprouvette.
const nu=1e-4, g=9.81, m=g/(3*nu), W=.1, Q=1e-6/3, phi=.5, k=1e-12, pc=3000, mu=.12, T=2e-3, r=k*pc/(mu*phi), x0=.25, x1=.35, hn=Math.cbrt(Q/(W*m));
export function reference(until,dt,N=200001){
  const t0=x0/(m*hn*hn), full=T*T/(2*r), dxs=(x1-x0)/(N-1), reached=new Float64Array(N).fill(Infinity), X=[x0], H=[hn], out=[];reached[0]=t0;
  const when=x=>{const q=(x-x0)/dxs, i=Math.floor(q);return i>=N-1?reached[N-1]:reached[i+1]<Infinity?reached[i]+(q-i)*(reached[i+1]-reached[i]):reached[i];};
  const drinks=(x,a,b)=>{const at=when(x), cut=v=>Math.sqrt(Math.min(full,Math.max(0,v-at)));return phi*Math.sqrt(2*r)*(cut(b)-cut(a));};
  let s=x0, front=hn, t=t0, filled=0, first=0;
  for(const end of until){
    while(t<end-1e-12){
      const d=Math.min(dt,end-t), next=s+m*front*front*d, last=Math.min(N-1,Math.floor((next-x0)/dxs));
      for(let i=filled+1;i<=last;i++)reached[i]=t+d*(x0+i*dxs-s)/(next-s);
      filled=Math.max(filled,last);
      for(let j=first;j<X.length;j++){
        const h=H[j], x=X[j], half=Math.max(0,h-(x<x1?drinks(x,t,t+d/2):0)), middle=x+1.5*m*h*h*d;
        H[j]=Math.max(0,h-(middle<x1?drinks(middle,t,t+d):0));X[j]=x+3*m*half*half*d;
      }
      s=next;
      while(first<X.length&&X[first]>=s)first++;
      // The nearest is still behind: between it and the front, h − h_front is half of what the wall has drunk there.
      if(first<X.length){const behind=s-X[first];front=H[first]-(s<x1?phi*Math.sqrt(2*r*behind/(m*front*front))/2:0);}
      t+=d;X.push(x0);H.push(hn);
      if(first>4096){X.splice(0,first);H.splice(0,first);first=0;}
    }
    let sum=0;for(let i=0;i<N-1&&reached[i]<Infinity;i++){const a=Math.sqrt(Math.min(full,Math.max(0,t-reached[i]))), b=reached[i+1]<Infinity?Math.sqrt(Math.min(full,Math.max(0,t-reached[i+1]))):0;sum+=(a+b)/2*dxs;}
    out.push({t,drunk:sum*phi*Math.sqrt(2*r)*W*1e6,front:s});
  }
  return out;
}
for(const dt of [8e-3,4e-3,2e-3]){const t0=performance.now();console.log('réf',dt,JSON.stringify(reference([40,60],dt)),(performance.now()-t0).toFixed(0)+' ms');}
for(const nx of [48,96,192]){
  const L=.6, dx=L/nx, film=createFilm({format:'this.film/1',nx,ny:1,length:L,width:W,slope:Math.PI/2,viscosity:nu,inflow:Q,outlet:{from:0,to:W}}), cells=[];for(let i=0;i<nx;i++)if((i+.5)*dx>x0&&(i+.5)*dx<x1)cells.push(i);
  const coupon=createPorousCoupon({format:'this.porous-coupon/1',areas:cells.map(()=>dx*W),thickness:T,porosity:phi,permeability:k,viscosity:mu,closure:{kind:'front',suction:pc}});
  const dt=.05, t0=performance.now(), marks=[];
  for(let i=1;i<=60/dt;i++){const wet=film.wet(), h=film.thickness(), asked=coupon.demand(dt), given=asked.map((v,c)=>wet[cells[c]]?Math.min(v,h[cells[c]]*dx*W):0);film.advance(dt,{exchange:cells.map((cell,c)=>({cell,volume:-given[c]})).filter(({volume})=>volume!==0)});coupon.advance(dt,given);if(i*dt===40||i*dt===60)marks.push((coupon.ledger().stored*1e6).toFixed(5));}
  console.log('film',nx,marks.join(' '),(performance.now()-t0).toFixed(0)+' ms');
}
