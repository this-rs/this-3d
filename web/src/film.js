// A film of liquid on a tilted plane, to second order in space and in time: it
// runs down, spreads, climbs under what draws it, and meets what is dry at an
// angle of its own. Thickness h(x, y) is measured across the plane; x runs down
// it. With M(h) = (h³/3 + λ h²)/ν, a head P and a flux per unit of width q,
//
//   P = g cos θ (h + b) − σ ∇²(h + b) − Π(h)      q = M(h) (g sin θ x̂ − ∇P)
//
// where b is the ground under it, σ the surface tension over the density, and
// Π what the ground holds a very thin film with: a film of the thickness of
// `precursor` is at ease anywhere, and one that is thicker ends at `angle`.
// The film may have holes that it runs into and islands that it goes round,
// anywhere on the grid.
//
// Finite volumes: what leaves a cell enters the next. A face is as mobile as
// the thickness that the cell upstream has there; a surface that is level is
// at rest to the last digits. In time, two implicit stages (SDIRK, L-stable),
// each solved by Newton's method, so that a deep pool or a sharp edge does not
// shorten the step. Only sums, products, quotients and square roots.
import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {digest} from './digest.js';
import {cutGrid,readShape,thinning} from './plane-shapes.js';
import {cosine,sine} from './portable-math.js';

export const FILM_FORMAT='this.film/1';
export const MAX_FILM_CELLS=65536, MAX_FILM_STEPS=20000;
const GAMMA=1-Math.SQRT1_2, NEWTON=12, SWEEPS=40;
const finite=(v,low,high)=>typeof v==='number'&&Number.isFinite(v)&&v>=low&&v<=high;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=message=>{throw new RangeError('film: '+message);};
const need=(condition,what)=>{if(!condition)fail('invalid '+what);};
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
const limited=(a,b)=>{
  if(!(a*b>0))return 0;
  const middle=(a+b)/2, most=2*(Math.abs(a)<Math.abs(b)?a:b);
  return Math.abs(middle)<Math.abs(most)?middle:most;
};

function readSpec(source){
  only(source,['format','nx','ny','length','width','slope','gravity','viscosity','thickness','tension','contact','slip','bed','inflow','outlet','holes','islands','tolerance'],'film');
  if(source.format!==FILM_FORMAT)fail('expected format '+FILM_FORMAT);
  const {nx,ny,length,width,slope,gravity=9.81,viscosity,tension=0,slip=0,inflow=0,tolerance=1e-3}=source;
  need([nx,ny].every(n=>Number.isInteger(n)&&n>=1&&n<=1024)&&nx>=4&&nx*ny<=MAX_FILM_CELLS,'grid');
  need(finite(length,1e-6,1e4)&&finite(width,1e-6,1e4),'size');
  need(finite(slope,-Math.PI/2,Math.PI/2),'slope');
  need(finite(gravity,0,100)&&finite(viscosity,1e-7,10)&&finite(tension,0,1)&&finite(slip,0,1),'units');
  need(finite(inflow,0,1e3)&&finite(tolerance,1e-9,.1),'inflow or tolerance');
  const n=nx*ny, dx=length/nx, dy=width/ny, size={length,width};
  const cells=(value,label,low,high)=>{
    if(typeof value==='number'){need(finite(value,low,high),label);return new Float64Array(n).fill(value);}
    need((Array.isArray(value)||value instanceof Float64Array)&&value.length===n&&Array.from(value).every(v=>finite(v,low,high)),label);
    return Float64Array.from(value);
  };
  let contact=null;
  if(source.contact!==undefined){
    only(source.contact,['angle','precursor'],'contact');
    const {angle=0,precursor}=source.contact;
    need(finite(angle,0,1)&&finite(precursor,1e-9,1e-2)&&tension>0,'contact: an angle up to 1 rad, a precursor, and a surface tension');
    contact={angle,precursor};
  }
  const bed=source.bed===undefined?null:cells(source.bed,'bed',-10,10), down=sine(slope), across=cosine(slope);
  let outlet=null;
  if(source.outlet!==undefined){
    only(source.outlet,['from','to'],'outlet');
    const {from,to}=source.outlet;
    need(finite(from,0,width)&&finite(to,0,width)&&to>from&&down>0,'outlet: a stretch of the downhill edge');
    outlet={from,to};
  }
  need(inflow===0||down>0,'inflow on an edge that is not uphill');
  const shapes=label=>{
    const list=source[label]??[];
    need(Array.isArray(list)&&list.length<=64,label);
    return list.map((shape,i)=>readShape(shape,label+'['+i+']',size,need));
  };
  const holes=shapes('holes'), islands=shapes('islands');
  return {nx,ny,n,dx,dy,length,width,slope,gravity,viscosity,tension,slip,inflow,tolerance,contact,bed,outlet,holes,islands,down:gravity*down,across:gravity*across,
    thickness:cells(source.thickness??0,'thickness',0,10)};
}

export function createFilm(source,options={}){
  only(options,['checkpoint','checkpointMigration'],'options');
  const spec=readSpec(source), {nx,ny,n,dx,dy,viscosity,tension,slip,inflow,tolerance,contact,bed,outlet,holes,islands,down,across}=spec, cell=dx*dy;
  const {open,sideX,sideY,rims:all}=cutGrid({nx,ny,dx,dy,shapes:[...holes,...islands],need}), rims=all.filter(({shape})=>shape<holes.length).map(rim=>({...rim,far:thinning(rim,{nx,dx,dy})}));
  const key=digest(JSON.stringify([nx,ny,spec.length,spec.width,spec.slope,spec.gravity,viscosity,tension,slip,inflow,tolerance,contact,bed&&Array.from(bed),outlet,holes,islands]));
  const room=Float64Array.from(open,share=>share*cell), closed=open.some(share=>share===0);
  // How much of the last side of each row is open to the run-off.
  const mouth=new Float64Array(ny), edge=new Float64Array(ny);
  if(outlet)for(let j=0;j<ny;j++)mouth[j]=Math.max(0,Math.min(outlet.to,(j+1)*dy)-Math.max(outlet.from,j*dy));
  const steep=contact?tension*contact.angle*contact.angle/contact.precursor:0, thin=contact?.precursor??0, floor=contact?thin/8:0;
  // What the ground holds the film with, and how that changes with its thickness.
  const hold=h=>{const r=thin/Math.max(h,floor);return steep*r*r*(r-1);};
  const heldBy=h=>{if(h<floor)return 0;const r=thin/h;return -steep*r*r*(3*r-2)/h;};
  const mobile=h=>h*h*(h/3+slip)/viscosity, moreMobile=h=>h*(h+2*slip)/viscosity, draining=h=>h*h*h*(h/12+slip/3)/viscosity;
  const wideX=dy/dx, wideY=dx/dy;

  // --- Rates: how fast each cell fills, and what the faces were like.
  const P=new Float64Array(n), driveX=new Float64Array((nx+1)*ny), driveY=new Float64Array(nx*(ny+1)), giveX=new Float64Array((nx+1)*ny), giveY=new Float64Array(nx*(ny+1));
  const fromX=new Int32Array((nx+1)*ny), fromY=new Int32Array(nx*(ny+1)), slopeX=new Float64Array(n), slopeY=new Float64Array(n), stiff=new Float64Array(n), sink=new Float64Array(n);
  // σ times the curvature of `s`, by what crosses the sides that are open: a wall or an island is met at a right angle.
  function curve(s,out){
    out.fill(0);
    for(let j=0;j<ny;j++)for(let i=1;i<nx;i++){const f=j*(nx+1)+i, a=j*nx+i-1, q=sideX[f]*wideX*(s[a+1]-s[a]);out[a]+=q;out[a+1]-=q;}
    for(let j=1;j<ny;j++)for(let i=0;i<nx;i++){const f=j*nx+i, a=f-nx, q=sideY[f]*wideY*(s[f]-s[a]);out[a]+=q;out[f]-=q;}
    for(let c=0;c<n;c++)out[c]=room[c]>0?tension*out[c]/room[c]:0;
  }
  const K=new Float64Array(n), surface=new Float64Array(n);
  function rates(h,out,passed){
    if(tension>0){for(let c=0;c<n;c++)surface[c]=h[c]+(bed?bed[c]:0);curve(surface,K);}
    for(let c=0;c<n;c++){P[c]=across*(h[c]+(bed?bed[c]:0))-(tension>0?K[c]:0)-(steep>0?hold(h[c]):0);stiff[c]=across-(steep>0?heldBy(h[c]):0);out[c]=0;}
    // Where a film is thicker or thinner along the row, half a cell away.
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
      const c=j*nx+i;
      // Against a wall, as it is beside it.
      const west=i>0?(open[c-1]>0?h[c]-h[c-1]:0):h[c+1]-h[c], east=i<nx-1?(open[c+1]>0?h[c+1]-h[c]:0):h[c]-h[c-1];
      slopeX[c]=limited(west,east)/2;
      if(ny===1)continue;
      const south=j>0?(open[c-nx]>0?h[c]-h[c-nx]:0):h[c+nx]-h[c], north=j<ny-1?(open[c+nx]>0?h[c+nx]-h[c]:0):h[c]-h[c-nx];
      slopeY[c]=limited(south,north)/2;
    }
    for(let j=0;j<ny;j++)for(let i=1;i<nx;i++){
      const f=j*(nx+1)+i, a=j*nx+i-1, b=a+1;
      if(sideX[f]===0){driveX[f]=0;giveX[f]=0;continue;}
      const d=down-(P[b]-P[a])/dx, c=d>=0?a:b, at=Math.max(0,d>=0?h[a]+slopeX[a]:h[b]-slopeX[b]), m=mobile(at), q=sideX[f]*dy*m*d;
      driveX[f]=sideX[f]*dy*m/dx;giveX[f]=sideX[f]*dy*moreMobile(at)*d;fromX[f]=c;out[a]-=q;out[b]+=q;
    }
    for(let j=1;j<ny;j++)for(let i=0;i<nx;i++){
      const f=j*nx+i, a=f-nx, b=f;
      if(sideY[f]===0){driveY[f]=0;giveY[f]=0;continue;}
      const d=-(P[b]-P[a])/dy, c=d>=0?a:b, at=Math.max(0,d>=0?h[a]+slopeY[a]:h[b]-slopeY[b]), m=mobile(at), q=sideY[f]*dx*m*d;
      driveY[f]=sideY[f]*dx*m/dy;giveY[f]=sideY[f]*dx*moreMobile(at)*d;fromY[f]=c;out[a]-=q;out[b]+=q;
    }
    let came=0;
    if(passed){passed.edge.fill(0);passed.holes.fill(0);}
    for(let j=0;j<ny;j++){
      const first=j*nx, last=first+nx-1;
      if(feed>0){out[first]+=feed/ny;came+=feed/ny;}
      if(mouth[j]>0){const at=Math.max(0,h[last]),q=mouth[j]*down*mobile(at);out[last]-=q;if(passed)passed.edge[j]=q;edge[j]=mouth[j]*down*moreMobile(at);}
    }
    // Over the rim of a hole it thins to nothing, and falls.
    sink.fill(0);
    for(const {cell:c,length,out:way,far,shape} of rims){
      const at=Math.max(0,h[c]), q=length*(across*draining(at)/far+Math.max(0,down*way[0])*mobile(at));
      out[c]-=q;if(passed)passed.holes[shape]+=q;sink[c]+=length*(across*mobile(at)/far+Math.max(0,down*way[0])*moreMobile(at));
    }
    for(let c=0;c<n;c++)out[c]=room[c]>0?out[c]/room[c]:0;
    if(passed)passed.inflow=came;
  }
  // How the rates change with the film, along `v`.
  const head=new Float64Array(n), bent=new Float64Array(n);
  function along(v,out){
    if(tension>0)curve(v,bent);
    for(let c=0;c<n;c++){head[c]=stiff[c]*v[c]-(tension>0?bent[c]:0);out[c]=0;}
    for(let j=0;j<ny;j++)for(let i=1;i<nx;i++){
      const f=j*(nx+1)+i;
      if(sideX[f]===0)continue;
      const a=j*nx+i-1, q=giveX[f]*v[fromX[f]]-driveX[f]*(head[a+1]-head[a]);
      out[a]-=q;out[a+1]+=q;
    }
    for(let j=1;j<ny;j++)for(let i=0;i<nx;i++){
      const f=j*nx+i;
      if(sideY[f]===0)continue;
      const a=f-nx, q=giveY[f]*v[fromY[f]]-driveY[f]*(head[f]-head[a]);
      out[a]-=q;out[f]+=q;
    }
    for(let j=0;j<ny;j++){const c=j*nx+nx-1;out[c]-=edge[j]*v[c];}
    for(let c=0;c<n;c++)out[c]=room[c]>0?(out[c]-sink[c]*v[c])/room[c]:0;
  }

  // --- One row or one column at a time: five unknowns side by side.
  const long=Math.max(nx,ny), [A0,A1,A2,A3,A4]=Array.from({length:5},()=>new Float64Array(long+2)), R=new Float64Array(long+4);
  // `share` is what each direction has of the cell itself, and of the mean between the slowest and the fastest to settle.
  function lines(t,share,r,out,count,rowsCount,stride,leap,side,drive,give,from,facesAt,faceStride,wide,onX){
    for(let l=0;l<rowsCount;l++){
      const at=l*leap;
      for(let i=0;i<count;i++){A0[i]=0;A1[i]=0;A2[i]=share;A3[i]=0;A4[i]=0;R[i]=r[at+i*stride];}
      for(let i=1;i<count;i++){
        const f=facesAt(l)+i*faceStride;
        if(side[f]===0)continue;
        const a=i-1, ca=at+a*stride, cb=ca+stride, D=t*drive[f], G=t*give[f], wa=1/room[ca], wb=1/room[cb];
        // What goes from the first to the second, by what each has: the head of a cell is that of its own film and of the bend it makes with those beside it.
        let own=D*stiff[ca], other=-D*stiff[cb], before=0, after=0;
        if(from[f]===ca)own+=G;else other+=G;
        if(tension>0){
          const ta=D*tension*wide*wa, tb=D*tension*wide*wb, middle=side[f], low=a>0?side[f-faceStride]:0, high=i<count-1?side[f+faceStride]:0;
          own+=ta*(low+middle)+tb*middle;other-=ta*middle+tb*(middle+high);before=-ta*low;after=tb*high;
        }
        A1[a]+=wa*before;A2[a]+=wa*own;A3[a]+=wa*other;A4[a]+=wa*after;
        A0[i]-=wb*before;A1[i]-=wb*own;A2[i]-=wb*other;A3[i]-=wb*after;
      }
      if(onX){
        for(let i=0;i<count;i++)if(sink[at+i]>0)A2[i]+=t*sink[at+i]/room[at+i];
        A2[count-1]+=t*edge[l]/(room[at+count-1]||1);
      }
      // Elimination, then back.
      for(let i=0;i<count;i++){
        const p=A2[i];
        if(i+1<count){const m=A1[i+1]/p;A2[i+1]-=m*A3[i];A3[i+1]-=m*A4[i];R[i+1]-=m*R[i];}
        if(i+2<count){const m=A0[i+2]/p;A1[i+2]-=m*A3[i];A2[i+2]-=m*A4[i];R[i+2]-=m*R[i];}
      }
      for(let i=count-1;i>=0;i--){
        let value=R[i];
        if(i+1<count)value-=A3[i]*R[i+1];
        if(i+2<count)value-=A4[i]*R[i+2];
        R[i]=value/A2[i];out[at+i*stride]=R[i];
      }
    }
  }
  const half=new Float64Array(n);
  let mean=.5;
  function sweep(t,r,out){
    if(ny===1)lines(t,1,r,out,nx,ny,1,nx,sideX,driveX,giveX,fromX,l=>l*(nx+1),1,wideX,true);
    else{
      lines(t,.5+mean,r,half,nx,ny,1,nx,sideX,driveX,giveX,fromX,l=>l*(nx+1),1,wideX,true);
      lines(t,.5+mean,half,out,ny,nx,nx,1,sideY,driveY,giveY,fromY,l=>l,nx,wideY,false);
      for(let c=0;c<n;c++)out[c]*=2*mean;
    }
    if(closed)for(let c=0;c<n;c++)if(room[c]===0)out[c]=0;
  }
  // Whether it can be fed from uphill.
  const fed=down>0&&room.every((area,c)=>c%nx>0||area>0);let feed=0;
  if(inflow>0||outlet)for(let j=0;j<ny;j++)need((inflow===0||fed)&&(mouth[j]===0||room[j*nx+nx-1]>0),'shape over an edge that is fed or open');
  const dot=(a,b)=>{let sum=0;for(let c=0;c<n;c++)sum+=a[c]*b[c];return sum;}, most=a=>{let top=0;for(let c=0;c<n;c++)top=Math.max(top,Math.abs(a[c]));return top;};
  // How fast what differs from one cell to the next settles, a second.
  function fastest(){
    let top=0;
    for(let j=0;j<ny;j++)for(let i=1;i<nx;i++){const f=j*(nx+1)+i, a=j*nx+i-1;if(driveX[f]>0)top=Math.max(top,driveX[f]*(2*Math.max(Math.abs(stiff[a]),Math.abs(stiff[a+1]))+8*tension*wideX/cell)/cell);}
    for(let j=1;j<ny;j++)for(let i=0;i<nx;i++){const f=j*nx+i, a=f-nx;if(driveY[f]>0)top=Math.max(top,driveY[f]*(2*Math.max(Math.abs(stiff[a]),Math.abs(stiff[f]))+8*tension*wideY/cell)/cell);}
    return top;
  }
  // (1 − t J) d = r, by van der Vorst's method, one direction after the other as a guess.
  const vectors=Array.from({length:7},()=>new Float64Array(n));
  function solve(t,r,d,enough){
    // The slowest settles by half of itself in each direction; the fastest, from one cell to the next and back.
    if(ny>1)mean=Math.sqrt(.5*(.5+t*fastest()));
    const [q,p,v,s,w,y,z]=vectors, times=(x,out)=>{along(x,out);for(let c=0;c<n;c++)out[c]=x[c]-t*out[c];};
    d.fill(0);q.set(r);p.fill(0);v.fill(0);
    let rho=1, alpha=1, omega=1;
    for(let k=0;k<SWEEPS;k++){
      const next=dot(q,r);
      if(next===0)return true;
      const beta=next/rho*(alpha/omega);rho=next;
      for(let c=0;c<n;c++)p[c]=r[c]+beta*(p[c]-omega*v[c]);
      sweep(t,p,y);times(y,v);
      const under=dot(q,v);if(under===0)return false;
      alpha=rho/under;
      for(let c=0;c<n;c++){s[c]=r[c]-alpha*v[c];d[c]+=alpha*y[c];}
      if(most(s)<=enough)return true;
      sweep(t,s,z);times(z,w);
      const long=dot(w,w);if(long===0)return true;
      omega=dot(w,s)/long;
      for(let c=0;c<n;c++){d[c]+=omega*z[c];r[c]=s[c]-omega*w[c];}
      if(most(r)<=enough)return true;
      if(omega===0||!Number.isFinite(omega))return false;
    }
    return false;
  }
  // y = from + t f(y). Leaves f(y) in `rate`.
  const missed=new Float64Array(n), change=new Float64Array(n);
  function stage(from,t,y,rate,passed,scale){
    let before=Infinity;
    for(let turn=0;turn<NEWTON;turn++){
      rates(y,rate,passed);
      for(let c=0;c<n;c++)missed[c]=from[c]+t*rate[c]-y[c];
      const wrong=most(missed);
      if(!Number.isFinite(wrong))return false;
      let moved=0;
      for(let c=0;c<n;c++)moved=Math.max(moved,Math.abs(y[c]-from[c]));
      // A hundredth of what a step may be wrong by, and little of what it changes: so what is at rest stays so. What is left
      // changes no volume, since the last word is that of the fluxes. Nothing is found better than its last digits.
      if(wrong<=Math.min(.01*tolerance*scale,.02*moved)||wrong<=4e-16*scale*(4+8*t*fastest()))return true;
      if(turn>4&&wrong>before*.9)return false;
      before=wrong;
      if(!solve(t,missed,change,.05*wrong)&&turn>1)return false;
      for(let c=0;c<n;c++)y[c]+=change[c];
    }
    return false;
  }

  // --- The state.
  let h=spec.thickness, tick=0, time=0, entered=0, left=0, fallen=0, exchanged=0, disposed=false, pace=0;
  for(let c=0;c<n;c++)if(room[c]===0)h[c]=0;else if(contact)h[c]=Math.max(h[c],thin);
  const volume=field=>{let sum=0;for(let c=0;c<n;c++)sum+=field[c]*room[c];return sum;};
  let initial=volume(h);
  const alive=()=>{if(disposed)throw new Error('film is disposed');};

  function advance(seconds,options={}){
    alive();
    if(!finite(seconds,1e-9,3600))fail('a step lasts 1e-9 to 3600 s');
    only(options,['exchange','inflow'],'step options');
    let H=h.slice(), received=0;
    const {exchange=[],inflow=spec.inflow}=options;
    if(!finite(inflow,0,1e3)||(inflow>0&&!fed))fail('invalid inflow');
    feed=inflow;
    if(!Array.isArray(exchange)||exchange.length>n)fail('invalid exchange');
    const seen=new Set();
    for(const row of exchange){
      only(row,['cell','volume'],'exchange');
      const {cell:c,volume:by}=row;
      if(!Number.isInteger(c)||c<0||c>=n||seen.has(c)||room[c]===0||!finite(by,-1e3,1e3))fail('invalid exchange');
      seen.add(c);
      const has=H[c]+by/room[c];
      if(!(has>=-4*Number.EPSILON*H[c]-1e-290)||has>10)fail('exchange: cell '+c+' cannot give or hold that volume');
      H[c]=has>0?has:0;received+=by;
    }
    let elapsed=0, steps=0, next=pace, came=0;
    const ran=new Float64Array(ny), fell=new Float64Array(holes.length), record=()=>({inflow:0,edge:new Float64Array(ny),holes:new Float64Array(holes.length)});
    const k1=new Float64Array(n), k2=new Float64Array(n), base=new Float64Array(n), first=record(), second=record();
    let settled=false;
    while(elapsed<seconds){
      if(++steps>MAX_FILM_STEPS)fail('a step needs more than '+MAX_FILM_STEPS+' smaller ones');
      let top=0;
      for(let c=0;c<n;c++)top=Math.max(top,H[c]);
      const scale=Math.max(top,1e-9), remaining=seconds-elapsed;
      // No wave goes further than a cell in a step, at the pace that things have now.
      rates(H,k1);
      let wave=0;
      for(let f=0;f<giveX.length;f++)if(sideX[f]>0)wave=Math.max(wave,Math.abs(giveX[f])/(sideX[f]*cell));
      for(let f=0;f<giveY.length;f++)if(sideY[f]>0)wave=Math.max(wave,Math.abs(giveY[f])/(sideY[f]*cell));
      const bound=wave>0?.9/wave:Infinity;
      let dt=Math.min(remaining,bound,next>0?next:bound);
      if(!Number.isFinite(dt))dt=remaining;
      const Y1=H.slice(), Y2=new Float64Array(n);
      // What went on in the step before most likely goes on.
      if(steps>1&&settled)for(let c=0;c<n;c++)Y1[c]=Math.max(0,H[c]+GAMMA*dt*k2[c]);
      let good=stage(H,GAMMA*dt,Y1,k1,first,scale), gap=0;
      if(good){
        for(let c=0;c<n;c++){base[c]=H[c]+(1-GAMMA)*dt*k1[c];Y2[c]=base[c]+GAMMA*dt*k1[c];}
        good=stage(base,GAMMA*dt,Y2,k2,second,scale);
      }
      if(good){
        for(let c=0;c<n;c++){Y2[c]=base[c]+GAMMA*dt*k2[c];gap=Math.max(gap,GAMMA*dt*Math.abs(k2[c]-k1[c]));}
        // What is a rounding below nothing is nothing; more than that, and the step was too long.
        for(let c=0;c<n&&good;c++)if(Y2[c]<0){if(Y2[c]>-1e-12*scale)Y2[c]=0;else good=false;}
        if(gap>4*tolerance*scale&&dt>1e-9*seconds)good=false;
      }
      settled=good;
      if(!good){next=dt/3;if(!(next>1e-12*seconds))fail('no step is short enough');continue;}
      const share=dt===remaining?seconds:elapsed+dt;
      if(!(share>elapsed))fail('the clock stands still');
      const a=(1-GAMMA)*dt, b=GAMMA*dt;
      came+=a*first.inflow+b*second.inflow;
      for(let j=0;j<ny;j++)ran[j]+=a*first.edge[j]+b*second.edge[j];
      for(let k=0;k<fell.length;k++)fell[k]+=a*first.holes[k]+b*second.holes[k];
      H=Y2;elapsed=share;
      const factor=gap>0?.8*Math.sqrt(tolerance*scale/gap):3, wanted=dt*Math.min(3,Math.max(.3,factor));
      // A step cut short by the end of the window says nothing against longer ones.
      next=dt===remaining&&next>dt?Math.max(wanted,next):wanted;
    }
    let outflow=0, fall=0;
    for(const v of ran)outflow+=v;
    for(const v of fell)fall+=v;
    h=H;tick++;time+=seconds;entered+=came;left+=outflow;fallen+=fall;exchanged+=received;pace=next;
    return {tick,time,steps,inflow:came,outflow,fall,exchange:received,edge:ran,holes:fell,...ledger()};
  }
  const books=()=>({entered,left,exchanged,fallen});
  function ledger(){
    const held=volume(h);
    return {volume:held,...books(),residual:held-(initial+entered-left-fallen+exchanged)};
  }
  function restore(saved,mode){
    only(saved,['format','producer','stateCodec','film','tick','time','pace','entered','left','fallen','exchanged','initial','thickness'],'checkpoint');
    admitNumericCheckpoint(saved,FILM_FORMAT,mode);
    if(saved.film!==key)fail('this checkpoint belongs to another film');
    if(!Number.isInteger(saved.tick)||saved.tick<0||!['time','pace','entered','left','fallen','initial'].every(name=>finite(saved[name],0,1e12))||!finite(saved.exchanged,-1e12,1e12)||
       !Array.isArray(saved.thickness)||saved.thickness.length!==n||!saved.thickness.every((v,c)=>finite(v,0,10)&&(room[c]>0||v===0)))fail('invalid checkpoint');
    h=Float64Array.from(saved.thickness);({tick,time,pace,entered,left,fallen,exchanged,initial}=saved);
  }
  const api={
    signature:key,nx,ny,dx,dy,
    get tick(){return tick;},get time(){return time;},
    advance,ledger(){alive();return ledger();},
    /** Metres, cell by cell: of what is left of each. */
    thickness(){alive();return h.slice();},
    /** m² of each cell that a film can lie on. */
    room:()=>room.slice(),
    /**
     * Which cells the film has reached. A front is spread over a few cells: it has reached one once that holds half of
     * what the cells behind it hold.
     */
    wet(){
      alive();
      const out=new Uint8Array(n);
      for(let c=0;c<n;c++){
        if(!(h[c]>thin*1.5))continue;
        const x=c%nx, y=(c-x)/nx;
        let behind=0;
        for(let j=Math.max(0,y-2);j<=Math.min(ny-1,y+2);j++)for(let i=Math.max(0,x-2);i<=Math.min(nx-1,x+2);i++)behind=Math.max(behind,h[j*nx+i]);
        if(h[c]>=.5*behind){out[c]=1;continue;}
        // Thinner than that, and yet no front if nothing is dry near it: the film leaves a pool, or is drunk.
        let front=0;
        for(let j=Math.max(0,y-3);j<=Math.min(ny-1,y+3);j++)for(let i=Math.max(0,x-3);i<=Math.min(nx-1,x+3);i++){const k=j*nx+i;if(room[k]>0&&!(h[k]>.01*behind))front=1;}
        out[c]=1-front;
      }
      return out;
    },
    /** Where the film is, as a surface in the frame of the plane: as `surface()` of a thin film. */
    surface(){
      alive();
      const positions=new Float64Array(3*n), indices=[];
      for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){const c=j*nx+i;positions[3*c]=(i+.5)*dx;positions[3*c+1]=h[c]+(bed?bed[c]:0);positions[3*c+2]=(j+.5)*dy;}
      for(let j=0;j+1<ny;j++)for(let i=0;i+1<nx;i++){const a=j*nx+i;if([a,a+1,a+nx,a+nx+1].every(c=>room[c]>0))indices.push(a,a+nx,a+1,a+1,a+nx,a+nx+1);}
      return {tick,positions,indices};
    },
    checkpoint(){alive();return {format:FILM_FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(FILM_FORMAT),film:key,tick,time,pace,...books(),initial,thickness:Array.from(h)};},
    restore(saved,restoreOptions={}){alive();only(restoreOptions,['checkpointMigration'],'restore options');restore(saved,restoreOptions.checkpointMigration);},
    dispose(){disposed=true;},
  };
  if(options.checkpoint!==undefined)restore(options.checkpoint,options.checkpointMigration);
  return api;
}
