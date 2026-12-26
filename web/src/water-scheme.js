// The second-order scheme of the shallow-water solvers, in one direction or in
// two. Depth, surface and velocity are straight lines in each cell (MUSCL, with
// the monotonized central limiter); two such lines meet at a face, over the
// higher of their two beds (Audusse et al. 2004), and pass each other what HLL
// says; Heun's rule goes from one instant to the next. A lake at rest stays at
// rest over any bed, wet or dry; no depth is ever negative; no water is made.
//
// What rubs is solved exactly over half a step before the rest and half a step
// after. Only sums, products, quotients and square roots are used: the native
// twin (`crates/liquid`) finds the same bits.

/** Metres: thinner than this, water has no speed. It is still water. */
export const FILM_DEPTH=1e-10;
const COURANT=.4, MOST_COURANT=.5, MAX_SUBSTEPS=256;
const limited=(a,b)=>{
  if(!(a*b>0))return 0;
  const middle=(a+b)/2, most=2*(Math.abs(a)<Math.abs(b)?a:b);
  return Math.abs(middle)<Math.abs(most)?middle:most;
};
/** The cube root of what is above nothing, found the same way everywhere. */
export function cubeRoot(x){
  let y=Math.sqrt(Math.sqrt(x));
  y*=Math.sqrt(Math.sqrt(y));
  for(let i=0;i<4;i++){const cube=y*y*y;y*=(cube+2*x)/(2*cube+x);}
  return y;
}

// What rubs on the ground: {manning: s/m^⅓}, {darcy: a number} or {laminar: m²/s}, one value or one for each cell.
export function readRub(friction,n,need){
  if(friction===undefined)return undefined;
  need(friction&&typeof friction==='object'&&!Array.isArray(friction)&&Object.keys(friction).length===1,'friction');
  const [kind]=Object.keys(friction), of=friction[kind], most={manning:1,darcy:100,laminar:10}[kind], good=value=>typeof value==='number'&&value>=0&&value<=most;
  need(most!==undefined,'friction');
  if(typeof of==='number'){need(good(of),'friction');return {kind,of};}
  need((Array.isArray(of)||of instanceof Float64Array)&&of.length===n&&Array.from(of).every(good),'friction');
  return {kind,of:Float64Array.from(of)};
}

/**
 * Water that comes into cells, or goes from them, all at once: `rows` of {cell, volume}. What comes brings no speed with
 * it; what goes takes its own along. The arrays are written to; returns the momentum that came, along x and z.
 */
export function exchangeWater(rows,{h,x,z},area,deepest,need){
  need(Array.isArray(rows)&&rows.length<=h.length,'exchange');
  const seen=new Set(), brought=[0,0];
  for(const row of rows){
    need(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(key=>key==='cell'||key==='volume'),'exchange');
    const {cell,volume}=row;
    need(Number.isInteger(cell)&&cell>=0&&cell<h.length&&!seen.has(cell)&&Number.isFinite(volume),'exchange');
    seen.add(cell);
    const had=h[cell], has=had+volume/area;
    // All that a cell holds may come out as a rounding below nothing; more is what it has not got.
    need(has>=-4*Number.EPSILON*had&&has<=deepest,'exchange: cell '+cell+' has not got that much water, or room for it');
    h[cell]=has>0?has:0;
    if(volume<0){
      const left=h[cell]>FILM_DEPTH?h[cell]/had:0;
      brought[0]-=area*x[cell]*(1-left);x[cell]*=left;
      if(z){brought[1]-=area*z[cell]*(1-left);z[cell]*=left;}
    }
  }
  return brought;
}

/**
 * A grid of `nx` × `nz` cells; one row of them when `nz` is 1. `sides` tells which of the `ports` is at which face.
 * `rub` is {kind, of}, `of` a number or one for each cell; `pull`, in m/s², what draws the water along besides its own
 * pressure: on a plane, g sin θ. `need` refuses. The state handed to `advance` is not written to.
 */
export function createWaterScheme({nx,nz,dx,dz,gravity,reflect,bed,ports,sides,rub,pull=[0,0],validate,need}){
  const n=nx*nz, long=Math.max(nx,nz), flat=nz===1;
  // A row of cells: what each has at its two ends.
  const hLow=new Float64Array(long), hHigh=new Float64Array(long), bLow=new Float64Array(long), bHigh=new Float64Array(long);
  const uLow=new Float64Array(long), uHigh=new Float64Array(long), vLow=new Float64Array(long), vHigh=new Float64Array(long);
  const mass=new Float64Array(long+1), side=new Float64Array(long+1), before=new Float64Array(long+1), after=new Float64Array(long+1);
  const u=new Float64Array(n), v=new Float64Array(n), rateH=new Float64Array(n), rateX=new Float64Array(n), rateZ=new Float64Array(n);
  const out=new Float64Array(ports.length);
  let fastest=0;

  // What an outlet lets go by, per metre of its width: critical flow over its crest, of what stands at the face.
  const spill=(port,h,b)=>{
    const head=Math.max(0,h-Math.max(0,port.crest-b));
    return head>0?port.coefficient*Math.sqrt(gravity)*(2*head/3)*Math.sqrt(2*head/3):0;
  };
  /**
   * The cells `at`, `at + stride`, …: `count` of them, `step` long, `N` along the row and `T` across it. Adds what comes
   * into each, in a second, to `toH`, `toN`, `toT`; `width` is across. Returns what walls and bed push with.
   */
  function row(H,U,V,at,stride,count,step,width,toH,toN,toT,low,high,book){
    const last=count-1;
    for(let i=0;i<count;i++){
      const c=at+i*stride, p=i>0?c-stride:reflect?c:at+last*stride, q=i<last?c+stride:reflect?c:at;
      const h=H[c], b=bed?bed[c]:0, du=limited(U[c]-(i===0&&reflect?-U[c]:U[p]),(i===last&&reflect?-U[c]:U[q])-U[c]), dv=limited(V[c]-V[p],V[q]-V[c]);
      const thick=limited(h-H[p],H[q]-h)/2;
      const lowH=h-thick, highH=h+thick;
      hLow[i]=lowH;hHigh[i]=highH;
      if(bed){
        const tilt=limited(h+b-(H[p]+bed[p]),H[q]+bed[q]-(h+b))/2;
        bLow[i]=h+b-tilt-lowH;bHigh[i]=h+b+tilt-highH;
      }
      // Each end by the depth of the other: so the two together carry what the cell does.
      const to=h>0?highH/h/2:0, from=h>0?lowH/h/2:0;
      uLow[i]=U[c]-to*du;uHigh[i]=U[c]+from*du;vLow[i]=V[c]-to*dv;vHigh[i]=V[c]+from*dv;
    }
    let wallN=0, wallT=0, bedN=0;
    for(let f=0;f<=count;f++){
      const a=f===0?last:f-1, b=f===count?0:f;
      if(reflect&&(f===0||f===count)){
        const start=f===0, i=start?0:last, h=start?hLow[i]:hHigh[i], w=start?uLow[i]:uHigh[i], across=start?vLow[i]:vHigh[i], sign=start?-1:1;
        const port=(start?low:high), flow=port===undefined?0:spill(ports[port],h,bed?(start?bLow[i]:bHigh[i]):ports[port].bed);
        if(flow>0){
          out[port]+=width*flow;
          mass[f]=sign*flow;before[f]=after[f]=.5*gravity*h*h+sign*flow*w;side[f]=sign*flow*across;
        }else{
          // The other side of a wall is the same water, going the other way.
          const speed=Math.abs(w)+Math.sqrt(gravity*h);
          mass[f]=0;before[f]=after[f]=h*w*w+.5*gravity*h*h+sign*speed*h*w;side[f]=0;
          if(speed>fastest)fastest=speed;
        }
        const push=-sign*before[f];
        wallN+=push;wallT+=-sign*side[f];
        continue;
      }
      if(f===count){mass[f]=mass[0];before[f]=before[0];after[f]=after[0];side[f]=side[0];continue;}
      let hl=hHigh[a], hr=hLow[b];
      const ul=uHigh[a], ur=uLow[b];
      if(bed){
        const top=Math.max(bHigh[a],bLow[b]);
        hl=Math.max(0,hl+bHigh[a]-top);hr=Math.max(0,hr+bLow[b]-top);
      }
      let m=0, force=0;
      if(hl>0||hr>0){
        const cl=Math.sqrt(gravity*hl), cr=Math.sqrt(gravity*hr);
        // Over dry ground a front goes at the speed of the water plus twice that of a wave.
        let slow, fast;
        if(!(hl>0)){slow=ur-2*cr;fast=ur+cr;}
        else if(!(hr>0)){slow=ul-cl;fast=ul+2*cl;}
        else{
          const middle=(ul+ur)/2+cl-cr, c=(cl+cr)/2+(ul-ur)/4;
          slow=Math.min(ul-cl,middle-c);fast=Math.max(ur+cr,middle+c);
        }
        const ql=hl*ul, qr=hr*ur, fl=ql*ul+.5*gravity*hl*hl, fr=qr*ur+.5*gravity*hr*hr;
        if(slow>=0){m=ql;force=fl;}
        else if(fast<=0){m=qr;force=fr;}
        else{const span=fast-slow;m=(fast*ql-slow*qr+slow*fast*(hr-hl))/span;force=(fast*fl-slow*fr+slow*fast*(qr-ql))/span;}
        const speed=Math.max(-slow,fast);
        if(speed>fastest)fastest=speed;
      }
      mass[f]=m;side[f]=m*(m>=0?vHigh[a]:vLow[b]);
      before[f]=after[f]=force;
      if(bed){
        before[f]+=.5*gravity*(hHigh[a]*hHigh[a]-hl*hl);after[f]+=.5*gravity*(hLow[b]*hLow[b]-hr*hr);
        bedN+=after[f]-before[f];
      }
    }
    for(let i=0;i<count;i++){
      const c=at+i*stride;
      toH[c]-=(mass[i+1]-mass[i])/step;
      let push=before[i+1]-after[i];
      if(bed){const lean=.5*gravity*(hLow[i]+hHigh[i])*(bLow[i]-bHigh[i]);push-=lean;bedN+=lean;}
      toN[c]-=push/step;
      toT[c]-=(side[i+1]-side[i])/step;
    }
    book.wallN+=width*wallN;book.wallT+=width*wallT;book.bedN+=width*bedN;
  }
  const nothing=()=>({wallN:0,wallT:0,bedN:0});
  // What changes in a second. Returns how much of a cell the fastest wave crosses in it.
  function rates(H,X,Z,given){
    for(let i=0;i<n;i++){const wet=H[i]>FILM_DEPTH;u[i]=wet?X[i]/H[i]:0;v[i]=wet?Z[i]/H[i]:0;}
    rateH.fill(0);rateX.fill(0);rateZ.fill(0);out.fill(0);
    const along=nothing(), across=nothing();
    fastest=0;
    for(let z=0;z<nz;z++)row(H,u,v,z*nx,1,nx,dx,flat?1:dz,rateH,rateX,rateZ,sides['-x'].get(z),sides['+x'].get(z),along);
    let crossed=fastest/dx;
    if(!flat){
      fastest=0;
      for(let x=0;x<nx;x++)row(H,v,u,x,nx,nz,dz,dx,rateH,rateZ,rateX,sides['-z'].get(x),sides['+z'].get(x),across);
      crossed+=fastest/dz;
    }
    if(pull[0]!==0||pull[1]!==0)for(let i=0;i<n;i++){rateX[i]+=H[i]*pull[0];rateZ[i]+=H[i]*pull[1];given.weight+=H[i];}
    given.walls=[along.wallN+across.wallT,along.wallT+across.wallN];given.bed=[along.bedN,across.bedN];
    return crossed;
  }
  // What rubs on the ground, over `time`: exact for the depth there is.
  function drag(H,X,Z,time,rubbed){
    if(!rub)return;
    const {kind,of}=rub, area=flat?dx:dx*dz;
    for(let i=0;i<n;i++){
      const h=H[i];
      if(!(h>FILM_DEPTH)||(X[i]===0&&Z[i]===0))continue;
      const k=typeof of==='number'?of:of[i];
      let left;
      if(kind==='laminar'){const x=3*k*time/(h*h);left=1/(1+x+x*x/2);}
      else{
        const speed=Math.sqrt(X[i]*X[i]+Z[i]*Z[i])/h;
        left=1/(1+(kind==='manning'?gravity*k*k/(h*cubeRoot(h)):k/(8*h))*speed*time);
      }
      rubbed[0]-=area*X[i]*(1-left);rubbed[1]-=area*Z[i]*(1-left);
      X[i]*=left;Z[i]*=left;
    }
  }

  return {
    advance({h,x,z},seconds){
      const area=flat?dx:dx*dz;
      let H=Float64Array.from(h), X=Float64Array.from(x), Z=Float64Array.from(z), elapsed=0, substeps=0, courant=COURANT;
      const book={walls:[0,0],bed:[0,0],film:[0,0],drag:[0,0],pull:[0,0],spilt:new Float64Array(ports.length)};
      let h1=new Float64Array(n), x1=new Float64Array(n), z1=new Float64Array(n);
      const X0=new Float64Array(n), Z0=new Float64Array(n), spilt=new Float64Array(ports.length);
      while(elapsed<seconds){
        need(substeps<MAX_SUBSTEPS,'CFL substep budget');
        let ax=0, az=0;
        for(let i=0;i<n;i++){
          const wet=H[i]>FILM_DEPTH, c=Math.sqrt(gravity*H[i]);
          ax=Math.max(ax,(wet?Math.abs(X[i]/H[i]):0)+c);az=Math.max(az,(wet?Math.abs(Z[i]/H[i]):0)+c);
        }
        const remaining=seconds-elapsed, crossed=ax/dx+(flat?0:az/dz), dt=crossed===0?remaining:Math.min(remaining,courant/crossed);
        const rubbed=[0,0], film=[0,0];
        X0.set(X);Z0.set(Z);
        drag(H,X0,Z0,dt/2,rubbed);
        const first={weight:0}, second={weight:0};
        // A wave that turns out faster than was thought: the same again, in shorter steps.
        const shorter=()=>{courant/=2;need(courant>1e-6,'CFL substep budget');};
        if(rates(H,X0,Z0,first)*dt>MOST_COURANT){shorter();continue;}
        spilt.set(out);
        const rest=(depth,mx,mz,share)=>{for(let i=0;i<n;i++)if(depth[i]<=FILM_DEPTH&&(mx[i]!==0||mz[i]!==0)){film[0]-=share*area*mx[i];film[1]-=share*area*mz[i];mx[i]=0;mz[i]=0;}};
        for(let i=0;i<n;i++){h1[i]=H[i]+dt*rateH[i];x1[i]=X0[i]+dt*rateX[i];z1[i]=Z0[i]+dt*rateZ[i];if(h1[i]<0&&h1[i]>-1e-18)h1[i]=0;}
        rest(h1,x1,z1,.5);
        if(h1.some(value=>value<0)||rates(h1,x1,z1,second)*dt>MOST_COURANT){shorter();continue;}
        // After the second flux sweep each predictor is read just once, by
        // its own cell. Correct it in place and swap only on acceptance.
        for(let i=0;i<n;i++){
          h1[i]=(H[i]+(h1[i]+dt*rateH[i]))/2;x1[i]=(X0[i]+(x1[i]+dt*rateX[i]))/2;z1[i]=(Z0[i]+(z1[i]+dt*rateZ[i]))/2;
          if(h1[i]<0&&h1[i]>-1e-18)h1[i]=0;
        }
        if(h1.some(value=>value<0)){shorter();continue;}
        rest(h1,x1,z1,1);
        drag(h1,x1,z1,dt/2,rubbed);
        for(let i=0;i<n;i++)validate(h1[i],x1[i],z1[i]);
        for(let k=0;k<2;k++){
          book.walls[k]+=dt/2*(first.walls[k]+second.walls[k]);book.bed[k]+=dt/2*(first.bed[k]+second.bed[k]);
          book.film[k]+=film[k];book.drag[k]+=rubbed[k];book.pull[k]+=dt/2*area*pull[k]*(first.weight+second.weight);
        }
        for(let k=0;k<ports.length;k++)book.spilt[k]+=dt/2*(spilt[k]+out[k]);
        [H,h1]=[h1,H];[X,x1]=[x1,X];[Z,z1]=[z1,Z];courant=COURANT;
        const next=dt===remaining?seconds:elapsed+dt;
        need(next>elapsed,'substep clock');
        elapsed=next;substeps++;
      }
      return {h:H,x:X,z:Z,substeps,...book};
    },
  };
}
