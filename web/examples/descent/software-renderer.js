import {radius as RADIUS,cloudFloor} from './site.js';
import {projectSurface} from './software-surface.js';
import {groundRenderer} from './software-ground.js';
import {createCloudField} from './software-clouds.js';

import {cloudCeiling} from './weather.js';
const roofSquared=(RADIUS+cloudCeiling)**2;

// A quadrant keeps its visibility buffer when only weather advances.
// As with the GPU sky pass, one integration feeds a 2x2 footprint unless
// an elevated surface clips the column. Never reuse a previous viewpoint.
export function softwareRenderer(){
  const clouds=createCloudField(),sample=new Float64Array(4),tiles=[];
  const ground=groundRenderer(clouds);
  return function render(view,id,output){
    const {width:w,height:h,focal,reference=focal,floor,basis,time}=view;
    if(view.ground&&view.groundWeight===1)return ground(view,id,output);
    // At planetary scale the observer's eclipse is not global.
    clouds.setTime(time,view.solar,floor<130000?view.sky:undefined);
    let tile=tiles[id];
    if(!tile||tile.width!==w||tile.height!==h||tile.focal!==focal||
       tile.reference!==view.reference||tile.floor!==floor||basis.some((v,i)=>v!==tile.basis[i])||
       tile.sky?.phase!==view.sky?.phase||view.solar?.some((v,i)=>v!==tile.solar?.[i])){
      tile=tiles[id]={...view,...projectSurface(view,id)};
    }
    const {depths,rgb,rays,ox,oy,oz}=tile;
    // A one-sample apron crosses both optical axes. Sample the shared
    // ray in double precision, independently of the worker partition.
    const cw=(w>>1)+2,ch=(h>>1)+2;
    const sky=tile.air??=new Float32Array(4*cw*ch);
    const sx=(id&1?1:-1)/focal,sy=(id&2?1:-1)/focal;
    const q=RADIUS+floor,base=(RADIUS+cloudFloor)**2;
    if(floor>=cloudFloor){
      for(let j=0;j<ch;j++){
        const v=sy*(2*j-1);
        for(let i=0;i<cw;i++){
          const p=4*(j*cw+i),u=sx*(2*i-1);
          // Skip only points outside the true limb of the cloud shell.
          const k=1/Math.sqrt(1+u*u+v*v);
          if(q*q*(1-k*k)>roofSquared){
            sky[p]=sky[p+1]=sky[p+2]=0;sky[p+3]=1;
            continue;
          }
          const x=u*basis[0]-basis[3]+v*basis[6];
          const y=u*basis[1]-basis[4]+v*basis[7];
          const z=u*basis[2]-basis[5]+v*basis[8];
          clouds.trace(ox,oy,oz,x*k,y*k,z*k,Infinity,2/focal,sample);
          sky[p]=sample[0];sky[p+1]=sample[1];sky[p+2]=sample[2];sky[p+3]=sample[3];
        }
      }
    }
    const size=w*h*4;
    const image=output?.byteLength===size?new Uint8ClampedArray(output):new Uint8ClampedArray(size);
    for(let j=0;j<h;j++){
      const y0=((j>>1)+1)*cw,y1=y0+((j&1)?cw:-cw);
      const row=(id&2?j:h-1-j)*w;
      for(let i=0;i<w;i++){
        const p=j*w+i,k=3*p,d=depths[p],offset=4*(row+(id&1?i:w-1-i));
        if(d>0&&floor>=cloudFloor){
          // Radial height of the hit in the spherical scene.
          const depth=d/Math.sqrt(1+((i+.5)**2+(j+.5)**2)/(focal*focal));
          if(Number.isFinite(d)&&q*q-2*q*depth+d*d>base){
            clouds.trace(ox,oy,oz,rays[k],rays[k+1],rays[k+2],d,1/focal,sample);
          }else{
            const x0=(i>>1)+1,x1=x0+((i&1)?1:-1);
            const a=(x0+y0)*4,b=(x1+y0)*4,c=(x0+y1)*4,e=(x1+y1)*4;
            for(let s=0;s<4;s++)sample[s]=(9*sky[a+s]+3*(sky[b+s]+sky[c+s])+sky[e+s])*.0625;
          }
          image[offset]=rgb[k]*sample[3]+sample[0];
          image[offset+1]=rgb[k+1]*sample[3]+sample[1];
          image[offset+2]=rgb[k+2]*sample[3]+sample[2];
        }else{
          image[offset]=rgb[k];image[offset+1]=rgb[k+1];image[offset+2]=rgb[k+2];
        }
        image[offset+3]=255;
      }
    }
    // Cross-fade only the short overlap in which the two projections
    // coincide. Both passes use the same physical site, pose and clock.
    if(view.ground){
      const pixels=new Uint8ClampedArray(ground(view,id));
      for(let i=0;i<size;i++)image[i]+=(pixels[i]-image[i])*view.groundWeight;
    }
    return image.buffer;
  };
}
