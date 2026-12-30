// Depth-integrated active layer on a staggered grid. The short waves
// from a swimmer do not mobilise the whole column in a deep lake. Choose
// H so sqrt(g H) matches the open-water wave speed, and use the actual
// bathymetry in shallower water. No flow through dry or exterior faces.
export function createSurfaceCurrent(size,dx,dt,c,loss){
  const gravity=9.81,layer=c*c/gravity,n=size*size;
  const depth=new Float32Array(n);
  let pressure=new Float32Array(n);
  const fluxX=new Float32Array(n),fluxZ=new Float32Array(n);
  const ratio=dt/dx,limit=.249/ratio;
  // Guard very fine charts at the solver's maximum fixed tick rate.
  const maxDepth=Math.min(layer,(.6/ratio)**2/gravity);
  const friction=1/(1+dt*.48);
  // Withdrawing a limb from a very thin column can ask for more
  // water than is available there. After *all* footprints are summed,
  // draw the deficit from the nearest connected wet cells. A dry ridge
  // is never crossed. The queue is reused only on this exceptional path.
  const queue=new Int32Array(n),visited=new Uint8Array(n);
  const region=new Uint32Array(n);
  let basins=0,uniform=false,factored=false;
  // An extended pressure or displacement kernel must not jump across
  // a narrow dry dam. Label wet components only after a chart shift.
  function connect(wetCount,deepCount=0){
    basins=0;
    uniform=deepCount===(size-2)**2;
    factored=false;
    if(!wetCount||wetCount===(size-2)**2)return;
    region.fill(0);
    for(let k=size+1;k<n-size-1;k++){
      if(!depth[k]||region[k])continue;
      region[k]=++basins;
      queue[0]=k;
      let end=1;
      for(let j=0;j<end;j++){
        const i=queue[j];
        for(const offset of offsets){
          const a=i+offset;
          if(!depth[a]||region[a])continue;
          region[a]=basins;
          queue[end++]=a;
        }
      }
    }
  }
  const offsets=[-1,1,-size,size];
  function basin(u,v,r){
    if(basins<2)return 0;
    const x=Math.round(u),z=Math.round(v);
    if(x>0&&x<size-1&&z>0&&z<size-1&&region[z*size+x])return region[z*size+x];
    // At the shoreline a partially wet limb may have a dry centre.
    let best=r*r,id=-1;
    for(let j=Math.max(1,Math.ceil(v-r));j<=Math.min(size-2,v+r);j++)
      for(let i=Math.max(1,Math.ceil(u-r));i<=Math.min(size-2,u+r);i++){
        const d=(i-u)**2+(j-v)**2;
        if(d<best&&region[j*size+i]){best=d;id=region[j*size+i];}
      }
    return id;
  }
  function drain(h,k){
    let remaining=-depth[k]-h[k];
    if(remaining<=0)return;
    h[k]=-depth[k];
    queue[0]=k;
    visited[k]=1;
    let head=0,end=1;
    while(remaining>0&&head<end){
      const last=end;
      let available=0;
      while(head<last){
        const i=queue[head++];
        for(const offset of offsets){
          const a=i+offset;
          if(!depth[a]||visited[a])continue;
          visited[a]=1;
          queue[end++]=a;
          available+=Math.max(0,depth[a]+h[a]);
        }
      }
      if(!available)continue;
      const fraction=Math.min(1,remaining/available);
      for(let j=last;j<end;j++){
        const i=queue[j];
        h[i]-=fraction*Math.max(0,depth[i]+h[i]);
      }
      remaining-=available;
    }
    for(let i=0;i<end;i++)visited[queue[i]]=0;
  }
  function discharge(a,b,u,h){
    // Upwind the free-surface anomaly over the shallower of the two
    // beds. No single face may export more than 1/4 of its donor cell.
    // Select the upwind index arithmetically. Flow reverses frequently
    // across a wake, making a branch per face hard to predict.
    const donor=b-(b-a)*(u>0);
    const column=Math.min(depth[a],depth[b])+h[donor];
    return u*Math.min(1.25*maxDepth,Math.max(0,column));
  }
  // Approximate tanh(kH)/(kH) in the restoring force. Without
  // dispersion every wavelength propagates at the same speed. A moving
  // body can then build an almost stationary ridge at Froude number one.
  // Two tridiagonal solves approximate (I - div(H²/3 grad))^-1.
  // A closed face has zero coefficient: no filtering across a dry strip.
  const intermediate=new Float32Array(n),potential=new Float32Array(n);
  const scale=1/(3*dx*dx);
  // In deep water every line has the same tridiagonal matrix, including
  // its two closed ends. Factor it once with the same precision as filter.
  const invLine=new Float64Array(size),upperLine=new Float32Array(size);
  const layerDepth=Math.fround(maxDepth);
  const coefficient=Math.max(0,scale*layerDepth*layerDepth-1/12);
  for(let j=1,prev=0;j<size-1;j++){
    const right=j===size-2?0:coefficient;
    invLine[j]=1/(1+(j===1?0:coefficient)*(1-prev)+right);
    upperLine[j]=prev=right*invLine[j];
  }
  function deepFilter(h){
    for(let i=1;i<size-1;i++){
      const line=i*size;
      // Carry the previous value in a register. Round at exactly the
      // same points as a store followed by a load from the Float32 grid.
      let prev=intermediate[line];
      for(let j=1,k=line+1;j<size-1;j++,k++)
        intermediate[k]=prev=Math.fround((h[k]+coefficient*prev)*invLine[j]);
      prev=intermediate[line+size-1];
      for(let j=size-2,k=line+j;j>0;j--,k--)
        intermediate[k]=prev=Math.fround(intermediate[k]+upperLine[j]*prev);
    }
    // Visit neighbouring columns together for contiguous memory access.
    for(let i=1;i<size-1;i++){
      const inverse=invLine[i];
      for(let k=i*size+1;k<(i+1)*size-1;k++)
        potential[k]=(intermediate[k]+coefficient*potential[k-size])*inverse;
    }
    for(let i=size-2;i>0;i--){
      const factor=upperLine[i];
      for(let k=i*size+1;k<(i+1)*size-1;k++)potential[k]+=factor*potential[k+size];
    }
  }
  // At the shoreline the factors vary with the bed but remain valid
  // until the bathymetry chart moves. Store them in row-major order so
  // even the vertical sweep can read a whole cache line at a time.
  let xFactors,zFactors;
  function factor(along,across,cache){
    const factors=cache??{edge:new Float64Array(n),inverse:new Float64Array(n),up:new Float32Array(n)};
    const {edge,inverse,up}=factors;
    for(let i=1;i<size-1;i++){
      let left=0,prev=0;
      const line=i*across;
      for(let j=1,k=line+along;j<size-1;j++,k+=along){
        const d=Math.min(depth[k],depth[k+along]);
        // The grid Laplacian already contributes (k*dx)²/12 to dispersion.
        const right=Math.max(0,scale*d*d-1/12),inv=1/(1+left*(1-prev)+right);
        inverse[k]=inv;
        up[k]=prev=right*inv;
        edge[k]=left=right;
      }
    }
    return factors;
  }
  function filter(source,dest,along,{edge,inverse,up}){
    for(let k=size+1;k<n-size-1;k++)dest[k]=(source[k]+edge[k-along]*dest[k-along])*inverse[k];
    for(let k=n-size-2;k>size;k--)dest[k]+=up[k]*dest[k+along];
  }
  function step(h,u,v,vertical,air,nextAir,decay,tide){
    // At this scale the tide is a uniform body force. Disperse only
    // departures from its equilibrium slope: filtering the slope itself
    // bends it at every closed face, even through still water. The
    // origin of the potential is arbitrary, so no mass need be added.
    const east=tide?.east??0,south=tide?.south??0;
    if(!Number.isFinite(east)||!Number.isFinite(south))throw new RangeError('Expected finite tidal acceleration');
    let head=h;
    if(east||south){
      head=fluxX; // scratch until both sweeps and the restoring force are complete
      const mid=(size-1)*.5,tx=east*dx/gravity,tz=south*dx/gravity;
      for(let j=1;j<size-1;j++){
        const dz=(j-mid)*tz;
        for(let i=1,k=j*size+1;i<size-1;i++,k++)head[k]=h[k]-((i-mid)*tx+dz);
      }
    }
    if(uniform)deepFilter(head);
    else {
      if(!factored){
        xFactors=factor(1,size,xFactors);
        zFactors=factor(size,1,zFactors);
        factored=true;
      }
      filter(head,intermediate,1,xFactors);
      filter(intermediate,potential,size,zFactors);
    }
    // Retain a short-wave response below the layer thickness. The
    // implicit approximation alone damps the high-k gravity term too far.
    for(let k=size+1;k<n-size-1;k++)potential[k]=gravity*(.23*head[k]+.77*potential[k])+pressure[k];

    // Each face velocity is stored at the positive edge of a cell.
    // Gravity sees elevation, not depth, so a sloping bed is exactly
    // balanced at rest. The extra pressure is a contact load in m²/s².
    for(let j=1;j<size-1;j++)for(let k=j*size+1;k<(j+1)*size-1;k++){
      if(!depth[k]){
        fluxX[k]=fluxZ[k]=0;
        continue;
      }
      const e=k+1,b=k+size;
      const phi=potential[k];
      const x=u[k],z=v[k];
      const across=.25*(z+v[e]+v[k-size]+v[e-size]);
      const along=.25*(x+u[b]+u[k-1]+u[b-1]);
      // Upwind neighbours: move two cells west or north from e or b
      // only for a positive component. Zero retains the original tie.
      const du=Math.abs(x)*(u[e-2*(x>0)]-x)+Math.abs(across)*(u[b-2*size*(across>0)]-x);
      const dv=Math.abs(z)*(v[b-2*size*(z>0)]-z)+Math.abs(along)*(v[e-2*(along>0)]-z);
      const ux=(x+ratio*(du+phi-potential[e]))*friction*Math.min(loss[k],loss[e]);
      const vz=(z+ratio*(dv+phi-potential[b]))*friction*Math.min(loss[k],loss[b]);
      fluxX[k]=depth[e]?Math.max(-limit,Math.min(limit,ux)):0;
      fluxZ[k]=depth[b]?Math.max(-limit,Math.min(limit,vz)):0;
    }
    // All face velocities must read the old momentum before updating it.
    u.set(fluxX);v.set(fluxZ);
    pressure.fill(0);
    for(let j=1;j<size-1;j++)for(let k=j*size+1;k<(j+1)*size-1;k++){
      if(!depth[k]){nextAir[k]=vertical[k]=h[k]=0;continue;}
      if(u[k])fluxX[k]=discharge(k,k+1,u[k],h);
      if(v[k])fluxZ[k]=discharge(k,k+size,v[k],h);
      // The next discharge reads only east and south, so this cell can
      // integrate the four shared faces now, preserving the old crest.
      const crest=h[k],rate=(fluxX[k-1]-fluxX[k]+fluxZ[k-size]-fluxZ[k])/dx;
      vertical[k]=rate;
      h[k]=crest+dt*rate;
      if(crest<=.005&&!air[k]&&!air[k-1]&&!air[k+1]&&!air[k-size]&&!air[k+size]){
        nextAir[k]=0;
        continue;
      }
      // Transport air as surface coverage with the same signed face
      // velocities. Converging currents concentrate it in narrow lines.
      // Closed faces exchange no air, even across a diagonal dry bank.
      const left=u[k-1],right=u[k],back=v[k-size],front=v[k];
      const incoming=left*air[left>0?k-1:k]-right*air[right>0?k:k+1]
        +back*air[back>0?k-size:k]-front*air[front>0?k:k+size];
      let coverage=Math.max(0,Math.min(1,air[k]+ratio*incoming));
      // A raised, compressing crest can trap additional air when a
      // neighbouring sheet slips past it. Flat or receding waves cannot.
      const compression=left-right+back-front;
      if(crest>.005&&compression>.68*dx){
        const normal=left-right-back+front;
        const shear=.5*(u[k+size]-u[k-size]+v[k+1]-v[k-1]);
        const strain=Math.sqrt(normal*normal+shear*shear)/dx;
        const breaking=Math.max(0,strain-.9)*Math.min(1,(crest-.005)*40);
        coverage+=(1-coverage)*Math.min(.2,dt*breaking*1.8);
      }
      // Drainage thins the film. Sparse bubbles disappear first,
      // avoiding long-lived low-density veils around the swimmer.
      nextAir[k]=Math.max(0,coverage*decay*loss[k]-dt*.029*(1-coverage));
    }
  }
  return {depth,get pressure(){return pressure;},maxDepth,step,drain,connect,region,basin,
    shift(move,sx,sz){pressure=move(pressure,sx,sz);}};
}
