// What a porous material does with a liquid, as two curves of its saturation S:
// the suction it holds it with, x(S) in pascals, and the share of its
// permeability that is left, k(S). Four families, each a stated form with
// authored parameters:
//
//   brooks-corey   x = entry S^(−1/λ)                  k = S^(3 + 2/λ)
//   van-genuchten  x = suction (S^(−1/m) − 1)^(1/n)    k = S^½ (1 − (1 − S^(1/m))^m)²,  m = 1 − 1/n
//   gardner        x = −suction ln S                   k = S
//   haverkamp      x = suction ((1 − S)/S)^(1/β)       k = 1/(1 + (x/conduction)^γ)
//
// What moves the liquid is the potential Θ(S) = ∫ k dx, from where it is dry.
// Neither S nor Θ is a good unknown everywhere: where it is nearly full a hair
// of S is a lot of Θ, and where it is dry the other way round. Their sum
// s = S + Θ/E is (Brenner and Cancès 2017): both are told by a table of s,
// straight to a few parts in 10¹⁰. Beyond the end of it the pores are full, and
// Θ goes on as the pressure.
import {exponential,logarithm,power} from './portable-math.js';

const KNOTS=1024;
const within=(v,low,high)=>typeof v==='number'&&v>=low&&v<=high;
// Gauss's four points in 0…1, and what each weighs.
const GAUSS=[[.06943184420297371,.17392742256872692],[.33000947820757187,.3260725774312731],[.6699905217924281,.3260725774312731],[.9305681557970262,.17392742256872692]];

// (1 − d)^(−p) − 1, without losing what is left of it when d is nearly nothing.
const beyond=(d,p)=>d>1e-3?power(1-d,-p)-1:p*d*(1+(p+1)/2*d*(1+(p+2)/3*d*(1+(p+3)/4*d*(1+(p+4)/5*d*(1+(p+5)/6*d)))));

/**
 * One authored closure, read. Of a saturation S, and of the d = 1 − S that is empty: the suction, in Pa, and the share of
 * the permeability that is left; of a suction, the saturation. `rises` is how fast the suction grows with y, where
 * d = (1 − y)^bend. `need` refuses.
 */
export function readClosure(source,need){
  need(source&&typeof source==='object'&&!Array.isArray(source),'closure');
  const {kind}=source, only=(...keys)=>need(Object.keys(source).every(key=>key==='kind'||keys.includes(key)),'closure: unknown field'), pascals=v=>within(v,1e-3,1e9);
  if(kind==='brooks-corey'){
    only('entry','lambda','power');
    const {entry,lambda,power:grade=3+2/lambda}=source;
    need(pascals(entry)&&within(lambda,.05,50)&&within(grade,1,60),'closure: entry (Pa), lambda or power');
    return {entry,bend:1,suction:S=>entry*power(S,-1/lambda),rises:S=>entry/lambda*power(S,-1/lambda-1),conducts:S=>power(S,grade),holds:x=>x<=entry?1:power(x/entry,-lambda),authored:{kind,entry,lambda,power:grade}};
  }
  if(kind==='van-genuchten'){
    only('suction','n','connectivity');
    const {suction,n,connectivity=.5}=source, m=1-1/n;
    need(pascals(suction)&&within(n,1.05,20)&&within(connectivity,-2,5),'closure: suction (Pa), n or connectivity');
    return {entry:0,bend:n,
      suction:(S,d=1-S)=>d<=0?0:suction*power(beyond(d,1/m),1/n),
      rises:(S,d,r)=>{const a=beyond(d,1/m);return suction/m*power(S,-1/m-1)*(power(a,1/n)/a)*power(r,n-1);},
      conducts:(S,d=1-S)=>{
        if(d<=0)return 1;
        if(S<=0)return 0;
        const b=power(S,1/m), left=b<.5?-beyond(b,-m):1-power(-beyond(d,-1/m),m);
        return power(S,connectivity)*left*left;
      },
      holds:x=>x<=0?1:power(1+power(x/suction,n),-m),authored:{kind,suction,n,connectivity}};
  }
  if(kind==='gardner'){
    only('suction');
    const {suction}=source;
    need(pascals(suction),'closure: suction (Pa)');
    return {entry:0,bend:1,suction:S=>-suction*logarithm(S),rises:S=>suction/S,conducts:S=>S,holds:x=>x<=0?1:exponential(-x/suction),authored:{kind,suction}};
  }
  if(kind==='haverkamp'){
    only('suction','beta','conduction','gamma');
    const {suction,beta,conduction,gamma}=source;
    need(pascals(suction)&&pascals(conduction)&&within(beta,1.05,20)&&within(gamma,1.2,40),'closure: suction, beta, conduction or gamma');
    const x=(S,d=1-S)=>d<=0?0:suction*power(d/S,1/beta);
    return {entry:0,bend:beta,suction:x,rises:(S,d,r)=>x(S,d)/(S*r),conducts:(S,d=1-S)=>1/(1+power(x(S,d)/conduction,gamma)),holds:v=>v<=0?1:1/(1+power(v/suction,beta)),authored:{kind,suction,beta,conduction,gamma}};
  }
  return need(false,'closure: brooks-corey, van-genuchten, gardner or haverkamp');
}

/**
 * The table of a closure: `end`, the s at which the pores are full; `full`, Θ there; `unit`, the E above; and for each of
 * its knots S, Θ, the suction X, their slopes in s, and k. With a `drying` closure, G: by how much that one holds more
 * tightly. Below the knot `low`, X and G are too steep for a table, and S tells them.
 */
export function tabulate(closure,drying=null){
  const {entry,bend,suction,rises,conducts}=closure;
  // S = 1 − (1 − y)^bend: near where it is full, y goes as the suction itself.
  const r=new Float64Array(1), empty=y=>{r[0]=1-y;return bend===1?r[0]:power(r[0],bend);}, share=(y,d)=>bend===1?y:1-d, climbs=()=>bend===1?1:bend*power(r[0],bend-1);
  const rate=y=>{const d=empty(y), S=share(y,d);return conducts(S,d)*rises(S,d,r[0]);};
  const over=(from,to)=>{let sum=0;for(const [p,w] of GAUSS)sum+=w*rate(from+p*(to-from));return sum*(to-from);};
  const theta=new Float64Array(KNOTS+1);
  for(let i=0;i<KNOTS;i++)theta[i+1]=theta[i]+over(i/KNOTS,(i+1)/KNOTS);
  const full=theta[KNOTS], unit=full+entry, end=1+full/unit;
  const S=new Float64Array(KNOTS+1), T=new Float64Array(KNOTS+1), slopeS=new Float64Array(KNOTS+1), slopeT=new Float64Array(KNOTS+1), k=new Float64Array(KNOTS+1);
  const X=new Float64Array(KNOTS+1).fill(Infinity), slopeX=new Float64Array(KNOTS+1), G=new Float64Array(KNOTS+1);
  let i=0;
  for(let n=1;n<KNOTS;n++){
    const s=n/KNOTS*end, y1=()=>(i+1)/KNOTS;
    while(i<KNOTS-1&&share(y1(),empty(y1()))+theta[i+1]/unit<s)i++;
    let low=i/KNOTS, high=(i+1)/KNOTS, y=(low+high)/2;
    for(let turn=0;turn<8;turn++){
      const value=theta[i]+over(i/KNOTS,y), flow=rate(y)/unit, d=empty(y), miss=share(y,d)+value/unit-s;
      if(miss>0)high=y;else low=y;
      const next=y-miss/(climbs()+flow);
      y=next>=low&&next<=high?next:(low+high)/2;
    }
    const d=empty(y), held=share(y,d), up=climbs();
    S[n]=held;T[n]=(s-held)*unit;k[n]=conducts(held,d);
    const flow=rate(y)/unit;
    slopeS[n]=up/(up+flow);slopeT[n]=unit*flow/(up+flow);
    X[n]=suction(held,d);slopeX[n]=-slopeT[n]/k[n];
    if(drying)G[n]=drying.suction(held,d)-X[n];
  }
  S[KNOTS]=1;T[KNOTS]=full;k[KNOTS]=1;X[KNOTS]=entry;
  if(drying)G[KNOTS]=drying.entry-entry;
  // At the two ends the slopes may have no closed value: those of the line to the next knot do.
  const step=end/KNOTS;
  slopeS[0]=S[1]/step;slopeT[0]=T[1]/step;slopeS[KNOTS]=(1-S[KNOTS-1])/step;slopeT[KNOTS]=(full-T[KNOTS-1])/step;
  // Never steeper than what keeps the curve between two knots from going back.
  for(const [value,slope] of [[S,slopeS],[T,slopeT]])for(let n=0;n<=KNOTS;n++){
    const before=n>0?3*(value[n]-value[n-1])/step:Infinity, after=n<KNOTS?3*(value[n+1]-value[n])/step:Infinity;
    slope[n]=Math.max(0,Math.min(slope[n],before,after));
  }
  slopeX[KNOTS]=-slopeT[KNOTS];
  let low=1;
  while(low<KNOTS&&S[low]<.3)low++;
  return {entry,full,unit,end,step,knots:KNOTS,low,S,T,slopeS,slopeT,k,X,slopeX,G};
}
/** At which s the pores hold `S`: the other way round. */
export function whereHolds(table,S){
  if(S<=0)return 0;
  if(S>=1)return table.end;
  let low=0, high=table.knots;
  while(high-low>1){const m=(low+high)>>1;if(table.S[m]<=S)low=m;else high=m;}
  // In that stretch the curve is a cubic: halved until there is nothing left to halve.
  const h=table.step, a=table.S[low], b=table.S[low+1], p=table.slopeS[low]*h, q=table.slopeS[low+1]*h;
  let from=0, to=1;
  for(let turn=0;turn<54;turn++){
    const t=(from+to)/2, value=a+t*(p+t*(3*(b-a)-2*p-q+t*(2*(a-b)+p+q)));
    if(value<=S)from=t;else to=t;
  }
  return (low+(from+to)/2)*h;
}
