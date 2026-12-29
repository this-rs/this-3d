import {smooth} from '../../presentation/planet-rings.js';

// The asphalt runs through the intersection, the footways stop there.
// Ease onto the 15 cm kerb over one shoe length rather than letting an
// arbitrarily small solver step see an infinitely steep wall.
export function streetDeck(site,height){
  const roads=site.streets.map(({from,to,width,sidewalk})=>{
    const dx=to[0]-from[0],dz=to[1]-from[1],length=Math.hypot(dx,dz);
    return {x:site.x+from[0],z:site.z+from[1],dx:dx/length,dz:dz/length,length,half:width/2,sidewalk};
  });
  return (x,z,normal)=>{
    let edge=Infinity,kerb=Infinity;
    for(const r of roads){
      const u=x-r.x,v=z-r.z,s=u*r.dx+v*r.dz,t=Math.abs(u*r.dz-v*r.dx)-r.half;
      const end=Math.max(-s,s-r.length);
      edge=Math.min(edge,Math.max(end,t-r.sidewalk));
      if(end<.5)kerb=Math.min(kerb,t);
    }
    if(edge>=.5)return;
    const curb=site.curbHeight*smooth(.5+kerb/.4);
    if(normal){normal[0]=normal[2]=0;normal[1]=1;}
    return site.y+curb+(edge>0?(height(x,z)-site.y-curb)*smooth(edge/.5):0);
  };
}

// Use the same swept disks for the walking capsule and follow camera.
// Index the perimeter once, including a camera-length border, so the
// camera does not scan thousands of facade samples on every frame.
export function streetObstacles(site,trees){
  const cells=new Map();
  function add(x,z,radius){
    const disk={x:x+site.x,z:z+site.z,radius},r=4+radius;
    for(let i=Math.floor((disk.x-r)/8);i<=Math.floor((disk.x+r)/8);i++){
      for(let j=Math.floor((disk.z-r)/8);j<=Math.floor((disk.z+r)/8);j++){
        const key=i+','+j;
        if(!cells.has(key))cells.set(key,[]);
        cells.get(key).push(disk);
      }
    }
  }
  for(const {x,z,halfX,halfZ} of site.collisions){
    const r=Math.min(.52,halfX,halfZ),a=halfX-r,b=halfZ-r;
    function segment(dx,dz){
      const steps=Math.ceil(2*(dx+dz)/Math.max(.15,r));
      for(let i=0;i<steps;i++){
        const t=2*i/steps-1;
        add(x-a+dx*(1+t),z-b+dz*(1+t),r);
        add(x+a-dx*(1+t),z+b-dz*(1+t),r);
      }
    }
    if(!a&&!b)add(x,z,r);
    else {segment(a,0);segment(0,b);}
  }
  return (x,z)=>{
    const nearby=trees?.(x,z),street=cells.get(Math.floor(x/8)+','+Math.floor(z/8));
    return street?(nearby?.length?street.concat(nearby):street):nearby;
  };
}
