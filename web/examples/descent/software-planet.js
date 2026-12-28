import {snowlineLift} from './biome.js';
import {globalHeight} from './world.js';
import {radius} from './site.js';
import {smooth} from '../../presentation/planet-rings.js';

// Integrate the *coverage* of each material before filtering. The same
// shore, granite and snow samples follow the planet through every pose.
// Four staggered subcells per texel, stored as two premultiplied channels.
// Longitude wraps and the zonal average converges at both poles.
export function bakePlanet(width=1536){
  const n=width/2,data=new Uint8ClampedArray(width*width);
  const a=Math.PI/n;
  for(let j=0;j<n;j++){
    for(let i=0;i<width;i++){
      let land=0,light=0;
      for(let k=0;k<4;k++){
        const lon=a*(i+(k+.5)*.25)-Math.PI;
        const lat=a*(j+(((k*3+1)&3)+.5)*.25)-Math.PI/2;
        const z=Math.sin(lat),c=Math.cos(lat),x=c*Math.sin(lon),y=c*Math.cos(lon);
        const h=globalHeight(x,y,z,'orbit');
        const cover=smooth((h+90)/180);
        const pole=smooth(((.32*x+.33*y-z)*.908-.63)/.26);
        const snow=Math.max(pole,smooth((h-770-snowlineLift(x,y,z))/420));
        land+=cover;
        light+=cover*(.24*smooth((h-250)/460)*(1-snow)+snow);
      }
      const p=2*(j*width+i);
      data[p]=land*63.75;
      data[p+1]=light*63.75;
    }
  }
  return data;
}

function mip(prev,width){
  const half=width>>1,data=new Uint8ClampedArray(half*half);
  for(let j=0;j<half/2;j++)for(let i=0;i<half;i++){
    const t=2*(j*half+i),b=4*(j*width+i),c=b+2*width;
    for(let k=0;k<2;k++)data[t+k]=(prev[b+k]+prev[b+k+2]+prev[c+k]+prev[c+k+2])*.25;
  }
  return data;
}
function pair(map,u,v,out,weight){
  const {pixels,width}=map;
  const x=u*width-.5,y=Math.max(0,Math.min(width/2-1,v*width/2-.5));
  const i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j;
  const p=2*(j*width+(i<0?width-1:i)),q=i===-1||i===width-1?p-2*(width-1):p+2;
  const row=j===width/2-1?0:width*2;
  const pole=Math.max(0,1-width*Math.min(v,1-v)),base=v>.5?2:0;
  for(let k=0;k<2;k++){
    const lo=pixels[p+k]+a*(pixels[q+k]-pixels[p+k]);
    const hi=pixels[p+row+k]+a*(pixels[q+row+k]-pixels[p+row+k]);
    const value=lo+b*(hi-lo);
    out[k]+=(value+pole*(map.poles[base+k]-value))*weight;
  }
}

export function planetarySampler(bytes){
  const size=Math.sqrt(bytes.length),levels=[{pixels:bytes,width:size}];
  for(let width=size;width>=16&&width%4===0;width>>=1){
    levels.push({pixels:mip(levels.at(-1).pixels,width),width:width>>1});
  }
  // All longitudes meet at each pole. Average the limiting row once
  // per level, and use it as the endpoint of the final half texel.
  for(const level of levels){
    const {width,pixels}=level;
    level.poles=new Float64Array(4);
    for(let i=0;i<2*width;i++){
      level.poles[i&1]+=pixels[i]/width;
      level.poles[2+(i&1)]+=pixels[pixels.length-2*width+i]/width;
    }
  }
  const scale=size/(2*Math.PI*radius);
  return (x,y,z,metres,out)=>{
    const u=.5+Math.atan2(x,y)/(2*Math.PI),v=.5+Math.asin(Math.max(-1,Math.min(1,z)))/Math.PI;
    const footprint=metres*scale/Math.sqrt(Math.max(.02,1-z*z));
    const lod=Math.min(levels.length-1,footprint>1?Math.log2(footprint):0);
    const i=Math.floor(lod),fraction=lod-i;
    out[0]=out[1]=0;
    pair(levels[i],u,v,out,(1-fraction)/255);
    if(fraction>0)pair(levels[i+1],u,v,out,fraction/255);
  };
}
