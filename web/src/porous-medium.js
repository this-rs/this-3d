// A porous body that liquid goes through in every direction: it drinks, lets
// it sink and spread, holds it back, gives it back and dries. Richards's
// equation, with the air at rest at the pressure of the room:
//
//   φ ∂S/∂t = ∇·( (K k(S)/μ) (∇p − ρ g) ) ,   p = −x(S) where it is not full
//
// S is the share of the pores that is full, x and k what the material does with
// it (`porous-closures.js`). A material may hold what it has more tightly than
// it drew it in: between `closure`, along which it fills, and `drying`, along
// which it empties, its saturation does not change while the pressure does.
//
// The body is a slab on a plane, of any outline, cut out of a grid whose cells
// it may cover in part, in layers from the ground up. What leaves a cell enters
// the next. What drives it from one to the other is the difference of the
// integral of k, so a sharp front neither lags nor needs a fine grid behind it;
// a liquid at rest under its weight is at rest to the last digits. In time, two
// implicit stages, each by Newton's method on the unknown s of the table.
import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {digest} from './digest.js';
import {coverGrid,readShape} from './plane-shapes.js';
import {readClosure,tabulate,whereHolds} from './porous-closures.js';

export const MEDIUM_FORMAT='this.porous-medium/1';
export const MAX_MEDIUM_CELLS=65536, MAX_MEDIUM_STEPS=20000;
const GAMMA=1-Math.SQRT1_2, NEWTON=24, SWEEPS=400, DRY=-1e30;
const SEALED=0, WET=1, OPEN=2, GIVEN=3;
const finite=(v,low,high)=>typeof v==='number'&&Number.isFinite(v)&&v>=low&&v<=high;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=message=>{throw new RangeError('porous medium: '+message);};
const need=(condition,what)=>{if(!condition)fail('invalid '+what);};
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};

function readSpec(source){
  only(source,['format','nx','ny','dx','dy','footprint','thickness','layers','porosity','permeability','closure','drying','viscosity','density','compressibility','gravity','saturation','drained','tolerance'],'medium');
  if(source.format!==MEDIUM_FORMAT)fail('expected format '+MEDIUM_FORMAT);
  const {nx,ny,dx,dy,thickness,layers,porosity,viscosity,density=1000,compressibility=4.6e-10,gravity=[0,0,0],drained=false,tolerance=.01}=source;
  need([nx,ny,layers].every(n=>Number.isInteger(n)&&n>=1&&n<=1024)&&layers<=256,'grid');
  need(finite(dx,1e-6,1e4)&&finite(dy,1e-6,1e4)&&finite(thickness,1e-6,1e3),'size');
  need(finite(porosity,1e-4,1)&&finite(viscosity,1e-6,1e3)&&finite(density,0,3e4)&&finite(compressibility,1e-14,1e-6),'porosity or liquid');
  const permeability=typeof source.permeability==='number'?[source.permeability,source.permeability,source.permeability]:source.permeability;
  need(Array.isArray(permeability)&&permeability.length===3&&permeability.every(v=>finite(v,0,1e-6)),'permeability: m², one value or one along each of x, y and z');
  need(Array.isArray(gravity)&&gravity.length===3&&gravity.every(v=>finite(v,-1e3,1e3)),'gravity');
  need(typeof drained==='boolean'&&finite(tolerance,1e-6,.5),'drained or tolerance');
  const size={length:nx*dx,width:ny*dy}, shape=source.footprint===undefined?null:readShape(source.footprint,'footprint',size,need);
  const {x,y,radius,points}=source.footprint??{}, footprint=shape===null?null:points?{points}:{x,y,radius};
  return {nx,ny,dx,dy,thickness,layers,porosity,viscosity,density,compressibility,gravity:[...gravity],drained,tolerance,permeability:[...permeability],shape,footprint,
    closure:readClosure(source.closure,need),drying:source.drying===undefined?null:readClosure(source.drying,need),saturation:source.saturation??0};
}

export function createPorousMedium(source,options={}){
  only(options,['checkpoint','checkpointMigration'],'options');
  const spec=readSpec(source), {nx,ny,dx,dy,thickness,layers:nz,porosity,viscosity,density,compressibility,gravity,tolerance,permeability,closure,drying}=spec, dz=thickness/nz;
  const outline=spec.shape??[[0,0],[nx*dx,0],[nx*dx,ny*dy],[0,ny*dy]], {cover,middle,sideX,sideY,rims}=coverGrid({nx,ny,dx,dy,points:outline});
  const table=tabulate(closure,drying), {full,unit,end,step,knots,low:lowKnot,S:tableS,T:tableT,slopeS,slopeT,k:tableK,X:tableX,slopeX,G:tableG}=table, entry=closure.entry;
  const key=digest(JSON.stringify([nx,ny,dx,dy,spec.footprint,thickness,nz,porosity,viscosity,density,compressibility,gravity,tolerance,permeability,closure.authored,drying?.authored??null]));

  // --- What there is: columns, the faces between them, and those that look out.
  const column=new Int32Array(nx*ny).fill(-1), at=[];
  cover.forEach((share,c)=>{if(share>0){column[c]=at.length;at.push(c);}});
  const columns=at.length, n=columns*nz;
  need(columns>0&&n<=MAX_MEDIUM_CELLS,'body: 1 to '+MAX_MEDIUM_CELLS+' cells');
  const ground=Float64Array.from(at,c=>cover[c]*dx*dy), pore=new Float64Array(n), beside=[0,1,2,3].map(()=>new Int32Array(columns).fill(-1)), through=[0,1,2,3].map(()=>new Float64Array(columns)), falls=[0,1,2,3].map(()=>new Float64Array(columns));
  for(let m=0;m<columns;m++){
    for(let k=0;k<nz;k++)pore[m*nz+k]=porosity*ground[m]*dz;
    const c=at[m], i=c%nx, j=(c-i)/nx;
    // West, east, south, north: from the middle of what is covered of one to that of the other.
    for(const [side,near,share,wide,way] of [[0,i>0?c-1:-1,sideX[j*(nx+1)+i],dy,0],[1,i<nx-1?c+1:-1,sideX[j*(nx+1)+i+1],dy,0],[2,j>0?c-nx:-1,sideY[j*nx+i],dx,1],[3,j<ny-1?c+nx:-1,sideY[(j+1)*nx+i],dx,1]]){
      if(near<0||column[near]<0||share===0)continue;
      const far=Math.max(Math.abs(middle[2*near+way]-middle[2*c+way]),.02*(way===0?dx:dy));
      beside[side][m]=column[near];through[side][m]=permeability[way]/viscosity*share*wide*dz/far;falls[side][m]=density*gravity[way]*far;
    }
  }
  const upward=Float64Array.from(ground,area=>permeability[2]/viscosity*area/dz), fallZ=density*gravity[2]*dz;
  const outer=[];
  for(let m=0;m<columns;m++)outer.push({side:'top',column:at[m],cell:m*nz+nz-1,layer:nz-1,area:ground[m],through:2*upward[m],fall:-fallZ/2});
  for(let m=0;m<columns;m++)outer.push({side:'bottom',column:at[m],cell:m*nz,layer:0,area:ground[m],through:2*upward[m],fall:fallZ/2});
  for(const {cell,over,length,out,at:middle,far} of rims)for(let k=0;k<nz;k++)outer.push({side:'rim',column:cell,over,cell:column[cell]*nz+k,layer:k,area:length*dz,out,at:middle,
    through:(permeability[0]*out[0]*out[0]+permeability[1]*out[1]*out[1])/viscosity*length*dz/far,fall:-density*far*(gravity[0]*out[0]+gravity[1]*out[1])});
  const faces=outer.length, first={top:0,bottom:columns,rim:2*columns}, count={top:columns,bottom:columns,rim:faces-2*columns};
  const faceCell=Int32Array.from(outer,face=>face.cell), faceThrough=Float64Array.from(outer,face=>face.through), faceFall=Float64Array.from(outer,face=>face.fall);
  // What is carried other than by differences of the integral of k: weight, and what is held on to.
  const weighs=drying!==null||(density>0&&gravity.some(v=>v!==0));
  if(drying)for(let i=1;i<=knots;i++)need(tableG[i]>=-1e-9*(1+tableX[i]),'drying: it lets go more easily than it draws in');
  // How much more tightly it holds at s, and how that changes with s.
  let tighter=0, tightens=0;
  function grip(s){
    if(s<=0){tighter=-DRY;tightens=0;return;}
    if(s>=end){tighter=Math.max(0,tableG[knots]);tightens=0;return;}
    const place=s/step, i=Math.min(knots-1,Math.floor(place));
    if(i>=lowKnot){tightens=(tableG[i+1]-tableG[i])/step;tighter=Math.max(0,tableG[i]+(place-i)*(tableG[i+1]-tableG[i]));return;}
    const of=s=>{const share=shareAt(s);return share>0?Math.min(-DRY,Math.max(0,drying.suction(share)-closure.suction(share))):-DRY;};
    tighter=of(s);tightens=(of(s*(1+1e-6))-of(s*(1-1e-6)))/(2e-6*s);
  }
  function shareAt(s){
    const place=s/step, i=Math.min(knots-1,Math.floor(place)), t=place-i, a=tableS[i], b=tableS[i+1], p=slopeS[i]*step, q=slopeS[i+1]*step;
    return Math.max(0,a+t*(p+t*(3*(b-a)-2*p-q+t*(2*(a-b)+p+q))));
  }

  // --- What each cell is like, faces after cells: Φ and k and their slopes, the pressure at which it fills to what it
  // holds, and how far below that it is.
  const room=n+faces, long=room+faces, F=new Float64Array(long), P=new Float64Array(long), C=new Float64Array(long), L=new Float64Array(long);
  const dF=new Float64Array(long), dC=new Float64Array(long), dL=new Float64Array(long), A=new Float64Array(long), dA=new Float64Array(long), S=new Float64Array(long);
  function look(c,s,moves,way=0){
    // Just full, it is at a corner: which side counts depends on the way it has to go.
    if(s>end||(s===end&&way>=0)){
      const over=(s-end)*unit;
      S[c]=1;A[c]=1+compressibility*over;dA[c]=moves?compressibility*unit:0;F[c]=full+over;dF[c]=moves?unit:0;C[c]=1;dC[c]=0;P[c]=over-entry;
      return;
    }
    const place=s/step, i=Math.min(knots-1,Math.floor(place)), t=place-i;
    let a=tableS[i], b=tableS[i+1], p=slopeS[i]*step, q=slopeS[i+1]*step, u=3*(b-a)-2*p-q, v=2*(a-b)+p+q;
    const share=Math.max(0,a+t*(p+t*(u+t*v)));
    S[c]=A[c]=share;dA[c]=moves?(p+t*(2*u+3*t*v))/step:0;
    a=tableT[i];b=tableT[i+1];p=slopeT[i]*step;q=slopeT[i+1]*step;u=3*(b-a)-2*p-q;v=2*(a-b)+p+q;
    F[c]=Math.max(0,a+t*(p+t*(u+t*v)));dF[c]=moves?(p+t*(2*u+3*t*v))/step:0;
    C[c]=tableK[i]+t*(tableK[i+1]-tableK[i]);dC[c]=moves?(tableK[i+1]-tableK[i])/step:0;
    if(!weighs)return;
    if(i>=lowKnot){a=tableX[i];b=tableX[i+1];p=slopeX[i]*step;q=slopeX[i+1]*step;P[c]=-(a+t*(p+t*(3*(b-a)-2*p-q+t*(2*(a-b)+p+q))));}
    else P[c]=share>0?Math.max(DRY,-closure.suction(share)):DRY;
  }
  // What goes from i to j for a passage of 1, `fall` being the pressure gained on the way; and how it changes with each.
  let gone=0, byI=0, byJ=0;
  function pass(i,j,fall){
    const drive=F[i]-F[j];
    if(!weighs){gone=drive;byI=dF[i];byJ=-dF[j];return;}
    const apart=P[i]-P[j];
    let m, mi, mj;
    // The mean of k between the two, over the pressure: what is at rest under its weight stays so.
    if(Math.abs(apart)>1e-7*(Math.abs(P[i])+Math.abs(P[j]))){
      m=drive/apart;
      mi=C[i]>0?dF[i]*(1-m/C[i])/apart:0;mj=C[j]>0?-dF[j]*(1-m/C[j])/apart:0;
    }else{m=(C[i]+C[j])/2;mi=dC[i]/2;mj=dC[j]/2;}
    const held=L[i]-L[j], up=fall>0?i:j;
    gone=m*held;byI=mi*held+m*dL[i];byJ=mj*held-m*dL[j];
    if(Math.abs(fall*(m-C[up]))>Math.abs(drive)){
      // Where a cell is higher than the material can hold a column of liquid, what is above sinks by its own k alone.
      gone+=C[up]*fall;
      if(up===i)byI+=dC[i]*fall;else byJ+=dC[j]*fall;
    }else{gone+=drive+m*fall;byI+=dF[i]+mi*fall;byJ+=mj*fall-dF[j];}
  }

  // --- The matrix of one stage, a row for each cell: itself, below and above it, and beside it.
  const own=new Float64Array(n), below=new Float64Array(n), above=new Float64Array(n), sides=[0,1,2,3].map(()=>new Float64Array(n)), pivot=new Float64Array(n), rate=new Float64Array(n);
  const kind=new Uint8Array(faces), value=new Float64Array(faces), wetted=new Float64Array(faces), open=new Uint8Array(faces), air=new Float64Array(faces), passed=new Float64Array(faces), dried=new Float64Array(faces);
  // How fast each cell fills, in its pores a second, and with `h` the matrix of 1 − h ∂/∂s.
  function flows(h){
    rate.fill(0);for(let c=0;c<n;c++)own[c]=dA[c];below.fill(0);above.fill(0);for(const side of sides)side.fill(0);
    for(let m=0;m<columns;m++){
      const base=m*nz, t=upward[m], w=1/pore[base], g=h*w;
      for(let k=0;k+1<nz;k++){
        const a=base+k, b=a+1;
        pass(a,b,fallZ);
        const q=t*gone, qa=t*byI, qb=t*byJ;
        rate[a]-=q*w;rate[b]+=q*w;own[a]+=g*qa;above[a]+=g*qb;own[b]-=g*qb;below[b]-=g*qa;
      }
      for(let side=1;side<4;side+=2){
        const near=beside[side][m];
        if(near<0)continue;
        const t=through[side][m], fall=falls[side][m], v=1/pore[near*nz], out=sides[side], back=sides[side-1];
        for(let k=0;k<nz;k++){
          const a=base+k, b=near*nz+k;
          pass(a,b,fall);
          const q=t*gone, qa=t*byI, qb=t*byJ;
          rate[a]-=q*w;rate[b]+=q*v;own[a]+=g*qa;out[a]+=g*qb;own[b]-=h*v*qb;back[b]-=h*v*qa;
        }
      }
    }
    for(let f=0;f<faces;f++){
      const c=faceCell[f], wet=kind[f]===WET?wetted[f]:0;
      let q=0, qc=0, lost=0;
      if(kind[f]===GIVEN)q=value[f];
      if(wet>0){pass(n+f,c,faceFall[f]);q=faceThrough[f]*wet*gone;qc=faceThrough[f]*wet*byJ;}
      if(open[f]&&wet<1){
        // What is open lets out what stands above the pressure of the room, and nothing in.
        pass(room+f,c,faceFall[f]);
        const t=faceThrough[f]*(1-wet);
        if(gone<0){q+=t*gone;qc+=t*byJ;}
      }
      if(air[f]>0&&wet<1){
        // The air takes what it can, or what the material still brings to a face that is dry.
        const t=faceThrough[f]*(1-wet), most=air[f]*(1-wet);
        lost=t*F[c];
        if(lost>most)lost=most;else qc-=t*dF[c];
      }
      passed[f]=q;dried[f]=lost;
      rate[c]+=(q-lost)/pore[c];own[c]-=h/pore[c]*qc;
    }
  }
  function times(x,out){
    for(let m=0;m<columns;m++){
      const base=m*nz;
      for(let k=0;k<nz;k++){
        const c=base+k;
        let sum=own[c]*x[c];
        if(k>0)sum+=below[c]*x[c-1];
        if(k+1<nz)sum+=above[c]*x[c+1];
        out[c]=sum;
      }
      for(let side=0;side<4;side++){
        const near=beside[side][m];
        if(near<0)continue;
        const row=sides[side], from=near*nz;
        for(let k=0;k<nz;k++)out[base+k]+=row[base+k]*x[from+k];
      }
    }
  }
  // An incomplete elimination: exact for a column on its own.
  function eliminate(){
    for(let m=0;m<columns;m++){
      const base=m*nz, west=beside[0][m], south=beside[2][m];
      for(let k=0;k<nz;k++){
        const c=base+k;
        let p=own[c];
        if(k>0)p-=below[c]*above[c-1]*pivot[c-1];
        if(west>=0){const a=west*nz+k;p-=sides[0][c]*sides[1][a]*pivot[a];}
        if(south>=0){const a=south*nz+k;p-=sides[2][c]*sides[3][a]*pivot[a];}
        pivot[c]=1/(p>1e-12*own[c]?p:own[c]>0?1e-12*own[c]:1);
      }
    }
  }
  function sweep(r,x){
    for(let m=0;m<columns;m++){
      const base=m*nz, west=beside[0][m], south=beside[2][m];
      for(let k=0;k<nz;k++){
        const c=base+k;
        let v=r[c];
        if(k>0)v-=below[c]*x[c-1];
        if(west>=0)v-=sides[0][c]*x[west*nz+k];
        if(south>=0)v-=sides[2][c]*x[south*nz+k];
        x[c]=v*pivot[c];
      }
    }
    for(let m=columns-1;m>=0;m--){
      const base=m*nz, east=beside[1][m], north=beside[3][m];
      for(let k=nz-1;k>=0;k--){
        const c=base+k;
        let v=0;
        if(k+1<nz)v+=above[c]*x[c+1];
        if(east>=0)v+=sides[1][c]*x[east*nz+k];
        if(north>=0)v+=sides[3][c]*x[north*nz+k];
        x[c]-=v*pivot[c];
      }
    }
  }
  const dot=(a,b)=>{let sum=0;for(let c=0;c<n;c++)sum+=a[c]*b[c];return sum;}, most=a=>{let top=0;for(let c=0;c<n;c++)top=Math.max(top,Math.abs(a[c]));return top;};
  const vectors=Array.from({length:7},()=>new Float64Array(n));
  // By van der Vorst's method. `r` is used up.
  function solve(r,d,enough){
    const [q,p,v,s,w,y,z]=vectors;
    eliminate();
    d.fill(0);q.set(r);p.fill(0);v.fill(0);
    let rho=1, alpha=1, omega=1;
    for(let k=0;k<SWEEPS;k++){
      const next=dot(q,r);
      if(next===0)return most(r)<=enough;
      const beta=next/rho*(alpha/omega);rho=next;
      for(let c=0;c<n;c++)p[c]=r[c]+beta*(p[c]-omega*v[c]);
      sweep(p,y);times(y,v);
      const under=dot(q,v);if(under===0)return false;
      alpha=rho/under;
      for(let c=0;c<n;c++){s[c]=r[c]-alpha*v[c];d[c]+=alpha*y[c];}
      if(most(s)<=enough)return true;
      sweep(s,z);times(z,w);
      const long=dot(w,w);if(long===0)return true;
      omega=dot(w,s)/long;
      for(let c=0;c<n;c++){d[c]+=omega*z[c];r[c]=s[c]-omega*w[c];}
      if(most(r)<=enough)return true;
      if(omega===0||!Number.isFinite(omega))return false;
    }
    return false;
  }

  // --- Where each cell is on its curve: s, and how far below the pressure at which it fills it is. Since the step began
  // at `from`, it empties below that, once the pressure has gone down by `slack`; it fills above; between, it holds.
  function settle({s,low,from,slack},missed){
    for(let c=0;c<n;c++){
      const way=missed===null?0:missed[c];
      if(!drying||slack[c]===0||s[c]>from[c]){look(c,s[c],true,way);L[c]=0;dL[c]=0;continue;}
      if(s[c]<from[c]){look(c,s[c],true,way);grip(s[c]);L[c]=-tighter;dL[c]=-tightens;continue;}
      const empties=low[c]===-slack[c]&&way<0, fills=low[c]===0&&way>0;
      look(c,s[c],empties||fills,way);
      L[c]=low[c];dL[c]=fills?0:unit;
      if(empties){grip(s[c]);dL[c]=-tightens;}
    }
  }
  // Whether some cell is at a corner of its curve, and has to go the way that was not looked at.
  function turns({s,low,from,slack},missed){
    for(let c=0;c<n;c++){
      if(missed[c]===0)continue;
      if(s[c]===end&&missed[c]<0)return true;
      if(drying&&slack[c]>0&&s[c]===from[c]&&((low[c]===-slack[c]&&missed[c]<0)||(low[c]===0&&missed[c]>0)))return true;
    }
    return false;
  }
  // Along the curve by `d`, no further than its next corner.
  function go({s,low,from,slack},c,d){
    const was=s[c], held=drying&&slack[c]>0&&was===from[c];
    if(held&&!(low[c]===-slack[c]&&d<0)&&!(low[c]===0&&d>0)){low[c]=Math.max(-slack[c],Math.min(0,low[c]+d*unit));return;}
    let to=Math.max(0,was+d);
    if((was<end&&to>end)||(was>end&&to<end))to=end;
    if(drying&&slack[c]>0){
      if(was<from[c]&&to>=from[c]){to=from[c];low[c]=-slack[c];}
      if(was>from[c]&&to<=from[c]){to=from[c];low[c]=0;}
    }
    s[c]=to;
  }
  const missed=new Float64Array(n), change=new Float64Array(n);
  // What the fastest passage carries in a second, and how many times that the pressures there are now make of it.
  let fastest=0, loud=1;
  // A(s) = base + h rate(s). Leaves the rate.
  function stage(state,base,h,was){
    let before=Infinity;
    settle(state,null);
    for(let turn=0;turn<NEWTON;turn++){
      flows(h);
      let wrong=0, moved=0;
      loud=1;for(let i=0;i<long;i++)if(F[i]>loud*unit)loud=F[i]/unit;
      for(let c=0;c<n;c++){missed[c]=base[c]+h*rate[c]-A[c];wrong=Math.max(wrong,Math.abs(missed[c]));moved=Math.max(moved,Math.abs(A[c]-was[c]));}
      if(!Number.isFinite(wrong))return false;
      if(wrong<=Math.min(1e-6,1e-3*moved)||wrong<=4e-16*(4+h*fastest*loud))return true;
      if(turn>8&&wrong>before*.95)return false;
      before=wrong;
      if(turns(state,missed)){settle(state,missed);flows(h);}
      if(!solve(missed,change,.01*wrong)&&turn>1)return false;
      for(let c=0;c<n;c++)go(state,c,change[c]);
      settle(state,null);
    }
    return false;
  }

  // --- The state.
  let amount=new Float64Array(n), where=new Float64Array(n), under=new Float64Array(n), pace=0, tick=0, time=0, initial=0, disposed=false;
  const received={top:0,bottom:0,rim:0,dried:0};
  {
    const {saturation}=spec, each=typeof saturation==='number'?()=>saturation:c=>saturation[c];
    need(typeof saturation==='number'||((Array.isArray(saturation)||saturation instanceof Float64Array)&&saturation.length===n),'saturation');
    for(let c=0;c<n;c++){
      const share=each(c);
      need(finite(share,0,1),'saturation');
      amount[c]=share;where[c]=whereHolds(table,share);if(drying&&spec.drained&&share>0){grip(where[c]);under[c]=-tighter;}
    }
  }
  const held=values=>{let sum=0;for(let c=0;c<n;c++)sum+=pore[c]*values[c];return sum;};
  initial=held(amount);
  const capacity=held(new Float64Array(n).fill(1));
  for(let f=0;f<faces;f++)fastest=Math.max(fastest,faceThrough[f]*unit/pore[faceCell[f]]);
  for(let m=0;m<columns;m++){fastest=Math.max(fastest,4*upward[m]*unit/pore[m*nz]);for(let side=0;side<4;side++)fastest=Math.max(fastest,4*through[side][m]*unit/pore[m*nz]);}
  const alive=()=>{if(disposed)throw new Error('porous medium is disposed');};

  // What each side is under, read. For each of its faces: `pressure`, in Pa, of the liquid against a `share` of it (NaN:
  // none); `given`, in m³, instead (NaN: not told). What is not wet is `open`, and lets out what stands above the pressure
  // of the room, or it is sealed; and the air takes `drying`, in m/s, from it.
  function condition(sidesOf,seconds){
    only(sidesOf,['top','bottom','rim'],'faces');
    kind.fill(SEALED);value.fill(0);wetted.fill(0);open.fill(0);air.fill(0);
    for(const [name,what] of Object.entries(sidesOf)){
      only(what,['pressure','share','open','drying','given'],name);
      const list=(field,low,high)=>{
        const v=what[field];
        if(v===undefined)return ()=>NaN;
        const lists=Array.isArray(v)||v instanceof Float64Array;
        need(typeof v==='number'||(lists&&v.length===count[name]),name+'.'+field+': one for each face');
        return i=>{const x=lists?v[i]:v;if(Number.isNaN(x))return x;need(finite(x,low,high),name+'.'+field);return x;};
      };
      const pressure=list('pressure',-1e9,1e9), share=list('share',0,1), dry=list('drying',0,1), given=list('given',-1e6,1e6);
      need(what.open===undefined||typeof what.open==='boolean','open');
      for(let i=0;i<count[name];i++){
        const f=first[name]+i, c=faceCell[f], p=pressure(i), v=given(i), e=dry(i);
        need(Number.isNaN(p)||Number.isNaN(v),name+': what is given, or what it is under');
        if(!Number.isNaN(v)){kind[f]=GIVEN;value[f]=v/seconds;}
        else if(!Number.isNaN(p)){const part=share(i);kind[f]=WET;wetted[f]=Number.isNaN(part)?1:part;facing(n+f,c,p);}
        if(what.open&&kind[f]!==GIVEN){open[f]=1;facing(room+f,c,0);}
        if(e>0)air[f]=e*outer[f].area;
      }
    }
  }
  // The liquid against a face at pressure p, as a cell: on the same curve as the one behind it.
  function facing(i,c,p){
    if(p>=-entry){F[i]=full+p+entry;C[i]=1;P[i]=p;L[i]=0;return;}
    let share=closure.holds(-p), low=0;
    if(drying){
      const has=Math.min(1,amount[c]);
      if(share<has){const lets=drying.holds(-p);if(lets<has)share=lets;else share=has;low=p+closure.suction(share);}
    }
    look(i,whereHolds(table,share),false);
    P[i]=share>0?Math.max(DRY,-closure.suction(share)):DRY;L[i]=low;
  }

  /** What would come in through each face over `seconds` under what it is under; `commit()` lets it. */
  function propose(seconds,under_={}){
    alive();
    if(!finite(seconds,1e-9,1e8))fail('a step lasts 1e-9 to 1e8 s');
    condition(under_,seconds);
    // What nobody can take or bring is refused before it is tried.
    let told=0, else_=false;
    for(let f=0;f<faces;f++){if(kind[f]===GIVEN)told+=value[f]*seconds;if(kind[f]===WET||open[f]||air[f]>0)else_=true;}
    const holds=held(amount);
    if(!else_&&(holds+told>capacity*(1+1e-9)||holds+told<-1e-12*capacity))fail('it has not got that much liquid, or room for it');
    const start=tick;
    let a=amount.slice(), elapsed=0, steps=0, next=pace;
    const now={s:where.slice(),low:under.slice(),from:where.slice(),slack:new Float64Array(n)}, taken=new Float64Array(faces), gave=new Float64Array(faces);
    const k1=new Float64Array(n), base=new Float64Array(n), p1=new Float64Array(faces), e1=new Float64Array(faces);
    const remember=()=>{for(let c=0;c<n;c++){now.from[c]=now.s[c];if(drying){if(now.s[c]>0)grip(now.s[c]);else tighter=0;now.slack[c]=tighter;now.low[c]=tighter===0?0:Math.max(-tighter,now.low[c]);}}};
    remember();
    while(elapsed<seconds){
      if(++steps>MAX_MEDIUM_STEPS)fail('a step needs more than '+MAX_MEDIUM_STEPS+' smaller ones');
      const remaining=seconds-elapsed, dt=next>0?Math.min(remaining,next):remaining, kept={s:now.s.slice(),low:now.low.slice()};
      let good=stage(now,a,GAMMA*dt,a), gap=0, moved=0;
      const b=new Float64Array(n);
      if(good){
        k1.set(rate);p1.set(passed);e1.set(dried);
        for(let c=0;c<n;c++)base[c]=a[c]+(1-GAMMA)*dt*k1[c];
        good=stage(now,base,GAMMA*dt,a);
      }
      if(good){
        for(let c=0;c<n;c++){b[c]=base[c]+GAMMA*dt*rate[c];gap+=pore[c]*GAMMA*dt*Math.abs(rate[c]-k1[c]);moved+=pore[c]*Math.abs(b[c]-a[c]);}
        // Nothing is told better than its last digits.
        moved+=capacity*(1e-9+1e-15*dt*fastest*loud/tolerance);
        if(gap>4*tolerance*moved&&dt>1e-12*seconds)good=false;
      }
      if(!good){
        now.s.set(kept.s);now.low.set(kept.low);next=dt/(gap>0?Math.min(10,Math.max(2,gap/(tolerance*moved))):4);
        if(!(next>1e-14*seconds))fail('no step is short enough');
        continue;
      }
      for(let f=0;f<faces;f++){taken[f]+=(1-GAMMA)*dt*p1[f]+GAMMA*dt*passed[f];gave[f]+=(1-GAMMA)*dt*e1[f]+GAMMA*dt*dried[f];}
      a=b;elapsed=dt===remaining?seconds:elapsed+dt;
      if(drying)for(let c=0;c<n;c++)if(now.s[c]<now.from[c])now.low[c]=L[c];else if(now.s[c]>now.from[c])now.low[c]=0;
      remember();
      const wanted=dt*Math.min(4,Math.max(.3,gap>0?.8*tolerance*moved/gap:4));
      next=dt===remaining&&next>dt?Math.max(wanted,next):wanted;
    }
    const of=(list,name)=>list.slice(first[name],first[name]+count[name]), named=list=>({top:of(list,'top'),bottom:of(list,'bottom'),rim:of(list,'rim')}), result=named(taken), lost=named(gave);
    // To the last digit what was given.
    for(const [name,what] of Object.entries(under_))if(what.given!==undefined)for(let i=0;i<count[name];i++){const v=typeof what.given==='number'?what.given:what.given[i];if(!Number.isNaN(v))result[name][i]=v;}
    let done=false;
    return {
      seconds,steps,taken:result,dried:lost,
      commit(){
        alive();
        if(done||tick!==start)fail('this is no longer what is proposed');
        done=true;amount=a;where=now.s;under=now.low;pace=next;tick++;time+=seconds;
        const came={};let air=0;
        for(const name of ['top','bottom','rim']){let sum=0;for(const v of result[name])sum+=v;came[name]=sum;received[name]+=sum;for(const v of lost[name])air+=v;}
        received.dried+=air;
        return {tick,time,steps,came,air,...ledger()};
      },
    };
  }
  const inAll=()=>received.top+received.bottom+received.rim-received.dried;
  function ledger(){
    const has=held(amount);
    return {held:has,received:received.top+received.bottom+received.rim,dried:received.dried,capacity,residual:has-(initial+inAll())};
  }
  function restore(saved,mode){
    only(saved,['format','producer','stateCodec','medium','tick','time','pace','initial','received','amount','where','under'],'checkpoint');
    admitNumericCheckpoint(saved,MEDIUM_FORMAT,mode);
    if(saved.medium!==key)fail('this checkpoint belongs to another body');
    only(saved.received,['top','bottom','rim','dried'],'checkpoint.received');
    const list=(v,low,high)=>Array.isArray(v)&&v.length===n&&v.every(x=>finite(x,low,high));
    if(!Number.isInteger(saved.tick)||saved.tick<0||!finite(saved.time,0,1e15)||!finite(saved.pace,0,1e9)||!finite(saved.initial,0,1e12)||!['top','bottom','rim','dried'].every(name=>finite(saved.received[name],-1e12,1e12))||
       !list(saved.amount,-1e-9,2)||!list(saved.where,0,1e12)||!list(saved.under,DRY,0))fail('invalid checkpoint');
    amount=Float64Array.from(saved.amount);where=Float64Array.from(saved.where);under=Float64Array.from(saved.under);({tick,time,pace,initial}=saved);Object.assign(received,saved.received);
  }
  const api={
    signature:key,nx,ny,dx,dy,dz,layers:nz,columns,
    get tick(){return tick;},get time(){return time;},
    /** The cells of the grid that it covers, in the order of its columns, and the m² that each has. */
    ground(){return {cells:[...at],areas:Array.from(ground)};},
    /** The faces of one side, in the order of what `taken` and `dried` have: which cell of the grid, which layer, how much, and for a rim where it is, the way out and the cell beyond it. */
    faces(side){need(count[side]!==undefined,'side');return outer.slice(first[side],first[side]+count[side]).map(({column,over,layer,area,out,at:middle})=>({column,layer,area,...(out?{over,out:[...out],at:[...middle]}:{})}));},
    propose,
    advance(seconds,under_){return propose(seconds,under_).commit();},
    /** Of each cell, column after column and from the ground up: the share of its pores that is full. */
    saturation(){alive();return Float64Array.from(amount,v=>Math.min(1,Math.max(0,v)));},
    /** Pa, over that of the room; −Infinity where it is dry. */
    pressure(){
      alive();
      return Float64Array.from(where,(s,c)=>{
        if(s>=end)return (s-end)*unit-entry+under[c];
        look(c,s,false);
        return S[c]>0?(weighs?P[c]:-closure.suction(S[c]))+under[c]:-Infinity;
      });
    },
    ledger(){alive();return ledger();},
    checkpoint(){alive();return {format:MEDIUM_FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(MEDIUM_FORMAT),medium:key,tick,time,pace,initial,received:{...received},amount:Array.from(amount),where:Array.from(where),under:Array.from(under)};},
    restore(saved,restoreOptions={}){alive();only(restoreOptions,['checkpointMigration'],'restore options');restore(saved,restoreOptions.checkpointMigration);},
    dispose(){disposed=true;},
  };
  if(options.checkpoint!==undefined)restore(options.checkpoint,options.checkpointMigration);
  return api;
}
