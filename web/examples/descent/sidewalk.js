// Pick a continuous strip on a surveyed sidewalk. Exclude crossings, ends,
// trunks, furniture and facades with clearance for the whole stride. Test
// in survey coordinates so the same paths work at any world origin.
export function sidewalkPaths(site,loops=false){
  const paths=[];
  for(const street of site.streets??[]){
    const {from,to,sidewalk,width}=street;
    if(sidewalk<1.6)continue;
    const length=Math.hypot(to[0]-from[0],to[1]-from[1]);
    const dx=(to[0]-from[0])/length,dz=(to[1]-from[1])/length;
    // A continuous return lane needs a clear strip across both arcs.
    const radius=loops?Math.min(.57,sidewalk*.15):0;
    if(loops&&radius<.47)continue;
    const spacing=loops?[.59]:sidewalk>=3.2?[.44,.74]:[.57];
    for(const side of [1,-1]){
      for(const lane of spacing){
        const offset=side*(width/2+lane*sidewalk);
        const x=from[0]+dz*offset,z=from[1]-dx*offset;
        // Clip the line analytically against expanded boxes. Work depends
        // on surveyed obstacles, not road length or the animation rate.
        const blocked=[];
        function box(cx,cz,halfX,halfZ,ax=1,az=0){
          halfX+=radius;halfZ+=radius;
          let lo=1,hi=length-1;
          function slab(pos,d,half){
            if(Math.abs(d)<1e-10)return Math.abs(pos)<=half;
            const a=(-half-pos)/d,b=(half-pos)/d;
            lo=Math.max(lo,Math.min(a,b));
            hi=Math.min(hi,Math.max(a,b));
            return hi>=lo;
          }
          const u=x-cx,v=z-cz;
          if(slab(u*ax+v*az,dx*ax+dz*az,halfX)&&slab(v*ax-u*az,dz*ax-dx*az,halfZ))blocked.push([lo,hi]);
        }
        for(const r of site.streets){
          if(r===street)continue;
          const [u,v]=r.from,a=r.to[0]-u,b=r.to[1]-v,l=Math.hypot(a,b);
          box(u+a/2,v+b/2,l/2+.85,r.width/2+r.sidewalk+.85,a/l,b/l);
        }
        for(const r of site.collisions)box(r.x,r.z,r.halfX+.55,r.halfZ+.55);
        for(const t of site.trees)box(t.x,t.z,.75,.75);
        blocked.sort((a,b)=>b[1]-a[1]);
        let end=length-1;
        for(const [lo,hi] of [...blocked,[1,1]]){
          if(end-hi>=11){
            const start=hi+.25;
            paths.push({x:site.x+x+dx*start,z:site.z+z+dz*start,dx,dz,length:end-start-.25});
            if(!loops)break;
            paths.at(-1).radius=radius;
          }
          end=Math.min(end,lo);
        }
        if(!loops&&paths.length===2)return paths;
      }
    }
    // Never mix two crossing strips when only one side was usable.
    if(!loops&&paths.length)return paths;
  }
  return paths;
}

// Integrate a trapezoidal speed profile analytically. A culled pedestrian
// rejoins at the same place irrespective of the intervening frame rate.
// Both turns happen at zero speed. Distance is cumulative for foot locking.
export function sidewalkPose(path,index,seconds){
  const speed=index===0?1.32:1.13,ramp=.7,turn=1.28;
  const walk=path.length/speed+ramp,leg=walk+turn;
  const clock=Math.max(0,seconds)+walk-(index===0?5.4:3.85)/speed-ramp/2;
  const n=Math.floor(clock/leg),t=clock-n*leg,reverse=n%2===0;
  const u=Math.min(1,Math.max(0,(t-walk)/turn));
  const dist=t<ramp?speed*t*t/(2*ramp):t<walk-ramp?speed*(t-ramp/2):
    path.length-speed*Math.max(0,walk-t)**2/(2*ramp);
  const s=reverse?path.length-dist:dist;
  const yaw=Math.atan2(path.dx,path.dz)+(reverse?0:Math.PI)+Math.PI*u*u*(3-2*u);
  return {x:path.x+path.dx*s,z:path.z+path.dz*s,yaw,
    distance:n*path.length+dist,speed:speed*Math.max(0,Math.min(1,t/ramp,(walk-t)/ramp))};
}

// Two opposing flows joined by semicircles. Everyone has a permanent
// arc-length slot, with independent variation smaller than half the gap.
// No integration drift, waiting queue at either end or teleport on re-entry.
export function crowdPlan(site,count){
  if(!Number.isInteger(count)||count<0||count>256)throw RangeError('Invalid crowd size');
  const loops=sidewalkPaths(site,true).sort((a,b)=>b.length-a.length);
  const routes=[];
  for(const path of loops){
    const length=path.length-2*path.radius;
    const lap=2*(length+Math.PI*path.radius);
    routes.push({path,length,lap,count:0,velocity:1.26+.1*Math.sin(path.z+path.x)});
  }
  for(let i=0;i<count;i++){
    let best,weight=0;
    for(const [j,r] of routes.entries()){
      const interval=r.lap/(r.count+1);
      // A busy promenade and its facing sidewalk, then the feeder streets.
      const priority=interval*(j===0?1:j===1?.58:.19);
      if(interval>=1.55&&priority>weight){weight=priority;best=r;}
    }
    if(!best)break;
    best.count++;
  }
  const slots=[];
  const random=i=>{const x=Math.sin(73.287*i+(site.seed??0)%65536)*31384.719;return x-Math.floor(x);};
  for(const r of routes){
    for(let k=0;k<r.count;k++){
      const i=slots.length,d=r.lap/r.count;
      const phase=random(i+13)*2*Math.PI;
      slots.push({id:i,route:r,start:3.9+d*k+Math.min(1.2,.12*d)*(2*random(i+1)-1),
        phase,amplitude:Math.min(.4,.08*d),tone:random(i+47),scale:.93+.13*random(i+811)});
    }
  }
  // The detailed pair starts at the entrance, one in each direction.
  if(routes[0]?.count>2){
    const last=routes[0].count-1;
    const id=last- Math.round(7.8*routes[0].count/routes[0].lap)+1;
    const k=Math.max(1,Math.min(last,id));
    [slots[1],slots[k]]=[slots[k],slots[1]];
  }
  return slots;
}

export function crowdPose(slot,seconds){
  const {path,length,lap,velocity}=slot.route;
  const {radius:r,dx,dz}=path;
  const t=Math.max(0,seconds),wave=slot.phase+.56*t;
  const distance=velocity*t+slot.amplitude*(Math.sin(wave));
  const s=(slot.start+distance)%lap,back=s>=lap/2;
  const u=s-(back?lap/2:0),angle=Math.max(0,u-length)/r;
  const forward=r+Math.min(length,u)+r*Math.sin(angle);
  const lateral=r*Math.cos(angle)*(back?-1:1);
  const a=back?path.length-forward:forward;
  return {x:path.x+dx*a+dz*lateral,z:path.z+dz*a-dx*lateral,
    yaw:Math.atan2(dx,dz)+(back?0:Math.PI)-angle,
    distance:distance+slot.amplitude,speed:velocity+.56*slot.amplitude*Math.cos(wave)};
}
