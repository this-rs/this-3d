// Pick a continuous strip on a surveyed sidewalk. Exclude crossings, ends,
// trunks, furniture and facades with clearance for the whole stride. Test
// in survey coordinates so the same paths work at any world origin.
export function sidewalkPaths(site){
  const paths=[];
  for(const street of site.streets??[]){
    const {from,to,sidewalk,width}=street;
    if(sidewalk<1.6)continue;
    const length=Math.hypot(to[0]-from[0],to[1]-from[1]);
    const dx=(to[0]-from[0])/length,dz=(to[1]-from[1])/length;
    const spacing=sidewalk>=3.2?[.44,.74]:[.57];
    for(const side of [1,-1]){
      for(const lane of spacing){
        const offset=side*(width/2+lane*sidewalk);
        const x=from[0]+dz*offset,z=from[1]-dx*offset;
        // Clip the line analytically against expanded boxes. Work depends
        // on surveyed obstacles, not road length or the animation rate.
        const blocked=[];
        function box(cx,cz,halfX,halfZ,ax=1,az=0){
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
            break;
          }
          end=Math.min(end,lo);
        }
        if(paths.length===2)return paths;
      }
    }
    // Never mix two crossing strips when only one side was usable.
    if(paths.length)return paths;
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
