// Interactive fallback for browsers that cannot create a WebGL context.
// Split at the optical axis. Under a nadir projection, raising a vertex
// moves it radially outwards, never into another quadrant. Each worker
// can therefore rasterise its own mesh and depth buffer without seams.
import {bakePlanet,planetarySampler} from './software-planet.js';
import {drawDiscs,highlight,initialSun} from './software-light.js';
import {snowlineLift} from './biome.js';
import {globalHeight} from './world.js';
import {radius as R} from './site.js';
import {cloudCeiling} from './weather.js';
import {smooth} from '../../presentation/planet-rings.js';

const clamp=x=>Math.max(0,Math.min(1,x));
const mix=(a,b,t)=>a+(b-a)*t;

let filter;
export function installPlanet(bytes){
  filter=planetarySampler(bytes);
}

// Geographic colour at distance. Use fractional land and snow, not a
// binary comparison against a single, subpixel river or mountain sample.
function orbital(x,y,z,t,u,v,light,rgb,k,weights,amount){
  const sun=x*light[5]+y*light[6]+z*light[7];
  const L=Math.sqrt(1+u*u+v*v);
  const incidence=clamp((light[3]-t*L*L)/(R*L));
  const footprint=t/light[4]/Math.sqrt(Math.max(.02,incidence));
  filter(x,y,z,footprint,weights);
  const land=weights[0],snow=weights[1],dry=land-snow;
  const wet=clamp(.65-z*z+.27*x*y),lit=.66+.63*clamp(sun);
  const half=clamp((sun+incidence)/Math.sqrt(2+2*(-u*light[0]-v*light[2]+light[1])/L+1e-8));
  const glitter=85*half**110;
  const air=.055+.68*(1-incidence)**3;
  const sky=smooth((sun+.21)/.89),gain=.14+.86*smooth((sun+.16)/.43);
  let r=((119-49*wet)*dry+222*snow)*lit+(11+glitter)*(1-land);
  let g=((124-16*wet)*dry+231*snow)*lit+(43+glitter*.94)*(1-land);
  let b=((66-9*wet)*dry+243*snow)*lit+(78+glitter*.87)*(1-land);
  const shoulder=highlight(Math.max(r*gain,g*(gain+.025),b*(gain+.085)+7));
  r*=shoulder;g*=shoulder;b*=shoulder;
  rgb[k]=mix(rgb[k],mix(r*gain,49*sky+12,air),amount);
  rgb[k+1]=mix(rgb[k+1],mix(g*(gain+.025),128*sky+18,air),amount);
  rgb[k+2]=mix(rgb[k+2],mix(b*(gain+.085)+7,237*sky+33,air),amount);
  return 1-land;
}

// For a point on the ocean sphere, solve (R+H-t)^2 + t^2*r2=R^2.
// t is optical-axis depth. Rationalisation keeps metres near the lake.
function depth(H,r2){
  const k=H*(2*R+H),d=R*R-k*r2;
  return d<0?Infinity:k/(R+H+Math.sqrt(d));
}
function surface(h,dx,dz,x,y,z,pitch,u,v,light,out,k){
  const sun=x*light[5]+y*light[6]+z*light[7];
  const day=smooth((sun+.16)/.43);
  const sky=smooth((sun+.21)/.89);
  // dot(sphere normal, direction to eye) in the camera frame.
  const length2=1+u*u+v*v;
  const incidence=clamp((light[3]-pitch*light[4]*length2)/(R*Math.sqrt(length2)));
  const rim=(1-incidence)**3;
  const polar=smooth(((.32*x+.33*y-z)*.908-.63)/.26);
  const altitudeHaze=smooth((pitch-80)/13000);
  let r,g,b;
  if(h<=0){
    const shelf=Math.exp(Math.max(-14,h/(69+altitudeHaze*105)));
    const shallow=smooth(1+h/34);
    const half=clamp((sun+incidence)/Math.sqrt(2+2*(-u*light[0]-v*light[2]+light[1])/Math.sqrt(length2)+1e-8));
    const glitter=115*half**110;
    r=9+9*shelf+52*shallow+glitter;
    g=41+61*shelf+47*shallow+.94*glitter;
    b=75+42*shelf+15*shallow+.87*glitter;
  }else{
    const norm=1/Math.sqrt(1+dx*dx+dz*dz);
    const diffuse=clamp((sun-dx*light[0]-dz*light[2])*norm);
    const glacial=smooth((h-770-snowlineLift(x,y,z)+115*norm-135*diffuse)/(265+Math.min(260,pitch*.023)));
    const snow=Math.max(polar,glacial)*smooth((norm-.49)/.38);
    const rock=Math.max(smooth((h-390)/410),smooth((1-norm)*4.5));
    const sand=1-smooth(h/26);
    const wet=clamp(.65-z*z+.27*x*y);
    // A snowfield facing the sun still has shaded gullies. Use the
    // resolved slope for light and soften peaks before any RGB8 store.
    const sunlit=.51+.73*diffuse+.145*norm;
    const mineral=116+20*wet;
    r=mix(mix(121-56*wet+sand*57,mineral,rock),228,snow)*sunlit;
    g=mix(mix(120-20*wet+sand*45,mineral*.942,rock),233,snow)*sunlit;
    b=mix(mix(63-10*wet+sand*42,mineral*.898,rock),246,snow)*sunlit;
  }
  // Diffuse skylight on the night side keeps the relief legible.
  const air=clamp(.045*altitudeHaze+.58*rim);
  const gain=.19+.81*day;
  const shoulder=highlight(Math.max(r*gain,g*(gain+.025),b*(gain+.085)+7));
  out[k]=mix(r*gain*shoulder,49*sky+12,air);
  out[k+1]=mix(g*(gain+.025)*shoulder,128*sky+18,air);
  out[k+2]=mix((b*(gain+.085)+7)*shoulder,237*sky+33,air);
}

// Perspective-correct interpolation of RGB and axial depth. With the
// samples centred on half pixels, shared edges have no uncovered slots.
function triangle(P,a,b,c,width,height,rgb,depths,water){
  const ax=P[a],ay=P[a+1],bx=P[b],by=P[b+1],cx=P[c],cy=P[c+1];
  const left=Math.max(0,Math.ceil(Math.min(ax,bx,cx)-.5));
  const top=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5));
  const right=Math.min(width-1,Math.floor(Math.max(ax,bx,cx)-.5));
  const bottom=Math.min(height-1,Math.floor(Math.max(ay,by,cy)-.5));
  if(left>right||top>bottom)return;
  const determinant=(bx-ax)*(cy-ay)-(cx-ax)*(by-ay);
  if(Math.abs(determinant)<1e-10)return;
  const dx=(cy-ay)/determinant,dy=(ax-cx)/determinant;
  const ex=(ay-by)/determinant,ey=(bx-ax)/determinant;
  for(let y=top;y<=bottom;y++){
    let u=(left+.5-ax)*dx+(y+.5-ay)*dy;
    let v=(left+.5-ax)*ex+(y+.5-ay)*ey;
    for(let x=left;x<=right;x++,u+=dx,v+=ex){
      if(u<-.00001||v<-.00001||u+v>1.00001)continue;
      const i=y*width+x;
      const A=(1-u-v)*P[a+2],B=u*P[b+2],C=v*P[c+2],z=1/(A+B+C);
      if(z>=depths[i])continue;
      depths[i]=z;
      for(let j=0;j<3;j++)rgb[3*i+j]=(P[a+3+j]*A+P[b+3+j]*B+P[c+3+j]*C)*z;
      if(water)water[i]=255*(P[a+6]*A+P[b+6]*B+P[c+6]*C)*z;
    }
  }
}

export function projectSurface({width:w,height:h,focal,reference=focal,floor:H,basis:m,solar=initialSun,sky,lunarSea},id){
  const right=id&1?1:-1,down=id&2?1:-1;
  const ox=m[3]*(R+H),oy=m[4]*(R+H),oz=m[5]*(R+H);
  const pixels=w*h,depths=new Float64Array(pixels).fill(Infinity);
  const rgb=new Uint8ClampedArray(3*pixels),rays=new Float32Array(3*pixels);
  // Cache only the visible water fraction. A wind or cloud update
  // can then change the lunar glitter without rebuilding the terrain.
  const water=lunarSea?.power>0?new Uint8ClampedArray(pixels):null;
  // Parallax for the eye in flight, in the same frame as the rays.
  if(sky?.positionKm){
    const [x,y,z]=sky.positionKm,dy=y-(R+H)*.001,range=Math.hypot(x,dy,z);
    sky={...sky,moon:[x/range,dy/range,z/range],moonRadius:Math.asin(1737.4/range)};
  }
  const [sx,sy,sz]=solar;
  const light=[m[0]*sx+m[1]*sy+m[2]*sz,m[3]*sx+m[4]*sy+m[5]*sz,
    m[6]*sx+m[7]*sy+m[8]*sz,R+H,focal,sx,sy,sz];
  const map=smooth((H-520000)/1760000),weights=new Float64Array(2);
  if(map&&!filter)installPlanet(bakePlanet());
  const morph=smooth((140000-H)/80000),mesh=morph>0;
  const stride=w+3;
  const elevation=map===1?null:new Float32Array(stride*(h+3));
  const offset=mesh?0:.5;
  if(elevation)for(let j=-1;j<=h+1;j++){
    const v=down*(j+offset)/focal;
    for(let i=-1;i<=w+1;i++){
      const u=right*(i+offset)/focal,t=depth(H,u*u+v*v);
      if(t===Infinity)continue;
      const x=(ox+t*(u*m[0]-m[3]+v*m[6]))/R;
      const y=(oy+t*(u*m[1]-m[4]+v*m[7]))/R;
      const z=(oz+t*(u*m[2]-m[5]+v*m[8]))/R;
      elevation[(j+1)*stride+i+1]=globalHeight(x,y,z,true);
    }
  }
  const record=water?7:6;
  const P=mesh?new Float32Array((w+1)*(h+1)*record):null;
  const end=mesh?1:0;
  for(let j=0;j<h+end;j++){
    const v=down*(j+offset)/focal;
    for(let i=0;i<w+end;i++){
      const u=right*(i+offset)/focal,t=depth(H,u*u+v*v);
      if(t===Infinity)continue;
      const x=(ox+t*(u*m[0]-m[3]+v*m[6]))/R;
      const y=(oy+t*(u*m[1]-m[4]+v*m[7]))/R;
      const z=(oz+t*(u*m[2]-m[5]+v*m[8]))/R;
      if(map===1){
        const p=j*w+i;
        depths[p]=t;
        const area=orbital(x,y,z,t,u,v,light,rgb,3*p,weights,1);
        if(water)water[p]=255*area;
        continue;
      }
      const k=(j+1)*stride+i+1,alt=elevation[k],pitch=t/focal;
      const dx=right*(elevation[k+1]-elevation[k-1])/(2*pitch);
      const dz=down*(elevation[k+stride]-elevation[k-stride])/(2*pitch);
      const lift=morph*Math.max(0,alt),near=Math.max(2,t-lift*(1+(H-t)/R));
      if(mesh){
        const scale=t*(1+lift/R)/near;
        const a=record*(j*(w+1)+i);
        P[a]=i*scale;P[a+1]=j*scale;P[a+2]=1/near;
        surface(alt,dx,dz,x,y,z,pitch,u,v,light,P,a+3);
        if(water)P[a+6]=alt<=0?1:0;
      }else{
        const pixel=j*w+i;
        depths[pixel]=near;
        surface(alt,dx,dz,x,y,z,pitch,u,v,light,rgb,3*pixel);
        let area=alt<=0?1:0;
        if(map)area=mix(area,orbital(x,y,z,t,u,v,light,rgb,3*pixel,weights,map),map);
        if(water)water[pixel]=255*area;
      }
    }
  }
  if(mesh){
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const a=record*(j*(w+1)+i),b=a+record,c=a+record*(w+1),d=c+record;
      triangle(P,a,b,d,w,h,rgb,depths,water);
      triangle(P,d,c,a,w,h,rgb,depths,water);
    }
  }
  for(let j=0;j<h;j++){
    const v=down*(j+.5)/focal;
    for(let i=0;i<w;i++){
      const u=right*(i+.5)/focal,L=Math.sqrt(1+u*u+v*v),p=j*w+i,k=3*p;
      rays[k]=(u*m[0]-m[3]+v*m[6])/L;
      rays[k+1]=(u*m[1]-m[4]+v*m[7])/L;
      rays[k+2]=(u*m[2]-m[5]+v*m[8])/L;
      if(depths[p]!==Infinity){depths[p]*=L;continue;}
      // Distinguish the atmosphere outside the solid limb from empty
      // space. The latter needs no density integration.
      const tangent=(R+H)*Math.sqrt(u*u+v*v)/L-R;
      const glow=Math.exp(-Math.max(0,tangent)/34000);
      const day=smooth(((light[1]*(1-1/(L*L))+(u*light[0]+v*light[2])/(L*L))*(R+H)/R+.17)/.62);
      rgb[k]=1+glow*day*48;
      rgb[k+1]=4+glow*day*116;
      rgb[k+2]=10+glow*(day*172+16);
      if(sky)drawDiscs(rgb,k,sky,u/L,-1/L,v/L,focal,true);
      if(tangent>cloudCeiling)depths[p]=-1;
    }
  }
  return {rgb,depths,rays,ox,oy,oz,water};
}
