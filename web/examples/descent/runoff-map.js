import {DataTexture,LinearFilter,Vector4} from 'three';
import {localCatchment} from './catchment.js';
import {rillSurvey,rillScale,rillWidth,rillHeight} from './rills.js';
import {smooth} from '../../presentation/planet-rings.js';

// One texture for the previous and current solver ticks. Store logarithmic
// depths (m -> mm), and signed velocities in 4 mm/s increments. No extra
// sampler or particle field per tick. The chart stays fixed on a pan.
const byte=x=>Math.min(255,Math.max(0,Math.round(x)));
export function createRunoffMap(height,column,relief){
  const basin=localCatchment(height,column);
  const {size,span,centerZ,depth,velocityX,velocityZ,ice}=basin;
  // Place the two metre-scale charts side by side above the static
  // survey. No additional sampler on the already full littoral pass.
  const width=relief?rillWidth:size,rows=relief?size+rillHeight:2*size;
  const pixels=new Uint8Array(4*width*rows);
  const texture=new DataTexture(pixels,width,rows);
  let survey;
  function bake(){
    survey=rillSurvey(basin,relief);
    for(let i=0,j=4*width*size;i<survey.flow.length;i++,j+=4){
      pixels[j]=byte(42*Math.log2(1+survey.flow[i]));
      pixels[j+1]=byte(42*Math.log2(1+survey.pool[i]));
    }
  }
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
      if(relief&&!survey&&basin.wet)bake();
      for(let row=0;row<size;row++){
        const start=4*row*width,end=start+4*size;
        const latter=start+4*(relief?size:depth.length);
        if(!reset)pixels.copyWithin(start,latter,latter+4*size);
        for(let i=row*size,j=latter;i<(row+1)*size;i++){
          pixels[j++]=byte(28*Math.log2(1+1000*depth[i]));
          pixels[j++]=byte(128+250*velocityX[i]);
          pixels[j++]=byte(128+250*velocityZ[i]);
          pixels[j++]=byte(28*Math.log2(1+1000*ice[i]));
        }
        if(reset)pixels.copyWithin(start,latter,latter+end-start);
      }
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
  function depthAt(x,z,outside=0){
    const mean=sample(depth,x,z,outside);
    if(!survey||mean<=.00016)return mean;
    const a=x*rillScale+rillWidth/2-.5,b=(z-centerZ)*rillScale+rillHeight/2-.5;
    const edge=Math.min(a,b,rillWidth-1-a,rillHeight-1-b);
    if(edge<=0)return mean;
    const i=Math.floor(a),j=Math.floor(b),k=i+j*rillWidth;
    const u=a-i,v=b-j;
    const weight=f=>(1-v)*(f[k]*(1-u)+f[k+1]*u)+v*(f[k+rillWidth]*(1-u)+f[k+rillWidth+1]*u);
    const speed=Math.hypot(sample(velocityX,x,z,0),sample(velocityZ,x,z,0));
    const mobile=smooth((speed-.002)/.028);
    const concentration=weight(survey.flow)*mobile+weight(survey.pool)*(1-mobile);
    return mean+(mean-.00016)*(concentration-1)*smooth(edge/rillScale);
  }
  const iceAt=(x,z,outside=0)=>sample(ice,x,z,outside);
  return {basin,update,depthAt,iceAt,uniforms:{flowMap:{value:texture},flowTime:{value:clock}},
    restore(){texture.needsUpdate=true;},dispose(){texture.dispose();}};
}
