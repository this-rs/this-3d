// What has come down from the trees and lies under them, metre by metre:
// how much there is of beech leaves, and of needles. Each tree lets fall
// as much as it bears, around it and a little beyond its crown.
export const side=1024;
const beech=1;

// `stands`: records of the forest, sixteen numbers a tree.
export function bakeFloor(...stands){
  const sum=[new Float32Array(side*side),new Float32Array(side*side)];
  for(const data of stands)if(data)for(let t=0;t<data.length;t+=16){
    const x=data[t]+side/2,z=data[t+2]+side/2,h=data[t+3],broad=Math.round(.5*data[t+11])===beech;
    const r=1.1+h*Math.sqrt(data[t+8])*(broad?.27:.15),most=(broad?1.15:1.0)*Math.min(1,h/9),out=sum[broad?0:1];
    // A wind takes leaves much further than needles.
    const far=r*(broad?1.75:1.35);
    for(let j=Math.max(0,Math.ceil(z-far-.5));j<Math.min(side,z+far-.5);j++)for(let i=Math.max(0,Math.ceil(x-far-.5));i<Math.min(side,x+far-.5);i++){
      const d2=((i+.5-x)**2+(j+.5-z)**2)/(far*far);
      if(d2<1)out[j*side+i]+=most*(1-d2)**2;
    }
  }
  const floor=new Uint8Array(2*side*side);
  for(let k=0;k<side*side;k++)for(let c=0;c<2;c++)floor[2*k+c]=255*(1-Math.exp(-1.5*sum[c][k]));
  return floor;
}
