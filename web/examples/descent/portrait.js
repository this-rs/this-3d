import {distant,detailed,portrait} from './portrait-mesh.js';
import {finish} from './hiker-surface.js';

// Same identity at all distances. The packer stores coordinates relative to
// 1.6 m, square roots of linear colour, roughness and the two lids' combined
// blink. Put the face in the same indexed draw as the clothes and cap.
export function fitPortrait(suit,close,near){
  const raw=atob(near?portrait:close?detailed:distant),bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const data=new DataView(bytes.buffer);
  const eyes=data.getUint16(0,true),count=data.getUint16(2,true);
  const base=suit.count;
  const colour=k=>(bytes[k]/255)**2;
  for(let i=0;i<count;i++){
    const j=i*17+4;
    const x=data.getInt16(j,true)/50000,y=1.6+data.getInt16(j+2,true)/50000,z=data.getInt16(j+4,true)/50000;
    suit.vertex(x,y,z,colour(j+6),colour(j+7),colour(j+8),bytes[j+9]/255,i<eyes?finish.skin:finish.smooth,bytes[j+16]);
  }
  for(let j=count*17+4;j<bytes.length;j+=2)suit.index(base+data.getUint16(j,true));
  return g=>{
    // Fingers are articulated only on the swimmer. Reuse that channel
    // on land so this costs no additional shader attribute or draw.
    const {rig,position,normal,digits}=g.attributes;
    for(let i=base;i<base+count;i++){
      const j=(i-base)*17+4;
      digits.setXYZ(i,data.getInt8(j+10)/10000,data.getInt8(j+11)/10000,data.getInt8(j+12)/10000);
      normal.setXYZ(i,data.getInt8(j+13)/127,data.getInt8(j+14)/127,data.getInt8(j+15)/127);
      const y=position.getY(i);
      if(y<1.56)rig.setXYZ(i,1,2,Math.max(0,(y-1.54)/.02));
    }
  };
}
