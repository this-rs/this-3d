import {DataTexture,LinearFilter,RGFormat,Vector4} from 'three';

// A shared world-aligned field for both meadow draws. Each texel stores
// the horizontal lay of a blade, in two signed components centred on 128.
// A 16 m square covers a running stride history at 16 samples per metre.
const size=256,scale=16,span=size/scale,limit=48;
const clamp=t=>Math.max(0,Math.min(1,t));
const smooth=t=>clamp(t)**2*(3-2*clamp(t));

export function createTrampling(){
  const data=new Uint8Array(2*size*size).fill(128);
  const texture=new DataTexture(data,size,size,RGFormat);
  texture.minFilter=texture.magFilter=LinearFilter;
  texture.needsUpdate=true;
  const chart=new Vector4(0,0,1/span,0);
  const uniforms={soleBend:{value:texture},soleChart:{value:chart}};
  const marks=[];
  let clock=-Infinity,dirty=false,loads=0,peak=0,last,frames=0;
  function onLoad({material,grass=1,x,z,yaw,roll=.5,standing,wetsuit,
    vx=0,vz=0,speed=Math.hypot(vx,vz),force,impulse=0,depth=0,elapsed}){
    if(material!=='grass'&&material!=='loam'||!(force>0))return;
    if(!Number.isFinite(x+z+yaw+roll+vx+vz+speed+force+impulse+depth+elapsed))return;
    const a=Math.sin(yaw),b=Math.cos(yaw),travel=Math.hypot(vx,vz);
    // The print follows the shoe. The grass folds with actual travel,
    // including side steps and walking backwards, even if yaw is fixed.
    const dx=travel>.04?vx/travel:a,dz=travel>.04?vz/travel:b;
    const run=clamp(speed/4.6),load=1-Math.exp(-force/610);
    const press=clamp(.65*load+.22*clamp(impulse/160)+.13*clamp(depth/.012));
    const strength=clamp(.14+press+.23*run)*(material==='grass'?1:.43+.42*clamp(grass));
    const length=wetsuit?.132:.15;
    const shift=standing?0:length*(clamp(roll)-.5)*1.84;
    const hold=standing?1.1:.13+.12*load;
    const duration=.62+1.86*press+.51*run;
    const mark={x:x+a*shift,z:z+b*shift,a,b,dx,dz,strength,hold,duration,elapsed,
      half:standing?.68*length:.32*length,width:wetsuit?.048:.06};
    if(marks.length>=limit)marks.shift();
    marks.push(mark);
    loads++;
    dirty=true;
    last=mark;
    if(standing){
      mark.held=true;
      return {holdUntil(time){mark.elapsed=time;}};
    }

  }

  function paint(mark,now){
    const {x,z,a,b,dx,dz,strength,hold,duration,elapsed,half,width}=mark;
    const age=now-elapsed;
    const gain=strength*(1-smooth((age-hold)/duration));
    const u=(x-chart.x)*scale-.5,v=(z-chart.y)*scale-.5;
    // The sole core flattens stalks. Blades rooted just beyond its
    // perimeter also bend as the shoe brushes through their upper half.
    const radius=Math.ceil((half+width+.17)*scale);
    const left=Math.max(0,Math.ceil(u-radius)),right=Math.min(size-1,Math.floor(u+radius));
    const top=Math.max(0,Math.ceil(v-radius)),bottom=Math.min(size-1,Math.floor(v+radius));
    for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){
      const px=(i-u)/scale,pz=(j-v)/scale;
      const along=Math.max(0,Math.abs(px*a+pz*b)-half),side=px*b-pz*a;
      const r=Math.sqrt(along*along+side*side);
      const bend=gain*(1-smooth((r-width)/.17));
      if(bend<.004)continue;
      const k=2*(i+j*size);
      // Adjacent heel and toe pulses overlap. Keep the stronger one
      // rather than adding three copies of the walker's weight.
      if((data[k]-128)**2+(data[k+1]-128)**2>(bend*127)**2)continue;
      data[k]=128+Math.round(127*bend*dx);
      data[k+1]=128+Math.round(127*bend*dz);
      peak=Math.max(peak,bend);
    }
  }

  let relaxing=false;
  function update(elapsed){
    if(!Number.isFinite(elapsed)||elapsed===clock&&!dirty)return;
    if(!dirty&&!relaxing&&marks.every(m=>m.elapsed===elapsed))return;
    clock=elapsed;
    relaxing=false;
    dirty=false;
    peak=0;
    let count=0,xmin=Infinity,xmax=-Infinity,zmin=Infinity,zmax=-Infinity;
    for(const mark of marks){
      const age=elapsed-mark.elapsed;
      if(age<-.001||age>=mark.hold+mark.duration)continue;
      if(!mark.held||age>.001)relaxing=true;
      marks[count++]=mark;
      xmin=Math.min(xmin,mark.x);xmax=Math.max(xmax,mark.x);
      zmin=Math.min(zmin,mark.z);zmax=Math.max(zmax,mark.z);
    }
    marks.length=count;
    if(!count){chart.w=0;return;}
    // Snap to the texel lattice so recentering cannot move a print.
    const newest=marks[count-1],room=span/2-.5;
    const centre=(mid,p)=>Math.round(scale*Math.max(p-room,Math.min(p+room,mid)))/scale;
    chart.set(centre((xmin+xmax)/2,newest.x)-span/2,centre((zmin+zmax)/2,newest.z)-span/2,1/span,1);
    data.fill(128);
    for(const mark of marks)paint(mark,elapsed);
    texture.needsUpdate=true;
    frames++;
  }
  function stats(){
    return {active:marks.length,loads,peak,frames,last:last&&{...last}};
  }
  return {onLoad,update,stats,uniforms,get relaxing(){return relaxing;},dispose:()=>texture.dispose()};
}
