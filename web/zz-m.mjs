import {createPorousMedium} from './src/porous-medium.js';
const F={format:'this.porous-medium/1'}, sum=l=>{let s=0;for(const v of l)s+=v;return s;}, row=(n,f)=>Array.from({length:n},(_,i)=>f(i));
// Brooks–Corey, sans poids, face à p=0. Oracle: similitude par tir. S=S(η), η=z/√(D0 t): zone pleine d'épaisseur ηs derrière.
{
  const lambda=2, pe=3000, k=1e-12, mu=.12, phi=.5, g=3+2/lambda;
  // Θ(S)=pe/(3λ+1) S^{(3λ+1)/λ}; Φ(face)=pe+Θ(1). Flux q=(k/mu) dΦ/dz. φ S_t=q_z. z=η√(t), Q=S_orp √t.
  const Th=S=>pe/(3*lambda+1)*S**((3*lambda+1)/lambda), K=k/mu;
  // Front en η=c: S=0 au-delà. Équation: −φ η/2 S' = (K Θ'(S) S')' . Avec G=K dΘ/dη: G' = −φ η/2 S'. Au front: G → −φ η S/2 ... on intègre en S.
  // variables: η(S), G(S): dη/dS = K Θ'(S)/G ; dG/dS = −φ η/2 ; départ S→0: G≈−φ c S/2.
  const Tp=S=>pe/lambda*S**(g-1/lambda-1);
  const run=c=>{let S=1e-6, eta=c, G=-phi*c*S/2;const N=20000,h=(1-S)/N;const f=(S,e,G)=>[K*Tp(S)/G,-phi*e/2];
    for(let i=0;i<N;i++){const a=f(S,eta,G),b=f(S+h/2,eta+h/2*a[0],G+h/2*a[1]),d=f(S+h/2,eta+h/2*b[0],G+h/2*b[1]),e=f(S+h,eta+h*d[0],G+h*d[1]);eta+=h/6*(a[0]+2*b[0]+2*d[0]+e[0]);G+=h/6*(a[1]+2*b[1]+2*d[1]+e[1]);S+=h;}
    return [eta,G];};
  // zone pleine de 0 à ηs: flux uniforme q √t= −G(1) = K pe/ηs.
  let lo=1e-6,hi=1;for(let i=0;i<100;i++){const c=(lo+hi)/2,[es,G]=run(c);if(es<=0||-G*es<K*pe)lo=c;else hi=c;}
  const c=(lo+hi)/2,[es,G]=run(c), sorp=2*-G; // I = 2 q√t·√t
  console.log('front c',c,'plein',es,'sorptivité',sorp,'vs Washburn',Math.sqrt(2*K*pe*phi));
  for(const nz of [16,32,64,128,256]){const T=2e-3, t=10, m=createPorousMedium({...F,nx:1,ny:1,dx:.01,dy:.01,thickness:T,layers:nz,porosity:phi,permeability:k,viscosity:mu,closure:{kind:'brooks-corey',entry:pe,lambda}});
    const t0=performance.now(), r=m.advance(t,{top:{pressure:0}}), ms=performance.now()-t0;
    console.log('BC',nz,(r.came.top/1e-4/(sorp*Math.sqrt(t))-1).toExponential(3),'pas',r.steps,'front en couches',c*Math.sqrt(t)/T*nz,ms.toFixed(1)+' ms');}
}
// Green–Ampt avec charge et poids: λ grand.
{
  const lambda=40, pe=3000, k=1e-11, mu=1e-3, phi=.4, rho=1000, g=9.81, head=.05, T=.6, t=400;
  const Ks=k*rho*g/mu, psi=pe*(1+1/(3*lambda+1))/(rho*g)+head;
  let I=1e-6;for(let i=0;i<500;i++){I=Ks*t+psi*phi*Math.log(1+I/(psi*phi));}
  for(const nz of [30,60,120,240]){const m=createPorousMedium({...F,nx:1,ny:1,dx:.01,dy:.01,thickness:T,layers:nz,porosity:phi,permeability:k,viscosity:mu,gravity:[0,0,-g],closure:{kind:'brooks-corey',entry:pe,lambda}});
    const t0=performance.now(), r=m.advance(t,{top:{pressure:rho*g*head}}), ms=performance.now()-t0;
    console.log('GA',nz,'I',r.came.top/1e-4,'oracle',I,(r.came.top/1e-4/I-1).toExponential(2),'pas',r.steps,ms.toFixed(1)+' ms');}
}
