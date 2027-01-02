// Short gravity waves travelling across the free surface of the main
// current solver. The nested patch advances in integer fine cells and
// samples the parent depth. It carries no second displaced body volume.
export function createContactRipples({size,spacing,dt,depth,data,drops=false}){
  if(!(data instanceof Float32Array)||data.length!==size*size*4)
    throw new RangeError('Expected four floating point ripple channels per cell');
  const ratio=drops?6:3,dx=spacing/ratio,mid=(size-1)/2,count=size*size;
  // Tangent in k² to omega² = g k + (surface tension / density) k³
  // around the resolved band (19 cm for limbs, 5.7 cm for raindrop-sized
  // returns). The parent resolves the long waves.
  const k0=drops?110:33,sigma=.072/1000,g=9.81;
  const speed2=(g+3*sigma*k0*k0)/(2*k0),spring=.5*k0*(g-sigma*k0*k0);
  const c2=speed2*(dt/dx)**2,rest=spring*dt*dt;
  if(8*c2+rest>=4)throw new RangeError('Unstable contact ripple time step');
  const cells=new Int32Array(count),damping=new Float32Array(count);
  const pressure=new Float32Array(count),potential=new Float32Array(count);
  let h=new Float32Array(count),old=new Float32Array(count);
  // The spare texture channel carries the short-lived fraction of
  // aerated surface on a breaking crest, separate from deeper bubbles.
  let air=drops?null:new Float32Array(count),advected=drops?null:new Float32Array(count);
  const drain=Math.exp(-dt*5.2),inv=dt/dx;
  let live=false,changed=false;
  for(let j=0,k=0;j<size;j++)for(let i=0;i<size;i++,k++){
    cells[k]=Math.floor((i-mid)/ratio+size/2)+size*Math.floor((j-mid)/ratio+size/2);
    const edge=Math.min(i,j,size-1-i,size-1-j);
    const sponge=Math.max(0,1-edge/(size*.095));
    damping[k]=Math.exp(-dt*(1.9+94*sponge*sponge));
  }

  function reset(){
    h.fill(0);old.fill(0);pressure.fill(0);potential.fill(0);data.fill(0);
    air?.fill(0);advected?.fill(0);
    live=changed=false;
  }
  function shift(move,x,z){
    if(!live)return;
    move(h,ratio*x,ratio*z);
    move(old,ratio*x,ratio*z);
    move(pressure,ratio*x,ratio*z);
    if(air)move(air,ratio*x,ratio*z);
    changed=true;
  }
  // Coordinates relative to the parent chart. Approximate the pressure
  // head at the moving contact by a swept elliptical footprint. The
  // discrete Laplacian below gives it zero integrated source in open
  // water. Motion at depth and a resting contact supply no energy.
  function load(x,z,vx,vz,radius,head){
    if(Math.abs(head)<1e-5)return;
    const speed=Math.hypot(vx,vz),sweep=Math.min(.09,.5*speed*dt);
    const a=speed?vx/speed:1,b=speed?vz/speed:0;
    const u=mid+(x-a*sweep)/dx,v=mid+(z-b*sweep)/dx;
    const width=Math.max(2.4,radius/dx),length=width+sweep/dx;
    const left=Math.max(2,Math.ceil(u-length)),right=Math.min(size-3,Math.floor(u+length));
    const low=Math.max(2,Math.ceil(v-length)),high=Math.min(size-3,Math.floor(v+length));
    const scale=head*(width/length)*(dt/dx)**2/k0;
    for(let j=low;j<=high;j++)for(let i=left;i<=right;i++){
      const k=i+j*size;
      if(depth[cells[k]]<.035)continue;
      const along=((i-u)*a+(j-v)*b)/length,across=((i-u)*b-(j-v)*a)/width;
      const q=1-along*along-across*across;
      if(q>0){pressure[k]+=scale*q*q;live=true;}
    }
  }
  // The integrated normal impulse J (kg m/s) sets the pressure at
  // impact. Integral of (1-r²/R²)² over the footprint is pi R²/3.
  // Partition between this band and the parent at the edge sponge.
  function strike(x,z,impulse){
    const edge=(size*.5-Math.max(Math.abs(x),Math.abs(z))/dx)/size;
    const share=.8*Math.max(0,Math.min(1,(edge-.06)/.09));
    if(!share)return 0;
    // Resolve the narrowest footprint accepted by load(). A wider
    // arm-sized kernel suppresses the initial capillary crest.
    const radius=2.4*dx;
    const head=3*share*impulse/(1000*dt*Math.PI*radius*radius);
    load(x,z,0,0,radius,head);
    return share;
  }
  function step(flowX,flowZ){
    if(!live)return;
    let peak=0;
    for(let k=size;k<count-size;k++){
      potential[k]=depth[cells[k]]>.025?c2*h[k]+pressure[k]:0;
      pressure[k]=0;
    }
    // Nine-point stencil reduces the directional error on diagonal
    // crests. Damping acts on both time levels in the absorbing strip.
    const p=potential;
    advected?.fill(0);
    for(let j=1;j<size-1;j++)for(let k=j*size+1;k<(j+1)*size-1;k++){
      const column=depth[cells[k]];
      if(column<=.025){old[k]=0;continue;}
      const near=p[k-1]+p[k+1]+p[k-size]+p[k+size];
      const diagonal=p[k-size-1]+p[k-size+1]+p[k+size-1]+p[k+size+1];
      const d=damping[k]*Math.min(1,(column-.025)/.07);
      const next=d*((2-rest)*h[k]-d*old[k]+(4*near+diagonal-20*p[k])/6);
      const before=old[k];
      old[k]=next;
      peak=Math.max(peak,Math.abs(next),Math.abs(h[k]));
      if(drops)continue;
      // Acceleration at a free crest and velocity of the overturning
      // lip both entrain air. Weight by steepness so that gentle heave,
      // an immersed body at rest and flat water retain no foam.
      const acceleration=2*h[k]-before-next;
      const speed=Math.abs(next-h[k]);
      if(acceleration>.24*g*dt*dt||speed>.17*dt){
        const steep=(h[k-1]-h[k+1])**2+(h[k-size]-h[k+size])**2;
        const roll=h[k]>0?Math.max(0,acceleration/(g*dt*dt)-.24):0;
        const spill=Math.max(0,speed/dt-.17);
        const fill=Math.min(1,steep/(.36*dx)**2)*Math.min(.85,.54*roll+spill*.59);
        advected[k]+=(1-advected[k])*fill;
      }
    }
    if(air)advectAir(flowX,flowZ);
    const tmp=old;old=h;h=tmp;
    if(peak<.000003)reset();
    changed=true;
  }
  function advectAir(flowX,flowZ){
    // Scatter only occupied cells. The face-centred current transports
    // bubbles into previously empty neighbours, not through a dry bank.
    for(let k=size+1;k<count-size-1;k++){
      if(air[k]<.0001)continue;
      const i=cells[k],amount=air[k]*drain*damping[k];
      const u=flowX?Math.max(-1,Math.min(1,.5*inv*(flowX[i]+flowX[i-1]))):0;
      const v=flowZ?Math.max(-1,Math.min(1,.5*inv*(flowZ[i]+flowZ[i-size]))):0;
      const ku=u<0?-1:1,kv=v<0?-size:size;
      const s=Math.abs(u),t=Math.abs(v);
      advected[k]+=(1-t)*(1-s)*amount;
      advected[k+ku]+=(1-t)*s*amount;
      advected[k+kv]+=t*(1-s)*amount;
      advected[k+ku+kv]+=t*s*amount;
    }
    for(let k=size;k<count-size;k++)if(advected[k]>0){
      const x=k%size;
      advected[k]=x&&x<size-1&&depth[cells[k]]>.025?Math.min(1,advected[k]):0;
    }
    advected.fill(0,0,size);advected.fill(0,count-size);
    const bubbles=air;air=advected;advected=bubbles;
  }
  function encode(){
    if(!changed)return false;
    changed=false;
    const scale=.5/dx;
    for(let j=1;j<size-1;j++)for(let k=j*size+1;k<(j+1)*size-1;k++){
      data[4*k]=(h[k-1]-h[k+1])*scale;
      data[4*k+1]=(h[k-size]-h[k+size])*scale;
      data[4*k+2]=h[k];
      if(air)data[4*k+3]=air[k];
    }
    return true;
  }
  function sample(result,x,z){
    if(!live)return;
    const u=mid+x/dx,v=mid+z/dx;
    if(u<1||v<1||u>=size-2||v>=size-2)return;
    const i=Math.floor(u),j=Math.floor(v),k=i+size*j,s=u-i,t=v-j;
    const mix=q=>(q[k]*(1-s)+q[k+1]*s)*(1-t)+(q[k+size]*(1-s)+q[k+size+1]*s)*t;
    const dz=mix(h);
    result.wave+=dz;
    result.slopeX+=((h[k+1]-h[k])*(1-t)+(h[k+size+1]-h[k+size])*t)/dx;
    result.slopeZ+=((h[k+size]-h[k])*(1-s)+(h[k+size+1]-h[k+1])*s)/dx;
    result.vertical+=(dz-mix(old))/dt;
  }
  reset();
  return {step,shift,encode,sample,reset,load,strike,get active(){return live;}};
}
