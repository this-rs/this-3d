import {createPorousMedium} from './src/porous-medium.js';
const F={format:'this.porous-medium/1'}, sum=l=>{let s=0;for(const v of l)s+=v;return s;}, row=(n,f)=>Array.from({length:n},(_,i)=>f(i)), g=9.81, rho=1000;
const which=(process.argv[2]??'').split(','), on=k=>which[0]===''||which.includes(k);
const vg=(suction,n)=>x=>x<=0?1:(1+(x/suction)**n)**-(1-1/n), bc=(e,l)=>x=>x<=e?1:(x/e)**-l;
// 1. Au repos, au-dessus d'une nappe: sec qui boit, plein qui s'égoutte, deux courbes.
if(on('repos'))for(const [name,closure,drying,Sw,Sd] of [['vg',{kind:'van-genuchten',suction:2000,n:3},{kind:'van-genuchten',suction:4000,n:3},vg(2000,3),vg(4000,3)],['bc',{kind:'brooks-corey',entry:1500,lambda:3},{kind:'brooks-corey',entry:3000,lambda:3},bc(1500,3),bc(3000,3)]])for(const full of [0,1]){
  const T=1, nz=40, m=createPorousMedium({...F,nx:1,ny:1,dx:.05,dy:.05,thickness:T,layers:nz,porosity:.4,permeability:1e-10,viscosity:1e-3,gravity:[0,0,-g],closure,...(process.argv[3]==='simple'?{}:{drying}),saturation:full});
  const t0=performance.now();let steps=0,r;for(const t of [1e3,1e4,1e5,1e6,1e7,1e8]){r=m.advance(t,{bottom:{pressure:0}});steps+=r.steps;}
  const S=m.saturation(), want=full&&process.argv[3]!=='simple'?Sd:Sw;
  console.log('repos',name,full?'égoutté':'bu','écart max',Math.max(...S.map((v,k)=>Math.abs(v-want(rho*g*(k+.5)/nz)))).toExponential(2),'pas',steps,'tenu',r.held/r.capacity,'résidu',r.residual.toExponential(1),(performance.now()-t0).toFixed(0)+' ms','haut S',S[nz-1],want(rho*g*(1-.5/nz)));
}
// 2. Deux moitiés à plat, hystérésis: ce qui se vide reste sur sa courbe.
if(on('moities')){
  const ew=1500, ed=2600, l=2, N=64, S1=.9, m=createPorousMedium({...F,nx:N,ny:1,dx:.01,dy:.05,thickness:.02,layers:1,porosity:.4,permeability:1e-10,viscosity:1e-3,closure:{kind:'brooks-corey',entry:ew,lambda:l},drying:{kind:'brooks-corey',entry:ed,lambda:l},saturation:row(N,c=>c<N/2?S1:.05)});
  let steps=0;for(const t of [1e2,1e3,1e4,1e5,1e6,1e7,1e8])steps+=m.advance(t).steps;const S=m.saturation(),p=m.pressure();
  console.log('moitiés: S0,milieu,fin',S[0],S[N/2-1],S[N/2],S[N-1],'p',p[0],p[N/2-1],p[N/2],p[N-1],'pas',steps);
}
// 3. Disque qui boit par sa tranche: série de Bessel (Gardner).
if(on('disque')){
  const J0=x=>{let s=0,t=1;for(let k=1;k<200;k++){s+=t;t*=-(x*x/4)/(k*k);}return s;}; const zeros=[];for(let k=0;k<40;k++){let lo=(k+.5)*Math.PI,hi=(k+1)*Math.PI;for(let i=0;i<80;i++){const m=(lo+hi)/2;(J0(lo)*J0(m)<=0)?hi=m:lo=m;}zeros.push((lo+hi)/2);if(lo>30)break;}
  const a=.0413, D=1e-11*1000/(1e-3*.4), t=8;let M=1;for(const z of zeros)M-=4/(z*z)*Math.exp(-D*z*z*t/(a*a));
  for(const N of [12,24,48,96]){const L=.1, m=createPorousMedium({...F,nx:N,ny:N,dx:L/N,dy:L/N,footprint:{x:.0503,y:.0489,radius:a},thickness:.01,layers:1,porosity:.4,permeability:1e-11,viscosity:1e-3,closure:{kind:'gardner',suction:1000}});
  const t0=performance.now(), r=m.advance(t,{rim:{pressure:0}});
  console.log('disque',N,'pris',r.came.rim/r.capacity,'série',M,'écart',(r.came.rim/r.capacity/M-1).toExponential(2),'pores',r.capacity/(.4*.01*Math.PI*a*a)-1,'pas',r.steps,(performance.now()-t0).toFixed(0)+' ms');}
}
// 4. Séchage: débit constant puis décroissant (Gardner, D constant).
if(on('sec')){
  // Plaque T, fond scellé, S0=1 (p=-0+), taux e par la face du haut jusqu'à S(haut)=0. 
  const T=.02, D=2e-12*1000/(1e-3*.4), phi=.4, e=2*D*phi/T*.6; // q T/(D φ)=1.2
  const Bi=e*T/(D*phi); // S(T,t)=1−Bi( τ+1/3 − 2Σ (−1)^n... ) en z=T : 1 − Bi(τ + 1/3 − (2/π²)Σ e^{−n²π²τ}/n²)
  const face=t=>{const tau=D*t/(T*T);let s=tau+1/3;for(let n=1;n<400;n++)s-=2/(n*n*Math.PI**2)*Math.exp(-n*n*Math.PI**2*tau);return 1-Bi*s;};
  let lo=0,hi=1e4;for(let i=0;i<80;i++){const m=(lo+hi)/2;face(m)>0?lo=m:hi=m;}
  console.log('fin du débit constant à',lo);
  for(const nz of [16,32,64]){const m=createPorousMedium({...F,nx:1,ny:1,dx:.01,dy:.01,thickness:T,layers:nz,porosity:phi,permeability:2e-12,viscosity:1e-3,closure:{kind:'gardner',suction:1000},saturation:1});
    const a=m.advance(lo*.98,{top:{drying:e}}), gone1=a.dried/(e*1e-4*lo*.98);let rate=0;
    const marks=[];for(let k=0;k<4;k++){const r=m.advance(T*T/D*.5,{top:{drying:e}});const q=m.propose(1,{top:{drying:e}});marks.push(q.dried.top[0]/1e-4/e);}
    console.log('sec',nz,'débit constant',gone1,'puis',marks.map(v=>v.toFixed(5)).join(' '),'rapport (exp −π²/8)',marks.slice(1).map((v,i)=>(v/marks[i]/Math.exp(-(Math.PI**2)/8)).toFixed(5)).join(' '));}
}
// 5. Infiltration linéaire de Gardner avec poids: solution stationnaire et front.
if(on('poids')){
  // S=e^{−αx}: ∂S/∂t = D S_zz' + V S_z' (z' vers le bas), D=K/(αφ)·…, V=K/φ avec K=kρg/μ, α_h=ρg/suction. Face S=1, S=0 au départ, demi-infini: Ogata–Banks.
  const s=1500,k=2e-12,mu=1e-3,phi=.4,K=k*rho*g/mu, D=k*s/(mu*phi), V=K/phi;
  const erfc=x=>{const z=Math.abs(x),t=1/(1+.5*z);const r=t*Math.exp(-z*z-1.26551223+t*(1.00002368+t*(.37409196+t*(.09678418+t*(-.18628806+t*(.27886807+t*(-1.13520398+t*(1.48851587+t*(-.82215223+t*.17087277)))))))));return x>=0?r:2-r;};
  const ex=(z,t)=>.5*(erfc((z-V*t)/(2*Math.sqrt(D*t)))+Math.exp(V*z/D)*erfc((z+V*t)/(2*Math.sqrt(D*t))));
  for(const nz of [25,50,100,200]){const T=2,t=8000, m=createPorousMedium({...F,nx:1,ny:1,dx:.01,dy:.01,thickness:T,layers:nz,porosity:phi,permeability:k,viscosity:mu,gravity:[0,0,-g],closure:{kind:'gardner',suction:s}});
    const t0=performance.now(), r=m.advance(t,{top:{pressure:0}}), S=m.saturation(), err=sum(row(nz,i=>Math.abs(S[nz-1-i]-ex((i+.5)*T/nz,t))))/sum(row(nz,i=>ex((i+.5)*T/nz,t)));
    console.log('poids',nz,'V t',V*t,'√(Dt)',Math.sqrt(D*t),'écart L1',err.toExponential(2),'pas',r.steps,(performance.now()-t0).toFixed(0)+' ms');}
}
