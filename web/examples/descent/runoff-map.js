import {DataTexture,LinearFilter,Vector4} from 'three';
import {localCatchment} from './catchment.js';

// One texture for the previous and current solver ticks. Store logarithmic
// depths (m -> mm), and signed velocities in 4 mm/s increments. No extra
// sampler or particle field per tick. The chart stays fixed on a pan.
const byte=x=>Math.min(255,Math.max(0,Math.round(x)));
export function createRunoffMap(height,column){
  const basin=localCatchment(height,column);
  const {size,span,centerZ,depth,velocityX,velocityZ,ice}=basin;
  const slice=4*depth.length,pixels=new Uint8Array(2*slice);
  const texture=new DataTexture(pixels,size,2*size);
  texture.minFilter=texture.magFilter=LinearFilter;
  const clock=new Vector4(centerZ,1/span,0,1);
  let t,last,surface=false;
  function update(time,sunY,clearance,seconds){
    clock.z=seconds;
    if(clearance>=300){clock.w=-1;return;}
    if(basin.update(time,sunY,clearance>20)){
      const visible=basin.wet||basin.ledger().ice>0;
      if(!visible&&!surface){clock.w=-1;t=undefined;last=time;return;}
      surface=visible;
      const reset=t===undefined||last===undefined||time<last||time-last>4;
      if(!reset)pixels.copyWithin(0,slice);
      for(let i=0,j=slice;i<depth.length;i++){
        pixels[j++]=byte(28*Math.log2(1+1000*depth[i]));
        pixels[j++]=byte(128+250*velocityX[i]);
        pixels[j++]=byte(128+250*velocityZ[i]);
        pixels[j++]=byte(28*Math.log2(1+1000*ice[i]));
      }
      if(reset)pixels.copyWithin(0,slice);
      texture.needsUpdate=true;
      t=time;
    }
    last=time;
    clock.w=t===undefined?-1:Math.min(1,Math.max(0,(time-t)/2));
    if(!surface&&clock.w===1){t=undefined;clock.w=-1;}
  }
  function sample(field,x,z,outside){
    const u=x/span,v=(z-centerZ)/span;
    const edge=Math.max(Math.abs(u),Math.abs(v));
    if(edge>=.48)return outside;
    const a=(u+.5)*size-.5,b=(v+.5)*size-.5;
    const i=Math.floor(a),j=Math.floor(b),k=i+j*size;
    const dx=a-i,dz=b-j;
    const w=Math.min(1,(.48-edge)/.06);
    const h=(1-dz)*(field[k]*(1-dx)+field[k+1]*dx)+
      dz*(field[k+size]*(1-dx)+field[k+size+1]*dx);
    return outside+w*w*(3-2*w)*(h-outside);
  }
  const depthAt=(x,z,outside=0)=>sample(depth,x,z,outside);
  const iceAt=(x,z,outside=0)=>sample(ice,x,z,outside);
  return {basin,update,depthAt,iceAt,uniforms:{flowMap:{value:texture},flowTime:{value:clock}},
    restore(){texture.needsUpdate=true;},dispose(){texture.dispose();}};
}
