import {BufferAttribute,DynamicDrawUsage,Quaternion,Vector3} from 'three';
import {crownShadow} from './plant-light.js';
import {contactArea} from '../../presentation/soil-contact.js';

// A shoe reaches at most .164 m from its centre, and a loose stone
// contributes another 72 mm. One 3x3 neighbourhood covers every phase.
const bin=.25,key=(i,j)=>i+65536*j;
const step=1/60,gravity=9.81,activeLimit=32;
const friction={rock:.36,loam:.58,grass:.73,sand:.81,snow:.92};

// The baked arrays may feed several views (for example during a relight).
// Keep the original surface as a rigid template and transform each affected
// shell directly from that template, never from last frame's rounded floats.
export function createPebbles(geometry,baked,terrain,sun){
  const {position:source,anchor,earth,normal,tint}=baked.buffers;
  const {strength}=crownShadow(sun);
  const cells=baked.cells.slice(),v=new Vector3(),dq=new Quaternion();
  const streams=['position','normal','tint'].map(name=>{
    const stream=new BufferAttribute(baked.buffers[name].slice(),3).setUsage(DynamicDrawUsage);
    geometry.setAttribute(name,stream);
    const pending=new Set();
    stream.onUpload(()=>{pending.clear();stream.clearUpdateRanges();});
    return {stream,pending};
  });
  const [positions,normals,colours]=streams.map(({stream})=>stream.array);
  const grid=new Map(),stones=new Map(),active=new Set(),changed=new Set(),dirty=new Set();
  let ground=terrain,revision=0,last;
  function locate(p){
    const address=key(Math.floor(p.x/bin),Math.floor(p.z/bin));
    if(p.address===address)return;
    const previous=grid.get(p.address);
    if(previous){
      previous.delete(p);
      if(!previous.size)grid.delete(p.address);
    }
    let bucket=grid.get(address);
    if(!bucket)grid.set(address,bucket=new Set());
    bucket.add(p);
    p.address=address;
  }

  for(let k=0,start=0;k<cells.length;start=cells[k],k+=7){
    const end=cells[k];
    if(end-start>84)continue; // more than seven sides, or a full boulder
    let low=Infinity,high=-1;
    for(let i=start;i<end;i++){
      low=Math.min(low,baked.index[i]);
      high=Math.max(high,baked.index[i]);
    }
    const id=3*low,stop=3*(high+1),x=anchor[id],y=anchor[id+1],z=anchor[id+2];
    if(earth[low]||!(y>.018)||high-low>15)continue;
    let r2=0;
    for(let j=id;j<stop;j+=3)r2=Math.max(r2,(source[j]-x)**2+(source[j+2]-z)**2);
    if(!(r2>=.004**2&&r2<=.072**2))continue;
    const p={id,k,stop,r:Math.sqrt(r2),x,y,z,vx:0,vz:0};
    stones.set(id,p);
    locate(p);
  }

  // Keep the original buried fraction as the bottom face changes.
  // The unrotated case also restores the exact original bytes on rewind.
  function transform({id,stop,k,x,y,z,q}){
    if(!q){
      positions.set(source.subarray(id,stop),id);
      normals.set(normal.subarray(id,stop),id);
      colours.set(tint.subarray(id,stop),id);
      cells.set(baked.cells.subarray(k+1,k+7),k+1);
      const dy=y-anchor[id+1];
      if(dy){
        for(let j=id+1;j<stop;j+=3)positions[j]+=dy;
        cells[k+2]+=dy;cells[k+5]+=dy;
      }
      return;
    }
    const base=baked.cells[k+2]+.001,span=baked.cells[k+5]-.001-base;
    const buried=Math.min(.86,Math.max(.25,(anchor[id+1]-base)/span));
    let low=Infinity,high=-Infinity;
    cells[k+1]=cells[k+3]=Infinity;
    cells[k+4]=cells[k+6]=-Infinity;
    for(let j=id;j<stop;j+=3){
      v.set(source[j]-anchor[id],source[j+1]-anchor[id+1],source[j+2]-anchor[id+2]).applyQuaternion(q);
      low=Math.min(low,v.y);high=Math.max(high,v.y);
      v.x+=x;v.z+=z;
      v.toArray(positions,j);
      cells[k+1]=Math.min(cells[k+1],v.x-.001);
      cells[k+3]=Math.min(cells[k+3],v.z-.001);
      cells[k+4]=Math.max(cells[k+4],v.x+.001);
      cells[k+6]=Math.max(cells[k+6],v.z+.001);
    }
    const shift=y-low-buried*(high-low);
    cells[k+2]=low+shift-.001;
    cells[k+5]=high+shift+.001;
    for(let j=id;j<stop;j+=3){
      const cover=.6+.4*(positions[j+1]-low)/(high-low);
      positions[j+1]+=shift;
      // Relight the previously buried faces using the same diffuse
      // response as the shingle. Preserve each stone's quartz tint.
      v.fromArray(normal,j);
      const old=(.6+.4*(source[j+1]-base)/span)*light(v);
      v.applyQuaternion(q).toArray(normals,j);
      const gain=cover*light(v)/old;
      for(let i=j;i<j+3;i++)colours[i]=tint[i]*gain;
    }
  }
  function light(n){
    return .22+.12*n.y+.35*strength*Math.max(0,n.dot(sun));
  }

  function publish(resample=true){
    if(!dirty.size)return;
    for(const p of dirty){
      if(resample){
        const h=ground(p.x,p.z);
        if(Number.isFinite(h))p.y=h;
      }
      transform(p);
      // A hidden draw may skip the upload for several frames.
      for(const {stream,pending} of streams)if(!pending.has(p)){
        stream.addUpdateRange(p.id,p.stop-p.id);
        pending.add(p);
      }
    }
    dirty.clear();
    for(const {stream} of streams)stream.needsUpdate=true;
    revision++;
  }

  function advance(elapsed){
    for(const p of active){
      // A sub-step cannot skip over a small ridge. Include the slope
      // component of gravity and dissipate speed by Coulomb friction.
      while(p.time+step<=elapsed+1e-9){
        const {x,z}=p,d=Math.max(.035,p.r);
        const sx=(ground(x+d,z)-ground(x-d,z))/(2*d);
        const sz=(ground(x,z+d)-ground(x,z-d))/(2*d);
        const g=gravity/(1+sx*sx+sz*sz);
        const vx=p.vx-g*sx*step,vz=p.vz-g*sz*step;
        const speed=Math.hypot(vx,vz);
        const loss=step*(p.mu*Math.sqrt(gravity*g)+2*speed);
        p.time+=step;
        // Limit the slide on unresolved, persistently steep faces.
        if(!(speed>loss+.012)||p.time>=p.until){
          p.vx=p.vz=0;
          active.delete(p);
          break;
        }
        p.vx=vx*(1-loss/speed);
        p.vz=vz*(1-loss/speed);
        p.x+=p.vx*step;
        p.z+=p.vz*step;
        // Roll about the transverse axis. Some slip remains, especially
        // on smooth rock. Integrate rotation at the same tick as travel.
        const axis=v.set(p.vz,0,-p.vx);
        const angle=axis.length()*step*(.35+.55*p.mu)/Math.max(.009,p.r);
        p.q??=new Quaternion();
        p.q.premultiply(dq.setFromAxisAngle(axis.normalize(),angle)).normalize();
        dirty.add(p);
      }
      locate(p);
    }
  }

  function onLoad(load){
    const {x,z,yaw,roll=.5,force,impulse,elapsed,material,depth=0,vx=0,vz=0}=load;
    if(!(force>0&&impulse>0&&Number.isFinite(x+z+yaw+roll+force+impulse+elapsed+depth+vx+vz)))return;
    ground=load.groundAt??terrain;
    advance(elapsed);
    const a=Math.sin(yaw),b=Math.cos(yaw),i=Math.floor(x/bin),j=Math.floor(z/bin);
    const speed=Math.hypot(vx,vz),mu=friction[material]??friction.loam;
    const phase=load.standing?1:Math.max(0,Math.min(2,Math.floor(3*roll)));
    const area=contactArea(phase,load.wetsuit);
    const length=load.wetsuit?.132:.15,width=load.wetsuit?.049:.058;
    for(let u=i-1;u<=i+1;u++)for(let v=j-1;v<=j+1;v++){
      const bucket=grid.get(key(u,v));
      if(!bucket)continue;
      for(const p of bucket){
        const dx=p.x-x,dz=p.z-z,r=p.r;
        const along=a*dx+b*dz,across=b*dx-a*dz;
        const end=Math.max(0,Math.abs(along)-.65*length)/(.35*length+r);
        const side=across/(width+r),overlap=1-end*end-side*side;
        if(!(overlap>0))continue;
        if(depth>0||load.refresh){
          dirty.add(p);
          changed.add(p);
        }
        if(load.standing||load.refresh||speed<.025||material==='snow')continue;
        const phaseWeight=phase===1?1:Math.max(0,Math.min(1,.5+(phase-1)*along/length));
        // A partly buried oblate chip: density in kg/m³, pressure in
        // Pa, impulse in N s. Only a small fraction of the normal pulse
        // couples into tangential slip. The foot limits launch speed.
        const mass=2650*1.68*r*r*r;
        const share=Math.min(1,Math.PI*r*r/area)*overlap*phaseWeight;
        const release=Math.max(0,1-(6500+11000*mu)*area/force);
        const kick=.0042*impulse*share*release/(mass*(1+depth/r));
        const dv=Math.min(1.9,speed)*kick/(kick+.65);
        if(!(dv>.04)||(!active.has(p)&&active.size>=activeLimit))continue;
        const tx=vx/speed+.58*side*b,tz=vz/speed-.58*side*a;
        const gain=dv/Math.hypot(tx,tz);
        p.vx=p.vx*.48+gain*tx;
        p.vz=p.vz*.48+gain*tz;
        p.mu=mu;
        p.time=active.has(p)?Math.max(p.time,elapsed):elapsed;
        p.until=p.time+.8;
        active.add(p);
        changed.add(p);
        last=p;
      }
    }
  }

  const record=p=>({id:p.id,ox:anchor[p.id],oz:anchor[p.id+2],x:p.x,y:p.y,z:p.z,
    vx:p.vx,vz:p.vz,time:p.time,until:p.until,mu:p.mu,q:p.q?.toArray()});
  function restore(saved,groundAt=terrain,resume){
    ground=groundAt;
    // A restore can also rewind a live view. Reset just the edited
    // shells; their 3D source positions remain in the worker bake.
    for(const p of changed){
      p.x=anchor[p.id];p.y=anchor[p.id+1];p.z=anchor[p.id+2];
      p.vx=p.vz=0;
      p.q=undefined;
      locate(p);
      dirty.add(p);
    }
    active.clear();
    changed.clear();
    last=null;
    for(const state of saved??[]){
      if(!state||typeof state!=='object')continue;
      const p=stones.get(state.id);
      if(!p||anchor[p.id]!==state.ox||anchor[p.id+2]!==state.oz)continue;
      const {x,y,z,vx,vz,time,until,mu}=state;
      if(!Number.isFinite(x+y+z+vx+vz))continue;
      if(state.q&&(!Array.isArray(state.q)||state.q.length!==4||!state.q.every(Number.isFinite)||
        Math.abs(Math.hypot(...state.q)-1)>.0001))continue;
      if(vx||vz){
        if(!Number.isFinite(time+until+mu)||active.size>=activeLimit||until-time>.81||until<time||mu<0||mu>1)continue;
        active.add(p);
      }
      Object.assign(p,{x,y,z,vx,vz,time,until,mu,q:state.q?new Quaternion().fromArray(state.q):undefined});
      // The local animation clock restarts on a later visit. Keep
      // the remaining slide time, not an absolute clock from yesterday.
      if((vx||vz)&&Number.isFinite(resume)){
        p.time=resume;
        p.until=resume+until-time;
      }
      locate(p);
      changed.add(p);
      dirty.add(p);
      last=p;
    }
    publish(false);
  }
  return {
    cells,onLoad,restore,
    get moving(){return active.size>0;},
    update(elapsed){advance(elapsed);publish();},
    snapshot:()=>Array.from(changed,record),
    stats:()=>({count:stones.size,active:active.size,moved:changed.size,revision,
      last:last?{...record(last),radius:last.r}:null}),
  };
}
