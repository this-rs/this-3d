import {createContactRipples} from './contact-ripples.js';
import {createSurfaceCurrent} from './surface-current.js';

// Local, world-aligned height field. Sample at uv = (worldXZ - centerXZ) / span + .5.
// Decode RGB as (byte - 128) / 255 for (-dh/dx, -dh/dz, h in metres). Alpha is
// the fraction of aerated water. A true update requests one texture upload.
// A renderer can additionally supply an interleaved Float32 surface
// (signed slopes, metres, air fraction). Keep byte-level dirty detection
// for resting water, but preserve submillimetre detail during a stroke.
export function createSurfaceWake({size=128,span=12,onImpact=null,onAir=null,groundAt=null,surfaceData=null,rippleData=null,dropData=null,tide}={}) {
  if(!Number.isInteger(size)||size<8||!Number.isFinite(span)||span<=0)
    throw new RangeError('Surface wake needs at least eight cells and a positive span');
  // For a bathymetric chart use the long-wave speed at an active
  // depth of half a metre. Shorter waves sample less water (dispersion).
  const dx=span/size,c=groundAt?Math.sqrt(9.81*.5):1.65;
  // Symplectic Euler, with c*dt/dx below the 2D Courant limit of 1/sqrt(2).
  const hz=Math.min(240,Math.max(60,Math.ceil(c/(.62*dx)))),dt=1/hz;
  const gain=hz*Math.min(.62,c*dt/dx)**2;
  // Short-wave dissipation in the entrained layer. The explicit
  // diffusion step also respects the worst-case acoustic CFL above.
  const diffusion=Math.min(.035,.009*dt/(dx*dx));
  const count=size*size,pixels=new Uint8Array(count*4),loss=new Float32Array(count);
  if(surfaceData!==null&&(!(surfaceData instanceof Float32Array)||surfaceData.length!==pixels.length))
    throw new RangeError('Expected four floating point surface channels per cell');
  const rgba=new Uint32Array(pixels.buffer);
  let uploadedAt=-Infinity,changedPixels=false;
  let height=new Float32Array(count),velocity=new Float32Array(count);
  let bubbles=new Float32Array(count),scratch=new Float32Array(count);
  let flowX=new Float32Array(count),flowZ=new Float32Array(count),advected=new Float32Array(count);
  const decay=Math.exp(-.95*dt),drag=Math.exp(-1.35*dt);
  // Stored by value because the rig reuses its quadrature stations.
  let columns=new Float64Array(0),start=columns,end=columns,forcing=false;
  for(let j=0;j<size;j++)for(let i=0;i<size;i++) {
    // A graded sponge dissipates waves before they hit the fixed outer ring.
    const edge=Math.min(i,j,size-1-i,size-1-j);
    const rim=Math.max(0,1-edge/(size*.14));
    loss[j*size+i]=Math.exp(-dt*(.58+rim*rim*9*c/(span*.14)));
  }

  // Static shore bathymetry. Cache a coarse lattice in world coordinates
  // so walking one cell never means probing the whole terrain again.
  // Interpolation keeps the dissipation tied to the bank as the grid moves.
  const step=Math.max(4,Math.ceil(size/24)),side=Math.ceil(size/step)+3;
  const bed=groundAt?new Float32Array(side*side):null;
  const baseLoss=groundAt?loss.slice():null;
  const current=groundAt?createSurfaceCurrent(size,dx,dt,c,loss):null;
  if((dropData||rippleData)&&!current)throw new RangeError('Contact ripples require bathymetry');
  const ripples=rippleData?createContactRipples({size,spacing:dx,dt,depth:current.depth,data:rippleData}):null;
  const drops=dropData?createContactRipples({size,spacing:dx,dt,depth:current.depth,data:dropData,drops:true}):null;
  let bankX=NaN,bankZ=NaN,wetCells=0;
  function bank(ix,iz){
    if(bankX===ix&&bankZ===iz)return;
    const mid=(size-1)*.5;
    const x0=Math.floor((ix-mid)/step),z0=Math.floor((iz-mid)/step);
    const oldX=Math.floor((bankX-mid)/step),oldZ=Math.floor((bankZ-mid)/step);
    const width=side-1;
    for(let j=z0;j<z0+width;j++)for(let i=x0;i<x0+width;i++){
      if(i>=oldX&&i<oldX+width&&j>=oldZ&&j<oldZ+width)continue;
      const k=(i%side+side)%side+(j%side+side)%side*side;
      const h=groundAt(i*step*dx,j*step*dx);
      bed[k]=Number.isFinite(h)?-h:0;
    }
    bankX=ix;bankZ=iz;
    let wetCount=0,deepCount=0;
    for(let j=1;j<size-1;j++){
      const v=(j+iz-mid)/step,b=Math.floor(v),t=v-b;
      const row=(b%side+side)%side*side,next=(row+side)%bed.length;
      for(let i=1;i<size-1;){
        const a=Math.floor((i+ix-mid)/step),first=a*step+mid-ix;
        const left=(a%side+side)%side,right=(left+1)%side;
        const h0=bed[row+left]*(1-t)+bed[next+left]*t;
        const dh=(bed[row+right]*(1-t)+bed[next+right]*t-h0)/step;
        // Bed drag grows in the shallows, with an absorbing dry boundary.
        const until=Math.min(size-1,first+step);
        for(;i<until;i++){
          const h=h0+dh*(i-first),k=i+j*size,d=1-h/.32;
          current.depth[k]=Math.max(0,Math.min(h,current.maxDepth));
          if(h>0)wetCount++;
          if(h>=current.maxDepth)deepCount++;
          loss[k]=h<=0?0:h>=.32?baseLoss[k]:baseLoss[k]*Math.min(1,h/.055)/(1+dt*14*d*d);
        }
      }
    }
    wetCells=wetCount;
    current.connect(wetCount,deepCount);
  }

  let cx=0,cz=0,carry=0,gait=0,active=false,dirty=false,visible=false;
  let settled=false,check=0,restEast,restSouth;
  let time=NaN,lastX,lastZ,lastYaw,lastDistance,lastSpeed,lastSwim,lastDepth;
  const previous=new Float64Array(14*3);
  const links=[[7,8,.21],[8,11,.105],[8,12,.105],[11,2,.079],[12,3,.079],
    [5,9,.069],[6,10,.069],[9,0,.052],[10,1,.052]];
  let attached=false,prevSub=0,prevVertical=0;

  function reset() {
    current?.pressure.fill(0);
    ripples?.reset();
    drops?.reset();
    height.fill(0);
    velocity.fill(0);
    bubbles.fill(0);
    scratch.fill(0);
    flowX.fill(0);
    flowZ.fill(0);
    columns=new Float64Array(0);
    surfaceData?.fill(0);
    pixels.fill(128);
    for(let k=3;k<pixels.length;k+=4)pixels[k]=0;
    cx=cz=carry=gait=0;
    time=NaN;
    attached=false;
    dirty=dirty||active;
    active=false;
    settled=false;
    check=0;
    visible=false;
    uploadedAt=-Infinity;
  }
  reset();

  function shift(field,sx,sz) {
    // Slide the overlap in-place in one contiguous move. Clear the
    // wrapped cells and both ghost columns between successive rows.
    const start=Math.max(1,1-sx),end=Math.min(size-1,size-1-sx);
    const first=Math.max(1,1-sz)*size+start,last=(Math.min(size-1,size-1-sz)-1)*size+end;
    if(first>=last||start>=end)return field.fill(0);
    const offset=sz*size+sx;
    field.copyWithin(first,first+offset,last+offset);
    field.fill(0,0,first);
    field.fill(0,last);
    for(let k=first+end-start;k<last;k+=size)field.fill(0,k,k+size-end+start);
    return field;
  }

  function follow(x,z,wet=false) {
    const ix=Math.round(x/dx),iz=Math.round(z/dx),sx=ix-cx,sz=iz-cz;
    if(groundAt&&(wet||active))bank(ix,iz);
    if(active&&(sx||sz)) {
      settled=false;
      height=shift(height,sx,sz);
      velocity=shift(velocity,sx,sz);
      bubbles=shift(bubbles,sx,sz);
      flowX=shift(flowX,sx,sz);
      flowZ=shift(flowZ,sx,sz);
      current?.shift(shift,sx,sz);
      ripples?.shift(shift,sx,sz);
      drops?.shift(shift,sx,sz);
      dirty=true;
    }
    cx=ix;
    cz=iz;
  }

  // Continuity source for a moving obstacle: eta_t = -div(Q) + B_t.
  // B is the submerged volume per horizontal area. Deposit the DIFFERENCE
  // of successive footprints, never the displacement once per frame.
  // Normalise on the actual cells to avoid pumping as a cap crosses a
  // cell boundary. A translating cap raises the bow and empties the stern.
  const exposed=[];
  function exclude(x,z,radius,volume){
    if(!volume)return;
    const u=x/dx-cx+(size-1)*.5,v=z/dx-cz+(size-1)*.5;
    const r=Math.max(2.5,radius/dx),scale=1/(r*r);
    const left=Math.max(1,Math.ceil(u-r)),right=Math.min(size-2,Math.floor(u+r));
    const bottom=Math.max(1,Math.ceil(v-r)),top=Math.min(size-2,Math.floor(v+r));
    const basin=current?.basin(u,v,r);
    let sum=0;
    for(let j=bottom;j<=top;j++)for(let i=left;i<=right;i++){
      const q=1-((i-u)*(i-u)+(j-v)*(j-v))*scale;
      const k=j*size+i;
      if(q>0&&loss[k]&&(!basin||current.region[k]===basin))sum+=q*q;
    }
    if(!sum)return;
    const amount=volume/(sum*dx*dx);
    for(let j=bottom;j<=top;j++)for(let i=left;i<=right;i++){
      const q=1-((i-u)*(i-u)+(j-v)*(j-v))*scale;
      const k=j*size+i;
      if(q>0&&loss[k]&&(!basin||current.region[k]===basin)){
        height[k]+=amount*q*q;
        if(current&&height[k]<-current.depth[k])exposed.push(k);
      }
    }
    active=true;
    settled=false;
  }

  // Keep the station indices stable across a runup boundary. Cells
  // handled by the finer solver must not displace a second lake column
  // or receive a second pressure load for the same limb.
  const inFilm=[];
  function project(sources,wet,contactSurface) {
    let n=(sources?.length??0)*5;
    if(current&&sources)for(const source of sources)if(source.offsetX!==undefined)n+=5;
    const init=columns.length!==n;
    if(init){
      columns=new Float64Array(n);
      start=new Float64Array(n);
      end=new Float64Array(n);
    }
    const last=start;
    start=end;
    end=last;
    for(let i=0,k=0;k<n;i++){
      const {x,z,depth,volume=0,radius,offsetX,offsetZ,extent=0}=sources[i];
      // Depth spreads a pressure footprint. Deep displacement belongs
      // to the far field outside this local surface-wave approximation.
      const d=Math.min(1,Math.max(0,(depth-.5)/1.1));
      const split=current&&offsetX!==undefined;
      const width=split ? .105+2.6*radius+depth*.95 :
        current ? .16+3.1*radius+depth*.84+.75*extent : .48+1.6*radius+depth*1.12;
      // A section under the surface can move water around itself.
      // Only a fraction of that translation couples to free waves.
      const share=current?Math.exp(-depth/Math.max(radius,.5*dx)):1;
      inFilm[i]=wet&&contactSurface?.(x,z)?.waterDepth!==undefined;
      const amount=wet&&!inFilm[i]?volume*(1-d*d*(3-2*d)):0;
      // Keep both nodes, even on a dry limb. This gives each swept
      // path a persistent predecessor as the hand or foot rotates.
      const nodes=split?2:1;
      for(let j=0;j<nodes;j++){
        end[k++]=split?x+(2*j-1)*offsetX:x;
        end[k++]=split?z+(2*j-1)*offsetZ:z;
        end[k++]=width;
        end[k++]=amount/nodes;
        end[k++]=share;
      }
    }
    // Entering an existing state (seek, initial spawn) displaces nothing.
    if(init){
      start.set(end);
      columns.set(end);
    }
  }

  function displace(t){
    for(let k=0;k<columns.length;k+=5){
      const a=columns[k],b=columns[k+1],r=columns[k+2],v=columns[k+3];
      const share=columns[k+4];
      for(let j=k;j<k+5;j++)columns[j]=start[j]+(end[j]-start[j])*t;
      const x=columns[k],z=columns[k+1],width=columns[k+2],volume=columns[k+3];
      if((!volume&&!v)||(a===x&&b===z&&width===r&&volume===v))continue;
      // A stationary wet cap follows even subpixel waves. Once the field
      // is visually neutral, sub-millilitre feedback must not keep it alive.
      if(a!==x||b!==z||Math.abs(volume-v)>1e-6||Math.abs(width-r)>.0001)forcing=true;
      // Conserve the full change in litres. Only the zero-integral
      // translation dipole is attenuated, not entry or withdrawal.
      const swept=Math.min(v,volume)*.5*(share+columns[k+4]);
      exclude(a,b,r,-swept+Math.min(0,volume-v));
      exclude(x,z,width,swept+Math.max(0,volume-v));
    }
    for(let i=0;i<exposed.length;i++)current.drain(height,exposed[i]);
    exposed.length=0;
  }

  function onLand(x,z){
    if(!groundAt)return false;
    const i=Math.floor(x/dx-cx+size*.5),j=Math.floor(z/dx-cz+size*.5);
    return i<1||j<1||i>=size-1||j>=size-1||loss[i+j*size]===0;
  }

  function press(x,z,radius,force,foam,ax=0,az=0) {
    if(!(force||foam||ax||az))return;
    active=forcing=true;
    const u=x/dx-cx+(size-1)*.5,v=z/dx-cz+(size-1)*.5;
    const r=Math.max(2.5,radius/dx),scale=1/(r*r);
    const left=Math.max(1,Math.ceil(u-r-(current&&ax ? .5:0))),right=Math.min(size-2,Math.floor(u+r));
    const bottom=Math.max(1,Math.ceil(v-r-(current&&az ? .5:0))),top=Math.min(size-2,Math.floor(v+r));
    const basin=current?.basin(u,v,r);
    for(let j=bottom;j<=top;j++)for(let i=left;i<=right;i++) {
      const q=((i-u)*(i-u)+(j-v)*(j-v))*scale;
      if(q>=1&&!(current&&(ax||az)))continue;
      // Compact pressure with a compensating annulus. Integral over the disc
      // is zero, so a moving source displaces water without adding volume.
      const k=j*size+i,w=dt*(1-q)*(1-q);
      if(current){
        if(!current.depth[k]||(basin&&current.region[k]!==basin))continue;
        // The negative Laplacian of (1-q)^4 gives the compensated
        // pressure profile below. Apply it as a potential, so a load
        // accelerates water through shared faces without adding mass.
        if(q<1&&force)current.pressure[k]-=force*(r*dx)**2/(16*current.maxDepth)*(1-q)**4;
        if(ax){
          const d=(i+.5-u)**2*scale+(j-v)**2*scale;
          if(d<1)flowX[k]+=ax*dt*(1-d)**2;
        }
        if(az){
          const d=(i-u)**2*scale+(j+.5-v)**2*scale;
          if(d<1)flowZ[k]+=az*dt*(1-d)**2;
        }
      }else{
        velocity[k]+=force*w*(1-4*q);
        flowX[k]+=ax*w;
        flowZ[k]+=az*w;
      }
      if(q<1)bubbles[k]+=(1-bubbles[k])*Math.min(1,foam*w);
    }
  }

  // The footprint of the air pocket is much smaller than the pressure
  // footprint. Sweep it over the last part of the contact path rather
  // than depositing air over the whole disturbed disc.
  function entrain(x,z,vx,vz,radius,rate){
    if(rate<=0)return;
    const speed=Math.hypot(vx,vz),sweep=Math.min(.09,.5*dt*speed);
    const dir=1/Math.max(.001,speed),nx=vx*dir,nz=vz*dir;
    const u=(x-sweep*nx)/dx-cx+(size-1)*.5,v=(z-sweep*nz)/dx-cz+(size-1)*.5;
    const width=Math.max(1.34,radius/dx),r=width+sweep/dx;
    const left=Math.max(1,Math.ceil(u-r)),right=Math.min(size-2,Math.floor(u+r));
    const bottom=Math.max(1,Math.ceil(v-r)),top=Math.min(size-2,Math.floor(v+r));
    const id=current.basin(u,v,r);
    let added=0;
    for(let j=bottom;j<=top;j++)for(let i=left;i<=right;i++){
      const k=j*size+i;
      if(!current.depth[k]||(id&&current.region[k]!==id))continue;
      const a=i-u,b=j-v,d=a*nx+b*nz;
      const coverage=1-(a*a+b*b-d*d)/(width*width)-d*d/(r*r);
      if(coverage<=0)continue;
      const fill=rate*dt*coverage*coverage;
      const increase=(1-bubbles[k])*fill/(1+fill);
      added+=increase;
      bubbles[k]+=increase;
    }
    // Integral of newly aerated area (m²), before transport. Saturated
    // cells cannot keep emitting the same amount at each substep.
    if(added>0)onAir?.(x-sweep*nx,z-sweep*nz,added*dx*dx,vx,vz,radius);
  }

  // Sample the floating-point field rather than the quantised GPU normals.
  function sample(x,z) {
    const u=x/dx-cx+(size-1)*.5,v=z/dx-cz+(size-1)*.5;
    if(!active||u<1||u>=size-2||v<1||v>=size-2)return {wave:0,slopeX:0,slopeZ:0};
    const i=Math.floor(u),j=Math.floor(v),p=u-i,q=v-j,k=i+j*size;
    const a=height[k],b=height[k+1],d=height[k+size],e=height[k+size+1];
    const at=(field,i=k)=>(field[i]*(1-p)+field[i+1]*p)*(1-q)+(field[i+size]*(1-p)+field[i+size+1]*p)*q;
    const result={wave:(a+(b-a)*p)*(1-q)+(d+(e-d)*p)*q,vertical:at(velocity),
      currentX:current ? .5*(at(flowX)+at(flowX,k-1)):at(flowX),
      currentZ:current ? .5*(at(flowZ)+at(flowZ,k-size)):at(flowZ),
      slopeX:((b-a)*(1-q)+(e-d)*q)/dx,slopeZ:((d-a)*(1-p)+(e-b)*p)/dx};
    if(current)result.air=at(bubbles);
    ripples?.sample(result,x-cx*dx,z-cz*dx);
    drops?.sample(result,x-cx*dx,z-cz*dx);
    return result;
  }

  // Ballistic droplets returning to the field make small concentric
  // ripples. Never recursively trigger spray from a secondary impact.
  function impact(x,z,elapsed,strength,impulse=0) {
    if(!(strength>0)||!Number.isFinite(time)||Math.abs(time-elapsed)>.5||
      Math.max(Math.abs(x-cx*dx),Math.abs(z-cz*dx))>=span*.5)return;
    if(current)bank(cx,cz);
    const xx=x-cx*dx,zz=z-cz*dx;
    const fraction=drops&&impulse>0&&Number.isFinite(impulse)?drops.strike(xx,zz,Math.min(.004,impulse)):0;
    const broad=(1-fraction)*Math.min(.16,strength);
    press(x,z,.15,-broad*32,0);
    ripples?.load(xx,zz,0,0,.045,.24*broad);
    // Runoff arrives after the last solver step of this frame. Even
    // the last drop from a now-dry walker needs another integration.
    visible=true;
    active=true;
    settled=false;
  }

  // Open boundary with a finer runup grid. Positive cubic metres and
  // signed kg m/s enter the lake. Only the residual over ambient flow
  // belongs here: the lake already transports the background discharge.
  const slots=new Int32Array(9),weights=new Float64Array(9);
  const area=dx*dx,limit=.249*dx/dt;
  function transfer(field,face,neighbour,column,change,impulse){
    const depth=current.depth;
    if(!depth[neighbour])return;
    // A staggered face owns half of either adjacent column. Mix the
    // incoming momentum with the old mass before applying the CFL bound.
    const old=column+depth[neighbour]+height[neighbour],next=old+change;
    field[face]=next>1e-8?Math.max(-limit,Math.min(limit,(field[face]*old+impulse)/next)):0;
  }
  function exchange(x,z,volume,momentumX=0,momentumZ=0){
    if(!current||!volume||!Number.isFinite(time)||!Number.isFinite(x+z+volume+momentumX+momentumZ))return 0;
    const u=x/dx-cx+(size-1)*.5,v=z/dx-cz+(size-1)*.5;
    if(u<.5||u>=size-1.5||v<.5||v>=size-1.5)return 0;
    // The walker can be on dry ground before the first wave arrives.
    bank(cx,cz);
    const id=current.basin(u,v,1.5),depth=current.depth;
    let used=0,sum=0,available=0;
    for(let j=Math.round(v)-1;j<=Math.round(v)+1;j++)for(let i=Math.round(u)-1;i<=Math.round(u)+1;i++){
      const k=j*size+i,q=2.25-(i-u)**2-(j-v)**2;
      if(q<=0||!depth[k]||id&&current.region[k]!==id)continue;
      slots[used]=k;
      weights[used++]=q*q;
      sum+=q*q;
      available+=Math.max(0,depth[k]+height[k]);
    }
    if(!used)return 0;
    const accepted=Math.max(-area*available,volume);
    if(!accepted)return 0;
    // Clip the transported speed as well as the receiving face. A tiny
    // accepted volume cannot deliver the full impulse of a rejected flow.
    const mass=1000*volume;
    const vx=Math.max(-limit,Math.min(limit,momentumX/mass));
    const vz=Math.max(-limit,Math.min(limit,momentumZ/mass));
    let remaining=accepted/area;
    // Saturated withdrawals release the remaining demand to wet cells
    // of the same kernel. Never borrow across a closed face or a dry dam.
    while(used&&remaining){
      const rate=remaining/sum;
      let next=0,pending=0,total=0;
      for(let i=0;i<used;i++){
        const k=slots[i],column=Math.max(0,depth[k]+height[k]);
        const wanted=rate*weights[i],change=Math.max(-column,wanted);
        if(change>wanted)pending+=wanted-change;
        else if(column+change>0){
          slots[next]=k;weights[next++]=weights[i];total+=weights[i];
        }
        transfer(flowX,k-1,k-1,column,change,vx*change);
        transfer(flowX,k,k+1,column,change,vx*change);
        transfer(flowZ,k-size,k-size,column,change,vz*change);
        transfer(flowZ,k,k+size,column,change,vz*change);
        height[k]+=change;
      }
      remaining=pending;used=next;sum=total;
    }
    active=dirty=true;
    settled=false;
    return accepted;
  }

  // Project submerged pressure onto the free surface. The response
  // widens and decays with immersion. A lateral force is a dipole, with
  // a crest ahead of the actual limb and a trough on its trailing side.
  // No air is entrained here: only swept contacts can generate spray.
  function pressureAt(sources){
    for(let i=0;i<sources.length;i++){
      if(inFilm[i])continue;
      const {x,z,fx=0,fy=0,fz=0,depth,radius,offsetX,offsetZ,extent=0}=sources[i];
      const horizontal=Math.hypot(fx,fz);
      if(horizontal+Math.abs(fy)<.01||depth>1.6)continue;
      const split=current&&offsetX!==undefined;
      const r=current?Math.max(2.5*dx,.095+radius*1.6+.41*depth+(split?0:.65*extent)):.18+radius*1.35+.32*depth;
      const column=1000*Math.PI*r*r*(.08+radius);
      const attenuation=Math.exp(-depth/(.12+radius))/column;
      const lift=Math.max(-4,Math.min(4,fy*attenuation));
      if(!split&&Math.abs(lift)>.003)press(x,z,r,lift,0);
      // Horizontal forcing accelerates the entire moving layer on the
      // staggered grid, not just the small column beside a hand.
      const massRatio=current?(.08+radius)/current.maxDepth:1;
      const push=Math.min(3,horizontal*attenuation*massRatio);
      if(split){
        const scale=horizontal?1.5*push/horizontal:0;
        press(x-offsetX,z-offsetZ,r,.5*lift,0,scale*fx,scale*fz);
        press(x+offsetX,z+offsetZ,r,.5*lift,0,scale*fx,scale*fz);
        continue;
      }
      if(push<.003)continue;
      // Spread the horizontal impulse through the same entrained layer.
      // Integral of (1-q)^2 is one third of the disc area.
      press(x,z,r,0,0,3*push*fx/horizontal,3*push*fz/horizontal);
      if(current)continue; // continuity already raises the leading edge
      const scale=.43*r/horizontal;
      press(x+fx*scale,z+fz*scale,r,push,0);
      press(x-fx*scale,z-fz*scale,r,-push,0);
    }
  }

  // Added mass of the water accelerated by an entering hand or foot.
  // Integrate the wetted fraction through the swept layer rather than
  // sampling a peak at a single instant. At rest no impulse is supplied.
  function immersed(q){
    const t=Math.max(0,Math.min(1,.5-.5*q));
    return t*t*(3-2*t);
  }
  function entryLoad(i,points,px,pz,vx,dy,vz,normal,gap,wet,incidence){
    if(!(normal<0&&dy<0))return;
    const hand=i<2,depth=hand?.084:.104;
    const entering=immersed(gap/depth)-immersed((gap-dt*normal)/depth);
    if(entering<=0)return;
    const p=points[i],joint=points[9+i];
    // Project the forearm or shin direction onto the water. As the
    // segment turns vertical its footprint loses the long axis.
    const ax=joint?p.x-joint.x:0,az=joint?p.z-joint.z:0;
    const length=Math.hypot(ax,az);
    const projection=joint?length/Math.max(.001,Math.hypot(length,p.y-joint.y)):0;
    const nx=length?ax/length:1,nz=length?az/length:0;
    const across=Math.max(2.1*dx,hand?.148:.156);
    const along=across+(hand?.094:.127)*projection;
    const u=(px-.5*dt*vx)/dx-cx+(size-1)*.5,v=(pz-.5*dt*vz)/dx-cz+(size-1)*.5;
    const r=along/dx,id=current.basin(u,v,r);
    const left=Math.max(1,Math.ceil(u-r)),right=Math.min(size-2,Math.floor(u+r));
    const bottom=Math.max(1,Math.ceil(v-r)),top=Math.min(size-2,Math.floor(v+r));
    // For a plate of area A, the added mass divided by density is
    // 8/3 (A/pi)^(3/2). Couple the near-surface pressure to the same
    // active depth as the horizontal fluxes. The RMS wave number
    // follows from the quadratic kernel's integrated squared gradient.
    const radius=Math.sqrt((hand?.014:.019)/Math.PI);
    const waveNumber=Math.sqrt((10/3)*(1/(along*along)+1/(across*across)));
    const coupling=Math.min(1,1/(waveNumber*current.maxDepth));
    const entrySpeed=-dy/Math.sqrt(1+dy*dy/16);
    const load=wet*incidence*(8/3)*radius**3*entrySpeed*entering*coupling/dt;
    const amplitude=3*load/(Math.PI*along*across);
    // Compact elliptical pressure integrates to the applied load.
    // Its gradient moves water across shared faces, adding no volume.
    const major=dx/along,minor=dx/across;
    for(let j=bottom;j<=top;j++)for(let x=left;x<=right;x++){
      const k=j*size+x;
      if(!current.depth[k]||(id&&current.region[k]!==id))continue;
      const a=x-u,b=j-v;
      const q=1-((nx*a+nz*b)*major)**2-((nz*a-nx*b)*minor)**2;
      if(q>0)current.pressure[k]+=amplitude*q*q;
    }
    active=forcing=true;
  }

  // The runup chart owns the film, including cells above lake datum.
  // Elsewhere use the column at the limb, never the walker's centre.
  function columnAt(x,z,water,depth){
    if(water.waterDepth!==undefined)return water.waterDepth;
    if(!groundAt)return depth;
    if(onLand(x,z))return 0;
    const k=Math.floor(x/dx-cx+size*.5)+size*Math.floor(z/dx-cz+size*.5);
    return current.depth[k]+water.wave;
  }

  // Water intercepted this tick (m³), not a new volume source for the
  // solver. A withdrawal carries only a thin fraction of the wet cap.
  // Express the energy budget in the water frame, before breakup losses.
  function spray(x,z,t,strength,vx,vz,member,normal,water,radius,volume,dy=0){
    if(!onImpact||!(volume>0))return;
    const {wave,currentX=0,currentZ=0,vertical=0}=water;
    const energy=500*volume*(vx*vx+vz*vz+dy*dy);
    onImpact(x,z,t,strength,vx,vz,member,normal,
      {wave,currentX,currentZ,vertical,radius,volume,energy,dt});
  }

  // The toe landmark sits 71 mm above the sole in the bind pose.
  // Its buoyancy station is narrower and farther up the shin.
  function contactRadius(i){
    return i<2?.044:i<4?.071:i<11?.052:.077;
  }

  // Intersect swept hands and feet with the disturbed surface. Separate
  // entry pressure, lift on exit, and a weak tangential disturbance while
  // the extremity is skimming the film. No surface spray from a deep kick.
  function contactsAt(points,t,duration,x,z,yaw,swim,sub,vy,elapsed,speed,depth,reactions,surface) {
    const wet=Math.min(1,Math.max(0,(depth-.02)/.2));
    const near=wet*Math.exp(-5*sub);
    if(!reactions&&near>.001) {
      const bow=.27*swim;
      press(x-Math.sin(yaw)*bow,z-Math.cos(yaw)*bow,.43,
        near*(Math.min(1.7,.64*speed)+Math.max(-5,Math.min(5,vy*6))),current?0:near*Math.abs(vy)*1.6);
    }
    if(sub>1.6)return;
    // When the rig already displaces its immersed volume, only transfer
    // the residual surface impact here, avoiding a second full impulse.
    const impactShare=reactions?.[0]?.volume===undefined?1:.6;
    // At knee and waist depth both ends of a moving shank or forearm
    // can miss the film. Intersect the link with the local water plane.
    // Its motion produces a bow and a trailing trough even during a
    // perfectly horizontal stride.
    if(attached===14&&points.length>=14)for(let link=0;link<links.length;link++){
      const [a,b,r]=links[link];
      const u=3*a,v=3*b,p=points[a],q=points[b];
      const ax=previous[u]+t*(p.x-previous[u]),az=previous[u+2]+t*(p.z-previous[u+2]);
      const bx=previous[v]+t*(q.x-previous[v]),bz=previous[v+2]+t*(q.z-previous[v+2]);
      const y0=previous[u+1]+t*(p.y-previous[u+1]),y1=previous[v+1]+t*(q.y-previous[v+1]);
      const ay=y0-surface(ax,az).wave,by=y1-surface(bx,bz).wave;
      if(ay*by>=0)continue;
      const f=ay/(ay-by);
      const px=ax+(bx-ax)*f,pz=az+(bz-az)*f;
      const water=surface(px,pz),column=columnAt(px,pz,water,depth);
      if(!(column>0))continue;
      // Cross-flow on a limb is much stronger than axial skin drag.
      // Resolve the relative velocity before projecting into the chart:
      // lowering a slanted shin also pushes water sideways.
      const ux=((p.x-previous[u])*(1-f)+(q.x-previous[v])*f)/duration-(water.currentX??0);
      const uy=((p.y-previous[u+1])*(1-f)+(q.y-previous[v+1])*f)/duration-(water.vertical??0);
      const uz=((p.z-previous[u+2])*(1-f)+(q.z-previous[v+2])*f)/duration-(water.currentZ??0);
      const lx=bx-ax,ly=y1-y0,lz=bz-az,length2=lx*lx+ly*ly+lz*lz;
      if(length2<1e-6)continue;
      const axial=.86*(lx*ux+ly*uy+lz*uz)/length2;
      const vx=ux-axial*lx,vz=uz-axial*lz,speed2=vx*vx+vz*vz;
      if(speed2<.0016)continue;
      // Only the immersed part close to the surface loads this wave.
      // Blend into the endpoint contact instead of double-counting it.
      const immersed=Math.sqrt(length2)*(ay<0?f:1-f);
      const area=-Math.expm1(-immersed/(2*r));
      const edge=Math.min(1,Math.min(f,1-f)*6);
      const fill=Math.min(1,column/(2*r));
      const contact=fill*area*edge*edge*(3-2*edge);
      // Spill progressively into the sheet. A hard speed cutoff made
      // every fast step emit the same pressure and identical spray.
      const pressure=contact*speed2/Math.sqrt(1+(speed2/5.76)**2);
      const bow=impactShare*pressure*(1+1.35/(1+(speed2/1.6)**2));
      const offset=r/Math.sqrt(speed2),ox=offset*vx,oz=offset*vz;
      const width=r+.19+.048*area+.02*pressure/(2+pressure);
      // A piercing shaft ejects a lateral sheet. Its section is the
      // wetted diameter times the active height, tapered at both joints.
      // Assign distinct tracks even to the two thighs sharing a pelvis.
      if(pressure>.94*fill){
        // The shaft stops where the two joint caps begin. Retain the
        // projected cross-section outside those caps for shallow angles.
        const length=Math.sqrt(length2);
        const clear=Math.min(length*f-contactRadius(a),length*(1-f)-contactRadius(b));
        const section=4*r*r*contact*Math.max(0,Math.min(1,clear/r));
        spray(px+ox,pz+oz,elapsed,.79*Math.tanh(.27*pressure),vx,vz,14+link,0,
          water,r,section*Math.sqrt(speed2)*dt);
      }
      if(water.waterDepth!==undefined)continue;
      press(px+ox,pz+oz,width,bow*3.6,current?0:pressure*1.05);
      press(px-ox,pz-oz,width+.04,-bow*2.1,current?0:pressure*1.3);
      if(current&&pressure>.85){
        // Air is pulled into the two separating edges behind the limb.
        const rate=(pressure-.85)*1.8;
        entrain(px-ox-oz,pz-oz+ox,vx,vz,.115,rate);
        entrain(px-ox+oz,pz-oz-ox,vx,vz,.115,rate);
      }
      // At a surface-piercing limb the leading edges compress
      // water over a much narrower strip than the main moving layer.
      if(ripples){
        // Cross-flow piles up the free surface at the leading edge and
        // draws a cavity behind it. The sign of a pressure *load* is
        // opposite to a prescribed elevation at the centre of its patch.
        const width=.047+.49*r;
        ripples.load(px+ox-cx*dx,pz+oz-cz*dx,vx,vz,width,-.087*pressure);
        ripples.load(px-ox-cx*dx,pz-oz-cz*dx,vx,vz,width,.12*pressure);
      }
    }
    for(let i=0;i<Math.min(attached,points.length);i++) {
      const k=3*i,p=points[i],ux=(p.x-previous[k])/duration;
      const uy=(p.y-previous[k+1])/duration,uz=(p.z-previous[k+2])/duration;
      const px=previous[k]+ux*t*duration,py=previous[k+1]+uy*t*duration,pz=previous[k+2]+uz*t*duration;
      if(Math.abs(py)>.55)continue;
      const water=surface(px,pz),column=columnAt(px,pz,water,depth);
      if(!(column>0))continue;
      const {wave,slopeX=0,slopeZ=0,vertical=0,currentX=0,currentZ=0}=water;
      const vx=ux-currentX,vz=uz-currentZ,dy=uy-vertical;
      const rate=dy-slopeX*vx-slopeZ*vz;
      const crossing=rate/Math.hypot(1,slopeX,slopeZ);
      const normal=Math.max(-4,Math.min(4,crossing));
      const trunk=i===7||i===8;
      const radius=contactRadius(i);
      const wet=Math.min(1,column/(2*radius));
      const reach=(i<2?.11:i<4?.14:trunk?.18:.088)+.5*dt*Math.abs(normal);
      const q=(py-wave)/reach;
      const speed=Math.hypot(vx,vz),slide=Math.min(3,speed);
      const overlap=wet*Math.max(0,1-q*q)**2;
      // A plunging surface traps air. An emerging limb mostly sheds
      // water. Weight around actual immersion, excluding slow bobbing.
      const cut=Math.max(0,1-2.25*(q+.16)**2);
      const plunge=wet*cut*cut*(Math.max(0,-normal-.2)+.18*Math.max(0,normal-.52));
      // A blade entering edge-first sweeps less water than a flat
      // palm. Project the velocity onto the same normal as the load.
      const n=i<2?Math.hypot(p.nx,p.ny,p.nz):0;
      const incidence=n>1e-6&&Number.isFinite(n)
        ?.38+.7*Math.abs(vx*p.nx+dy*p.ny+vz*p.nz)/(n*Math.max(.01,Math.hypot(vx,dy,vz))):1;
      if(i<4||i===5||i===6||(i>=9&&i<=12)){
        // Integrate the cap from start to finish, including fast entries
        // whose final position has already passed through the interface.
        // Use the hand and boot volumes of the articulated load model.
        const gap=py-wave,prior=gap-dt*rate;
        const change=Math.abs(immersed(gap/radius)-immersed(prior/radius));
        const cap=i<2?.00060:i<4?.00190:4*Math.PI*radius**3/3;
        // The spherical cap derivative gives the mean section over the
        // tick. This includes the part that lies between two dry samples.
        const travel=Math.abs(gap-prior);
        const chord=travel>1e-8?4*radius*change/(3*travel):Math.max(0,1-(gap/radius)**2);
        // Combine projected sections in quadrature. A diagonal sweep
        // cannot intercept the same parcel twice along two axes.
        // Cap the swept water by what is present beneath the section.
        // Multiplying by the depth again would count a shallow entry
        // twice when only the tip has touched the film.
        const area=i<2?.014:i<4?.019:Math.PI*radius*radius;
        const plungeVolume=Math.min(cap*change,area*column);
        const skimVolume=2*radius*Math.min(radius*chord,column)*speed*dt;
        const swept=Math.hypot(plungeVolume,skimVolume);
        const volume=incidence*swept*(crossing>0?1-.76*crossing/Math.hypot(speed,crossing):1);
        const strength=incidence*chord*(.52*Math.abs(normal)+.13*slide);
        if(Math.hypot(speed,crossing)>.38&&volume>0){
          const back=rate?Math.max(0,Math.min(dt,gap/rate)):dt*.5;
          spray(px-back*ux,pz-back*uz,elapsed,wet*strength,vx,vz,i,crossing,water,radius,volume,dy);
        }
      }
      // The shore chart already excludes the moving body from its
      // column and returns the resulting flux to the lake.
      // Ignore residual velocities below 1 cm/s once the wave settles.
      if(water.waterDepth!==undefined||!overlap||Math.abs(normal)+slide<.01)continue;
      if(ripples&&!trunk&&i!==4&&overlap>.001){
        // Dynamic pressure divided by density. The projected blade
        // area controls entry loading. A withdrawing limb lifts water
        // until separation. Limit coherent pressure as the sheet vents.
        const tap=Math.abs(normal),impulse=.5*tap*tap/(1+tap*tap/4.2);
        const load=incidence*overlap*(normal<0?.77:-.39)*impulse;
        const radius=i<2?.071:i<4?.084:.091;
        const x=px-cx*dx,z=pz-cz*dx;
        ripples.load(x,z,vx,vz,radius,load);
        if(slide>.08&&i<4){
          // A skimming hand may never cross the interface. Resolve
          // stagnation and separation on opposite sides of its chord.
          const side=.75*radius/Math.hypot(vx,vz);
          const head=.112*incidence*overlap*slide*slide/(1+slide*slide/6.);
          ripples.load(x+side*vx,z+side*vz,vx,vz,radius,-head);
          ripples.load(x-side*vx,z-side*vz,vx,vz,radius,head);
        }
      }
      if(i>=4){
        // Shoulders, elbows, knees and torso carry water up on exit.
        // Spread their impulse over a broader patch than the fingertips.
        const push=overlap*(trunk?1:.5);
        press(px,pz,trunk?.41:.26,impactShare*push*(3.4*normal+.57*slide),current?0:push*2.9*Math.abs(normal));
        if(current)entrain(px,pz,vx,vz,trunk?.17:.135,plunge*(trunk?2:4.5));
        continue;
      }
      const strength=incidence*overlap*(Math.abs(normal)*.52+slide*.13);
      const load=incidence*impactShare*overlap;
      // Give entry and release a resolved pressure footprint. Tangential
      // motion sweeps a bow and a trailing hollow, not a stationary peak.
      // Spread the impulse with the swept area. Gentle grazing strokes
      // disturb a narrower patch than a full palm or a hard kick.
      const width=(i<2?.246:.271)+.102*strength/(strength+.31);
      const entry=normal*5.4/Math.sqrt(1+.036*Math.max(0,normal*normal-4));
      if(current&&normal<0)entryLoad(i,points,px,pz,vx,dy,vz,normal,py-wave,wet,incidence);
      else press(px,pz,width,load*entry,current?0:strength*8.6);
      if(current)entrain(px,pz,vx,vz,i<2?.145:.165,incidence*plunge*19);
      if(slide>.04){
        const scale=.33*width/Math.hypot(vx,vz);
        const push=load*slide*1.16;
        press(px+vx*scale,pz+vz*scale,width,push,0);
        press(px-vx*scale,pz-vz*scale,width,-push,0);
      }
    }
  }

  function disturb(x,z,yaw,elapsed,distance,speed,swim,depth,phase,stride) {
    const wet=Math.min(1,(depth-.02)/.36),moving=Math.min(1,Math.max(0,speed/1.6));
    const s=Math.sin(yaw),c=Math.cos(yaw),bow=.26*swim;
    // Share the crawl phase with the articulated figure. The load passes
    // from shoulder to shoulder, twice per stroke, instead of a steady bow
    // pressure that leaves two straight crests at a fast swimming pace.
    const stroke=distance/2.39,angle=2*Math.PI*stroke,roll=Math.sin(angle);
    const side=.095*roll*swim*moving;
    const push=4*(1-swim)+swim*(1.15+.9*Math.cos(2*angle));
    press(x-s*bow+c*side,z-c*bow-s*side,.41+.07*swim,
      wet*(.94*Math.sin(elapsed*3.1)+push*moving),wet*moving*.7);
    if(swim>0&&moving<1) {
      // Sculling hands displace the surface even while treading water.
      const scull=elapsed*3.13,reach=.55+.11*Math.cos(scull);
      const pressure=wet*swim*(1-moving)*1.8*Math.sin(scull);
      press(x+c*reach-s*.34,z-s*reach-c*.34,.28,pressure,0);
      press(x-c*reach-s*.34,z+s*reach-c*.34,.28,pressure,0);
    }
    if(!moving)return;
    if(swim<1) {
      const t=phase%.5,foot=phase%1<.5?-.08:.08;
      const forward=.36-stride*t,contact=wet*moving*(1-swim)*Math.max(0,1-t/.3);
      const px=x+c*foot-s*forward,pz=z-s*foot-c*forward;
      press(px,pz,.3,-10*contact,12*contact);
      if(contact>0)onImpact?.(px,pz,elapsed,contact);
    }
    if(swim>0) {
      const t=stroke%.5;
      const hand=(stroke%1<.5?-1:1)*(.32+.16*Math.sin(2*Math.PI*t));
      const forward=1.15-3.1*t,contact=wet*moving*swim*Math.max(0,1-t/.24);
      const px=x+c*hand-s*forward,pz=z-s*hand-c*forward;
      press(px,pz,.3,-10*contact,9*contact);
      if(contact>0)onImpact?.(px,pz,elapsed,contact);
      // Six alternating kicks per arm cycle. Spread the entrained air
      // behind the hips, with a pulse only as each foot nears the surface.
      const kick=Math.sin(3*angle+.5),foot=kick>0?-.145:.145;
      const beat=wet*moving*swim*Math.max(0,2.5*Math.abs(kick)-1.5);
      if(beat>0) {
        const fx=x+c*foot+s*.91,fz=z-s*foot+c*.91;
        press(fx,fz,.29,5.4*beat,6*beat);
        onImpact?.(fx,fz,elapsed,.56*beat);
      }
    }
  }

  // A fixed astronomical instant can leave a microscopic tilt after
  // all transient motion stops. Check every wet face once a second.
  // Stillness alone would falsely stop a wave at its turning point.
  function balanced(){
    const east=tide.east??0,south=tide.south??0;
    const tx=east*dx/9.81,tz=south*dx/9.81;
    // One ten-thousandth of a second of tidal acceleration. Use
    // the same relative tolerance for the hydrostatic head gradient.
    const speed=Math.max(Math.abs(east),Math.abs(south))*1e-4;
    const error=speed*dx/9.81;
    for(let k=size+1;k<count-size-1;k++){
      if(!current.depth[k])continue;
      if(bubbles[k]||Math.abs(flowX[k])>speed||Math.abs(flowZ[k])>speed||
        Math.abs(velocity[k])>speed)return false;
      if(current.depth[k+1]&&Math.abs(height[k+1]-height[k]-tx)>error)return false;
      if(current.depth[k+size]&&Math.abs(height[k+size]-height[k]-tz)>error)return false;
    }
    return true;
  }

  function propagate() {
    if(current){
      current.step(height,flowX,flowZ,velocity,bubbles,advected,decay,tide);
      const oldAir=bubbles;
      bubbles=advected;
      advected=oldAir;
      if(tide&&++check===hz){
        check=0;
        if(wetCells&&!forcing&&!ripples?.active&&!drops?.active&&balanced()){
          // Keep the entire height field, including displaced volume.
          settled=dirty=true;
          restEast=tide.east;restSouth=tide.south;
          flowX.fill(0);flowZ.fill(0);velocity.fill(0);
        }
      }
      return;
    }
    for(let j=1;j<size-1;j++)for(let k=j*size+1;k<(j+1)*size-1;k++) {
      // Isotropic nine-point Laplacian: equal phase error along the
      // axes and diagonals to fourth order. A contact emits a circular
      // front even when it spans just a few cells of the chart.
      const a=k-size,b=k+size;
      const cross=height[k-1]+height[k+1]+height[a]+height[b];
      const corners=height[a-1]+height[a+1]+height[b-1]+height[b+1];
      const lap=(4*cross+corners-20*height[k])/6;
      velocity[k]=(velocity[k]+gain*lap)*loss[k];
      scratch[k]=(height[k]+velocity[k]*dt+diffusion*lap)*loss[k];
      const vx=flowX[k],vz=flowZ[k];
      let air=bubbles[k];
      if(vx||vz){
        // Bilinear backtrace of the air fraction. The Courant bound
        // limits the departure point to the neighbouring cells.
        const ix=vx>0?-1:1,iz=vz>0?-size:size;
        const u=Math.min(1,Math.abs(vx)*dt/dx),v=Math.min(1,Math.abs(vz)*dt/dx);
        air=(air*(1-u)+bubbles[k+ix]*u)*(1-v)
           +(bubbles[k+iz]*(1-u)+bubbles[k+ix+iz]*u)*v;
        const damp=drag*loss[k]/(1+dt*(vx*vx+vz*vz));
        flowX[k]=Math.abs(vx)<1e-5?0:vx*damp;
        flowZ[k]=Math.abs(vz)<1e-5?0:vz*damp;
      }
      advected[k]=air*decay*loss[k];
    }
    const oldAir=bubbles;
    bubbles=advected;
    advected=oldAir;
    const old=height;
    height=scratch;
    scratch=old;
  }

  function byte(n) {
    // Bias before adding the half unit. Once bounded to a byte the
    // positive truncation has the same half-up ties as Math.round.
    const value=128+n;
    return value<0?0:value>255?255:(value+.5)|0;
  }

  const neutral=new Uint32Array(Uint8Array.of(128,128,128,0).buffer)[0];
  function encode() {
    const scale=127.5/dx;
    changedPixels=false;
    let visible=false;
    for(let j=1;j<size-1;j++)for(let k=j*size+1;k<(j+1)*size-1;k++) {
      const sx=(height[k-1]-height[k+1])*scale;
      const sz=(height[k-size]-height[k+size])*scale;
      if(surfaceData){
        surfaceData[4*k]=sx/255;
        surfaceData[4*k+1]=sz/255;
        surfaceData[4*k+2]=height[k];
        surfaceData[4*k+3]=bubbles[k];
      }
      const r=byte(sx),g=byte(sz);
      // Bubbles are a non-negative Float32 fraction in [0,1].
      const b=byte(height[k]*255),a=(bubbles[k]*255+.5)|0;
      const word=(neutral===0x808080?r|g<<8|b<<16|a<<24:r<<24|g<<16|b<<8|a)>>>0;
      if(word!==rgba[k]){changedPixels=true;rgba[k]=word;}
      if(word!==neutral)visible=true;
    }
    return visible;
  }

  function update({x,z,yaw=0,elapsed,distance=0,speed=0,swim=0,depth=0,
    contacts,reactions,surface=sample,contactSurface,submersion=0,velocity:vertical=0}) {
    const duration=elapsed-time,tx=x-lastX,tz=z-lastZ;
    forcing=false;
    if(duration<0||duration>2||tx*tx+tz*tz>=span*span*.25)reset();
    project(reactions,depth>.02,contactSurface);
    // Accumulate the gait on dry ground too, so the first wet step lands
    // under the right foot even after changing speed on the shore.
    const run=Math.min(1,Math.max(0,(speed-1.8)/2.6)),stride=1.47+1.41*run*run*(3-2*run);
    const travel=!Number.isFinite(time)||distance<lastDistance?distance:distance-lastDistance;
    if(Number.isFinite(time)&&duration>0) {
      // Interpolate the pose at the fixed ticks, including across yaw wrap.
      const turn=Math.atan2(Math.sin(yaw-lastYaw),Math.cos(yaw-lastYaw));
      const steps=Math.floor((carry+duration)*hz+1e-8);
      // A leading boot can already be in the water while the pelvis is
      // still over dry ground. Avoid sampling the chart up on the trail.
      const probe=(groundAt||contactSurface)&&attached&&contacts?.some((p,i)=>
        i<attached&&Math.min(p.y,previous[3*i+1])<.55);
      const contact=contactSurface?(x,z)=>contactSurface(x,z)??surface(x,z):surface;
      for(let n=1;n<=steps&&(active||probe||depth>.02||lastDepth>.02);n++) {
        const offset=n*dt-carry,t=Math.min(1,offset/duration);
        const px=lastX+tx*t,pz=lastZ+tz*t,water=lastDepth+(depth-lastDepth)*t;
        follow(px,pz,probe||water>.02);
        if(probe||water>.02) {
          // A tide can start a current without a stroke. Keep the
          // dry-land fast path and the ordinary texture upload threshold.
          if(wetCells&&(tide?.east||tide?.south))active=true;
          if(water>.02&&depth>.02&&reactions)pressureAt(reactions);
          if(contacts&&attached)contactsAt(contacts,t,duration,px,pz,lastYaw+turn*t,
            lastSwim+(swim-lastSwim)*t,prevSub+(submersion-prevSub)*t,
            prevVertical+(vertical-prevVertical)*t,time+offset,lastSpeed+(speed-lastSpeed)*t,water,reactions,contact);
          else if(!contacts&&!reactions)disturb(px,pz,lastYaw+turn*t,time+offset,lastDistance+(distance-lastDistance)*t,
            lastSpeed+(speed-lastSpeed)*t,lastSwim+(swim-lastSwim)*t,water,gait+travel*t/stride,stride);
        }
        ripples?.step(flowX,flowZ);
        drops?.step();
        if(ripples?.active||drops?.active){active=true;settled=false;}
        if(settled&&(forcing||tide.east!==restEast||tide.south!==restSouth))settled=false;
        if(active&&!settled)propagate();
        displace(t);
        if(active&&!settled)dirty=true;
      }
      carry=Math.max(0,carry+duration-steps*dt);
    }
    gait=(gait+travel/stride)%1;
    follow(x,z);
    if(dirty&&active) {
      visible=encode();
      if(ripples?.encode()){changedPixels=true;visible=visible||ripples.active;}
      if(drops?.encode()){changedPixels=true;visible=visible||drops.active;}
      if(current){
        // A litre can spread over many cells well below one RGBA8
        // quantum. A constant shallow pool can also leave a nonzero
        // slope at its bank. Neither needs repeated texture uploads.
        dirty=changedPixels||uploadedAt===-Infinity;
        if(dirty)uploadedAt=elapsed;
        if(!forcing&&depth<=.02&&elapsed-uploadedAt>.5)visible=false;
        if(!visible&&!forcing&&!wetCells)active=false;
      }else if(!visible&&!forcing){
        height.fill(0);
        velocity.fill(0);
        bubbles.fill(0);
        flowX.fill(0);
        flowZ.fill(0);
        active=false;
      }
    }
    time=elapsed;
    lastX=x;
    lastZ=z;
    lastYaw=yaw;
    lastDistance=distance;
    lastSpeed=speed;
    lastSwim=swim;
    lastDepth=depth;
    attached=contacts?Math.min(14,contacts.length):0;
    for(let i=0;i<attached;i++) {
      previous[i*3]=contacts[i].x;
      previous[i*3+1]=contacts[i].y;
      previous[i*3+2]=contacts[i].z;
    }
    prevSub=submersion;
    prevVertical=vertical;
    const changed=dirty;
    dirty=false;
    return changed;
  }

  return {pixels,update,reset,sample,impact,exchange,snapshot:()=>height.slice(),get active(){return current?visible:active;},
    get centerX(){return cx*dx;},get centerZ(){return cz*dx;}};
}
