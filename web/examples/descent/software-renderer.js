import {radius as RADIUS,cloudFloor} from './site.js';
import {projectSurface} from './software-surface.js';
import {groundRenderer} from './software-ground.js';
import {createCloudField} from './software-clouds.js';
import {initialSun} from './software-light.js';
import {broadMoon,lunarSlope} from './water-moon.js';
import {smooth} from '../../presentation/planet-rings.js';

import {cloudCeiling} from './weather.js';
const roofSquared=(RADIUS+cloudCeiling)**2;

// A quadrant keeps its visibility buffer when only weather advances.
// As with the GPU sky pass, one integration feeds a 2x2 footprint unless
// an elevated surface clips the column. Never reuse a previous viewpoint.
export function softwareRenderer(){
  const clouds=createCloudField(),sample=new Float64Array(4),moon=new Float64Array(3),tiles=[];
  const ground=groundRenderer(clouds);
  return function render(view,id,output){
    const {width:w,height:h,focal,reference=focal,floor,basis,time,lunarSea,solar=initialSun}=view;
    clouds.setSeaTime(view.waveTime??0,time);
    if(view.ground&&view.groundWeight===1)return ground(view,id,output);
    // At planetary scale the observer's eclipse is not global.
    clouds.setTime(time,solar,floor<130000?view.sky:undefined);
    let tile=tiles[id];
    if(!tile||tile.width!==w||tile.height!==h||tile.focal!==focal||
       tile.reference!==view.reference||tile.floor!==floor||basis.some((v,i)=>v!==tile.basis[i])||
       tile.sky?.phase!==view.sky?.phase||tile.lunarSea?.power!==lunarSea?.power||
       solar.some((v,i)=>v!==tile.solar[i])){
      tile=tiles[id]={...view,solar,...projectSurface(view,id)};
    }
    const {depths,rgb,rays,ox,oy,oz,water}=tile;
    const integrated=smooth((floor-1300)/4100),skyWeight=smooth((floor-3100)/7700);
    let transmission=1;
    const position=lunarSea?.positionKm;
    if(water&&skyWeight<1){
      // Start the incoming ray on the sea. Starting at the eye lets
      // the moonlight through as soon as the eye enters the cloud.
      const x=RADIUS*basis[3],y=RADIUS*basis[4],z=RADIUS*basis[5];
      const a=position[0]-.001*x,b=position[1]-.001*y,c=position[2]-.001*z;
      const k=1/Math.hypot(a,b,c);
      if(a*x+b*y+c*z>0){
        clouds.trace(x,y,z,a*k,b*k,c*k,Infinity,.001,sample);
        transmission=sample[3];
      }else transmission=0;
    }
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
        let r=rgb[k],g=rgb[k+1],b=rgb[k+2];
        const air=d>0&&floor>=cloudFloor;
        if(air){
          // Radial height of the hit in the spherical scene.
          const depth=d/Math.sqrt(1+((i+.5)**2+(j+.5)**2)/(focal*focal));
          if(Number.isFinite(d)&&q*q-2*q*depth+d*d>base){
            clouds.trace(ox,oy,oz,rays[k],rays[k+1],rays[k+2],d,1/focal,sample);
          }else{
            const x0=(i>>1)+1,x1=x0+((i&1)?1:-1);
            const a=(x0+y0)*4,b=(x1+y0)*4,c=(x0+y1)*4,e=(x1+y1)*4;
            for(let s=0;s<4;s++)sample[s]=(9*sky[a+s]+3*(sky[b+s]+sky[c+s])+sky[e+s])*.0625;
          }
        }
        if(water?.[p]&&Number.isFinite(d)&&(!air||sample[3]>0)){
          const dx=rays[k],dy=rays[k+1],dz=rays[k+2];
          const x=(ox+d*dx)/RADIUS,y=(oy+d*dy)/RADIUS,z=(oz+d*dz)/RADIUS;
          const nv=-(x*dx+y*dy+z*dz);
          if(nv>0&&x*solar[0]+y*solar[1]+z*solar[2]<.025&&
              x*position[0]+y*position[1]+z*position[2]>.001*RADIUS){
            const span=d/(focal*nv);
            const local=integrated<1?lunarSlope(lunarSea.wind,span):0;
            const far=integrated>0?.012+lunarSea.wind*clouds.waterSlope(x,y,z,span):0;
            if(broadMoon(moon,lunarSea,solar,x,y,z,dx,dy,dz,local+integrated*(far-local))){
              const incoming=air?transmission+skyWeight*(sample[3]-transmission):transmission;
              const gain=255*water[p]*incoming*Math.max(0,1-1.13*(1-nv**.32));
              r=Math.sqrt(r*r+gain*moon[0]);
              g=Math.sqrt(g*g+gain*moon[1]);
              b=Math.sqrt(b*b+gain*moon[2]);
            }
          }
        }
        image[offset]=air?r*sample[3]+sample[0]:r;
        image[offset+1]=air?g*sample[3]+sample[1]:g;
        image[offset+2]=air?b*sample[3]+sample[2]:b;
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
