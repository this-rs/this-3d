// A wave that turns over, by its surface alone: water without friction and without vortices under a room that weighs
// nothing, over a flat ground, the same again after each `length`. The surface is a sheet of vortices whose strength is
// found so that the water under it moves along it as its potential says (Baker, Meiron and Orszag 1982); its points go with
// the water. It knows nothing of cells: this is what the solvers that have cells are compared with.

const TWO=2*Math.PI;
// cot of a complex number, as [re, im].
function cot(x,y,out){
  if(Math.abs(y)>18){out[0]=0;out[1]=y>0?-1:1;return;}
  const s=Math.sin(2*x), c=Math.cos(2*x), under=Math.cosh(2*y)-c;
  out[0]=s/under;out[1]=-Math.sinh(2*y)/under;
}
function solve(M,b,n){
  for(let k=0;k<n;k++){
    let best=k;for(let i=k+1;i<n;i++)if(Math.abs(M[i*n+k])>Math.abs(M[best*n+k]))best=i;
    if(best!==k){for(let j=k;j<n;j++){const t=M[k*n+j];M[k*n+j]=M[best*n+j];M[best*n+j]=t;}const t=b[k];b[k]=b[best];b[best]=t;}
    for(let i=k+1;i<n;i++){const m=M[i*n+k]/M[k*n+k];if(m===0)continue;for(let j=k+1;j<n;j++)M[i*n+j]-=m*M[k*n+j];b[i]-=m*b[k];}
  }
  for(let k=n-1;k>=0;k--){let s=b[k];for(let j=k+1;j<n;j++)s-=M[k*n+j]*b[j];b[k]=s/M[k*n+k];}
  return b;
}

/** `x`, `y`, `phi`: the surface at first, from left to right over one length, and its potential. y is told from the ground. */
export function createOverturningWave({length,gravity,x,y,phi}){
  const n=x.length, da=TWO/n, k0=Math.PI/length;
  if(n%2||y.length!==n||phi.length!==n)throw new RangeError('overturning wave: as many places as potentials, an even number');
  let X=Float64Array.from(x), Y=Float64Array.from(y), P=Float64Array.from(phi), time=0;
  // The slope of what comes round, from all of it: exact for what the points can carry.
  const wave=new Float64Array(n);
  for(let j=1;j<n;j++)wave[j]=.5*(j%2?-1:1)/Math.tan(j*Math.PI/n);
  const slope=v=>{const out=new Float64Array(n);for(let j=0;j<n;j++){let s=0;for(let k=0;k<n;k++)if(k!==j)s+=wave[(j-k+n)%n]*v[k];out[j]=s;}return out;};
  // What two points beside each other cannot tell apart is taken out.
  function smooth(v){
    const out=new Float64Array(n), at=j=>v[(j%n+n)%n];
    for(let j=0;j<n;j++)out[j]=v[j]-(20*v[j]-15*(at(j-1)+at(j+1))+6*(at(j-2)+at(j+2))-(at(j-3)+at(j+3)))/64;
    return out;
  }
  const line=j=>j*length/n, one=[0,0];
  function rates(X,Y,P){
    const flatX=X.map((v,j)=>v-line(j)), xa=slope(flatX).map(v=>v+length/TWO), ya=slope(Y), pa=slope(P);
    const M=new Float64Array(n*n), U=new Float64Array(n*n), W=new Float64Array(n*n);
    for(let j=0;j<n;j++)for(let k=0;k<n;k++){
      let u=0, w=0;
      // (u − i w) = 1/(2 i L) cot(π (z − z′)/L) for a vortex of one; the ground is a mirror.
      if((j-k)%2){cot(k0*(X[j]-X[k]),k0*(Y[j]-Y[k]),one);u+=one[1]*2*da/(2*length);w+=one[0]*2*da/(2*length);}
      cot(k0*(X[j]-X[k]),k0*(Y[j]+Y[k]),one);u-=one[1]*da/(2*length);w-=one[0]*da/(2*length);
      U[j*n+k]=u;W[j*n+k]=w;
      M[j*n+k]=u*xa[j]+w*ya[j]+(j===k?.5:0);
    }
    const g=solve(M,Float64Array.from(pa),n), u=new Float64Array(n), w=new Float64Array(n), rise=new Float64Array(n);
    for(let j=0;j<n;j++){
      let a=0, b=0;
      for(let k=0;k<n;k++){a+=U[j*n+k]*g[k];b+=W[j*n+k]*g[k];}
      const long=xa[j]*xa[j]+ya[j]*ya[j];
      a+=.5*g[j]*xa[j]/long;b+=.5*g[j]*ya[j]/long;
      u[j]=a;w[j]=b;rise[j]=.5*(a*a+b*b)-gravity*Y[j];
    }
    return {u,w,rise,xa,ya};
  }
  const moved=(v,k,dt)=>v.map((a,j)=>a+dt*k[j]);
  function step(dt){
    const a=rates(X,Y,P), b=rates(moved(X,a.u,dt/2),moved(Y,a.w,dt/2),moved(P,a.rise,dt/2)), c=rates(moved(X,b.u,dt/2),moved(Y,b.w,dt/2),moved(P,b.rise,dt/2)), d=rates(moved(X,c.u,dt),moved(Y,c.w,dt),moved(P,c.rise,dt));
    const put=(v,name)=>v.map((s,j)=>s+dt/6*(a[name][j]+2*b[name][j]+2*c[name][j]+d[name][j]));
    X=put(X,'u');Y=put(Y,'w');P=put(P,'rise');time+=dt;
    X=smooth(X.map((v,j)=>v-line(j))).map((v,j)=>v+line(j));Y=smooth(Y);P=smooth(P);
  }
  return {
    get time(){return time;},
    advance(seconds,most){const many=Math.max(1,Math.ceil(seconds/most));for(let q=0;q<many;q++)step(seconds/many);},
    surface:()=>({x:X.slice(),y:Y.slice()}),
    /** m³/m under the surface; J s²/kg... the energy over the density, per metre across. */
    measure(){
      const {u,w,xa,ya}=rates(X,Y,P);
      let volume=0, energy=0, steepest=Infinity;
      for(let j=0;j<n;j++){volume+=Y[j]*xa[j]*da;energy+=(.5*P[j]*(w[j]*xa[j]-u[j]*ya[j])+.5*gravity*Y[j]*Y[j]*xa[j])*da;steepest=Math.min(steepest,xa[j]);}
      return {volume,energy,steepest};
    },
    speeds(){const {u,w}=rates(X,Y,P);return {u,w};},
  };
}
