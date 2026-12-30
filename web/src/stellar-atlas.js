import {stars,planets,equatorialFrame} from './celestial.js';

// Bin *directions* on a cube, never rasterised points. Only the small
// list for the current ray needs a point spread function. Duplicate
// neighbours across cell and face boundaries so moving the eye does
// not change the flux at seams. Coordinates stay full precision for 16×.
export const side=48,atlasWidth=256;
const clamp=i=>Math.max(0,Math.min(side-1,i));
const bin=q=>clamp(Math.floor((q+1)*side*.5));
const key=(face,x,y)=>face*side*side+y*side+x;
const flux=magnitude=>Math.min(5,1.08*10**(-.3*magnitude));

export function directionCell(x,y,z){
  const a=Math.abs(x),b=Math.abs(y),c=Math.abs(z);
  if(a>=b&&a>=c)return key(x<0?1:0,bin(y/a),bin(z/a));
  if(b>=c)return key(y<0?3:2,bin(z/b),bin(x/b));
  return key(z<0?5:4,bin(x/c),bin(y/c));
}

let atlas;
export function stellarAtlas(){
  if(atlas)return atlas;
  const cells=Array.from({length:6*side*side},()=>[]);
  for(const star of stars){
    const d=star.direction;
    for(let i=0;i<3;i++){
      const n=Math.abs(d[i]);
      if(n<.55)continue;
      const u=d[(i+1)%3]/n,v=d[(i+2)%3]/n,face=2*i+Number(d[i]<0);
      // The PSF cuts off at 0.0105 rad. Projection can magnify a
      // separation by up to 2.5 at the corner of a cube face.
      const pad=.028;
      if(Math.max(Math.abs(u),Math.abs(v))>1+pad)continue;
      for(let y=bin(v-pad);y<=bin(v+pad);y++)
        for(let x=bin(u-pad);x<=bin(u+pad);x++)cells[key(face,x,y)].push(star);
    }
  }
  const slots=cells.reduce((n,cell)=>n+cell.length,cells.length);
  const height=Math.ceil(slots/atlasWidth),data=new Float32Array(height*atlasWidth*4);
  let next=cells.length;
  for(let i=0;i<cells.length;i++){
    const cell=cells[i];
    data[i*4]=next;
    data[i*4+1]=cell.length;
    for(const {direction,color,magnitude} of cell){
      // Three square-root encoded bytes are an exact integer in float32.
      const byte=x=>Math.round(255*Math.sqrt(Math.min(1,Math.max(0,x*flux(magnitude)/5))));
      data.set(direction,next*4);
      data[4*next+3]=byte(color[0])+256*byte(color[1])+65536*byte(color[2]);
      next++;
    }
  }
  return atlas={width:atlasWidth,height,data};
}

export function nightFrame(day,hour,basis,solar){
  const frame=equatorialFrame(day,hour,basis,solar);
  const bodies=planets(day,hour).map(body=>{
    const [x,y,z]=body.direction;
    const direction=[0,1,2].map(i=>frame[i]*x+frame[i+3]*y+frame[i+6]*z);
    const energy=flux(body.magnitude);
    return {...body,direction,energy};
  });
  return {frame,bodies};
}
