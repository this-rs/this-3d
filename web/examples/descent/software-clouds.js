// CPU traversal of the same planetary weather as weather.js. All distances
// are metres. The caller owns the colour buffer and the terrain depth.
import {Matrix3} from 'three';
import {atmosphere,cloudCeiling as top,weatherField,opticalDensity} from './weather.js';
import {radius as R,cloudFloor} from './site.js';
import {initialSun} from './software-light.js';
import {softwareTransport,groupSpeedRatio} from './sea-flow.js';

const inner=R+cloudFloor,outer=R+top;
const intervals=16,spacing=(top-cloudFloor)/intervals;
const clamp=t=>t<0?0:t>1?1:t;
function smooth(t){
  t=clamp(t);
  return t*t*(3-2*t);
}

// Average each group of eight adjacent voxels once per worker. The
// coarser texels stay centred in the same planetary coordinate frame.
function halfField(input,n){
  const half=n>>1,output=new Uint8ClampedArray(half**3*4);
  let p=0;
  for(let z=0;z<n;z+=2)for(let y=0;y<n;y+=2)for(let x=0;x<n;x+=2){
    for(let k=0;k<4;k++){
      const i=4*(x+n*(y+n*z))+k,j=i+4*n*n;
      output[p++]=(input[i]+input[i+4]+input[i+4*n]+input[i+4*n+4]+
        input[j]+input[j+4]+input[j+4*n]+input[j+4*n+4])*.125;
    }
  }
  return output;
}

// The same repeat wrapping and half-texel convention as the GPU. Share
// the weights and the eight array addresses across all four channels.
function field(map,x,y,z,out,size=64){
  x=x*size-.5;y=y*size-.5;z=z*size-.5;
  const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z);
  x-=i;y-=j;z-=k;
  const mask=size-1;
  const a=4*((i&mask)+size*((j&mask)+size*(k&mask)));
  const u=(i&mask)===mask?-4*mask:4,v=(j&mask)===mask?-4*size*mask:4*size;
  const w=(k&mask)===mask?-4*size*size*mask:4*size*size;
  const xy=x*y,x0=x-xy,y0=y-xy,corner=1-x-y0;
  for(let n=0;n<4;n++){
    const p=a+n,q=p+w;
    const lo=corner*map[p]+x0*map[p+u]+y0*map[p+v]+xy*map[p+u+v];
    const hi=corner*map[q]+x0*map[q+u]+y0*map[q+v]+xy*map[q+u+v];
    out[n]=(lo+z*(hi-lo))/255-.5;
  }
}
function noise(map,x,y,z){
  x=(x-Math.floor(x))*80-.5;y=(y-Math.floor(y))*80-.5;z=(z-Math.floor(z))*80-.5;
  let i=Math.floor(x),j=Math.floor(y),k=Math.floor(z);
  x-=i;y-=j;z-=k;
  if(i<0)i=79;if(j<0)j=79;if(k<0)k=79;
  const p=i+80*(j+80*k),u=i===79?-79:1,v=j===79?-6320:80,q=p+(k===79?-505600:6400);
  const xy=x*y,x0=x-xy,y0=y-xy,corner=1-x-y0;
  const lo=corner*map[p]+x0*map[p+u]+y0*map[p+v]+xy*map[p+u+v];
  const hi=corner*map[q]+x0*map[q+u]+y0*map[q+v]+xy*map[q+u+v];
  return (lo+z*(hi-lo))/255-.5;
}

// Both the game and the CPU renderer sample these same transported
// parcels. prepare() caches the low-frequency weather for a column.
// sample() returns dimensionless density; shading is optional.
function parcels(weather,cloud,coarseFront){
  const air=atmosphere(),basis=new Matrix3();
  const m=air.uniforms.transport.value.elements,mix=air.uniforms.mixing.value,shear=air.uniforms.shear.value;
  const pressure=new Float64Array(4),wind=new Float64Array(4),front=new Float64Array(4);
  const cell=new Float64Array(4),vapour=new Float64Array(4);
  const state={base:0,windRotation:air.uniforms.windRotation.value};
  let cellScale,vapourScale,humidity,dense,cross,rising,sinking,uplift;
  let warpX,warpY,warpZ,turnX,turnY,turnZ,broad,fine,edgeScale,scatter;
  function setTime(seconds,solar=initialSun,sky){
    if(!Number.isFinite(seconds))throw new RangeError('Expected finite weather time');
    state.solarGain=Math.sqrt(1-.965*(sky?.solarEclipse??0));
    state.moonlight=sky?.moonlight??0;
    const changed=air.update(seconds,basis);
    if(!coarseFront||(!changed&&state.sun&&!solar.some((v,i)=>v!==state.sun[i])))return;
    state.sun=solar;
    const [sx,sy,sz]=solar;
    const x=m[0]*sx+m[3]*sy+m[6]*sz,y=m[1]*sx+m[4]*sy+m[7]*sz,z=m[2]*sx+m[5]*sy+m[8]*sz;
    state.sunU=(.36*x-.8*y+.48*z)*690/18670;
    state.sunV=(.48*x+.6*y+.64*z)*690/13710;
    state.sunW=(-.8*x+.6*z)*690/16190;
  }
  setTime(0);

  function prepare(px,py,pz,width,grazing){
    // The pressure systems are hundreds of kilometres wide. Evaluate
    // them at the reference shell, preserving the full 3D shape below.
    field(weather,px/19710000+.376,py/19710000+.591,pz/19710000+.312,pressure);
    const qx=.36*px-.80*py+.48*pz+934000*pressure[1];
    const qy=.48*px+.60*py+.64*pz+934000*pressure[2];
    const qz=-.80*px+.60*pz+934000*pressure[3];
    field(weather,qx/9631000+.231,qy/4130000+.231,qz/5710000+.231,wind);
    const bx=qx+321000*wind[3],by=qy+321000*wind[1],bz=qz+321000*wind[0];
    const fx=(.36*bx-.80*by+.48*bz)/2063000,fy=(.48*bx+.60*by+.64*bz)/964000,fz=(-.80*bx+.60*bz)/1731000;
    if(width<=18000)field(weather,fx,fy,fz,front);
    else coarseFront(fx,fy,fz,width,front);
    const convergence=1-smooth((Math.abs(wind[0]+.36*pressure[1]+.34*front[2])-.01)/.16);
    uplift=smooth((wind[2]+.29)/.49);
    const dry=smooth((pressure[3]-.67*wind[1]+.29*pressure[0]-.02)/.29);
    cellScale=1-smooth((width-3400)/34600);
    vapourScale=1-smooth((width-1600)/6800);
    const inflow=uplift*(.22*front[3]+.13*wind[3]-.07*(1-convergence));
    humidity=.420+.38*pressure[0]+.39*wind[2]+.49*front[1]+.155*convergence+
      uplift*(.21*front[1]+.09*pressure[0]-.028+.06*(convergence-.5))+
      cellScale*inflow-dry*(.235-.081*convergence);
    dense=smooth((humidity+(1-cellScale)*inflow-.35)/.24);
    const drift=8800+1700*dense;cross=6900*dense;
    rising=drift*uplift;sinking=rising-drift;
    warpX=43500*front[0]+22900*wind[1];
    warpY=43500*front[3]+22900*wind[2];
    warpZ=43500*front[2]+22900*wind[3];
    // Sample the broad turning flow once per column. Keep the unbent
    // wind for the optical inclination, as on the GPU.
    turnX=warpX;turnY=warpY;turnZ=warpZ;
    if(dense>0&&cellScale>0){
      turnX+=9800*dense*Math.sin((.36*py-.8*pz+.48*px)*.000042+warpZ*.00021);
      turnY+=12400*dense*Math.sin((.48*py+.6*pz+.64*px)*.000066+warpX*.00021);
      turnZ+=17200*dense*Math.sin((-.8*py+.60*px)*.000038+warpY*.00021);
    }
    broad=1-smooth(width/3400);
    fine=1-smooth(width/380);
    edgeScale=1-smooth(width/105);
    // The CPU integrates a 2×2 pixel footprint. Account for the extra
    // unresolved variance as the last optical octave disappears.
    state.unresolved=smooth((width-2100)/16800);
    scatter=.037*smooth(width/2100)+state.unresolved*.142;
    if(cellScale>0&&!grazing){
      const u=px+turnX,v=py+turnY,w=pz+turnZ;
      field(weather,(.36*u-.8*v+.48*w)/337100,(.48*u+.6*v+.64*w)/175300,(-.8*u+.6*w)/236900,cell);
    }
  }

  function sample(x,y,z,height,grazing){
    let moisture=humidity,base=4780,depth=humidity,warp=0,updraft=0;
    if(cellScale>0){
      const scale=R/(R+height);
      const u=x*scale+turnX,v=y*scale+turnY,w=z*scale+turnZ;
      if(grazing)field(weather,(.36*u-.8*v+.48*w)/337100,(.48*u+.6*v+.64*w)/175300,(-.8*u+.6*w)/236900,cell);
      const entrained=.23*dense*smooth((cell[2]+.58*cell[3]-.025)/.325);
      moisture+=(.58*cell[0]-entrained)*cellScale;
      base+=1860*cell[1]*cellScale;
      depth=moisture+.34*cell[3]*cellScale;
      updraft=cell[2]*cellScale;
      if(vapourScale>0){
        // A vapour lookup can only lift the base by ±655 m and
        // change the thickness argument by ±0.245. Reject empty air.
        const high=base+655*vapourScale+1300+4460*smooth((depth+.245*vapourScale-.30)/.57);
        if(height<=base-655*vapourScale||height>=high)return 0;
        const strength=1+.8*cell[2];
        const dh=6200-height,inv=1/(R+height);
        field(weather,(w+16900*cell[3]+mix.x*strength+dh*(z*inv+1.24*cell[2]))/53700,
          (u+16900*cell[1]+mix.y*strength+dh*(x*inv+1.24*cell[0]))/69440,
          (v+16900*cell[0]+mix.z*strength+dh*(y*inv+1.24*cell[1]))/39100,vapour);
        moisture+=.18*vapour[1]*vapourScale;
        base+=1310*vapour[3]*vapourScale;
        depth+=(.18*vapour[1]+.31*vapour[2])*vapourScale;
        updraft+=vapour[0]*vapourScale;
        warp=2050*(cell[2]+.42*vapour[0]);
      }
    }
    if(height<=base)return 0;
    const growth=.66+.34*smooth((updraft+.32)/.64);
    const thickness=Math.min(top-base,1300+4460*growth*smooth((depth-.30)/.57));
    const f=(height-base)/thickness;
    if(f>=1)return 0;
    const profile=smooth(f/.24)*(1-smooth((f-.44)/.56));
    let mass=.040985,detail=.040985,edge=.040985,light=.040985;
    if(broad>0){
      // Match cloudBank and the compressed local vertical of cloudMarch.
      const lift=700+430*(f-.5)+warp,dh=height-6200,windHeight=dh/3200;
      const invR=1/(R+height),nx=x*invR,ny=y*invR,nz=z*invR;
      const ax=warpX*.000015+.31*cell[3],ay=warpY*.000015+.31*cell[1],az=warpZ*.000015+.31*cell[0];
      const vertical=nx*ax+ny*ay+nz*az;
      const u=x-.12*dh*nx+.94*lift+shear.x*windHeight+rising*cell[2]+sinking*cell[0]+cross*cell[1]+3100*vapour[3]+uplift*dh*(ax-vertical*nx);
      const v=y-.12*dh*ny-.33*lift+shear.y*windHeight+rising*cell[0]+sinking*cell[1]+cross*cell[0]+2600*vapour[1]+uplift*dh*(ay-vertical*ny);
      const w=z-.12*dh*nz+.27*lift+shear.z*windHeight+rising*cell[1]+sinking*cell[2]+cross*cell[3]+3500*vapour[0]+uplift*dh*(az-vertical*nz);
      const l=(.36*u-.8*v+.48*w)/18670,j=(.48*u+.6*v+.64*w)/13710,k=(-.8*u+.6*w)/16190;
      mass+=broad*(noise(cloud,l,j,k)-.040985);
      if(fine>0){
        const a=(.36*j-.8*k+.48*l)*3.41,b=(.48*j+.6*k+.64*l)*4.33,c=(-.8*j+.6*l)*3.83;
        detail+=fine*(noise(cloud,a,b,c)-.040985);
        if(edgeScale>0){
          const phase=.000025*lift;
          edge+=edgeScale*(noise(cloud,(.36*c-.8*a+.48*b)*3.82+phase,
            (.48*c+.6*a+.64*b)*3.37+phase,(-.8*c+.6*b)*4.27+phase)-.040985);
        }
      }
      if(coarseFront)light+=broad*(noise(cloud,l+state.sunU,j+state.sunV,k+state.sunW)-.040985);
    }
    const bulk=moisture-.5298+.29*mass+.24*(profile-.69)+.169*detail+.076*edge;
    const density=smooth((bulk+.037+scatter)/(.154+2*scatter))*profile;
    if(density<.001)return 0;
    state.base=base;
    state.updraft=updraft;
    if(coarseFront){
      state.mass=mass;state.detail=detail;state.edge=edge;state.light=light;
      state.moisture=moisture;state.f=f;state.thickness=thickness;
    }
    return density;
  }
  return {m,setTime,prepare,sample,state,windAt:air.windAt};
}

// The GPU texture bytes suffice for rain queries. No mip generation,
// lighting, camera, worker or framebuffer is needed.
// Inputs are planet-centred metres (altitude ignored) and absolute
// weather seconds. Condensate is equivalent metres at unit density,
// not a rainfall rate. Base is the effective lower boundary in metres.
export function createCloudColumns({weather,cloudDensity}){
  // Keep the 80³ scalar field contiguous for CPU trilinear sampling.
  // Rain follows the packed red bytes even with a custom optical map.
  const packed=cloudDensity.image.data,cloud=new Uint8Array(packed.length/4);
  for(let i=0;i<cloud.length;i++)cloud[i]=packed[4*i];
  const {m,setTime,prepare,sample,state,windAt}=parcels(weather.image.data,cloud);
  function column(x,y,z,seconds){
    const length=Math.hypot(x,y,z);
    if(!(length>0&&Number.isFinite(length)))throw new RangeError('Expected a finite planet direction');
    setTime(seconds);
    x/=length;y/=length;z/=length;
    const u=m[0]*x+m[3]*y+m[6]*z,v=m[1]*x+m[4]*y+m[7]*z,w=m[2]*x+m[5]*y+m[8]*z;
    prepare(u*R,v*R,w*R,0,false);
    let condensate=0,moment=0,weight=0,roof=0,lift=0;
    for(let i=1;i<intervals;i++){
      const height=top-i*spacing,r=R+height;
      const density=sample(r*u,r*v,r*w,height,false);
      if(density>0){
        const mass=density*spacing;
        condensate+=mass;
        // The same cell-scale buoyancy signal that thickens a tower
        // drives its updraft. A thin high wisp carries little weight.
        // Parameterise 0.5 units of sustained lift as 30 m/s.
        lift+=mass*state.updraft;
        roof=Math.max(roof,(height+.5*spacing)*smooth(density/.16));
        // Walk downwards. A substantial lower layer takes precedence
        // over higher ones. At 90 m of equivalent condensate it has
        // half the weight. The quadratic onset makes the influence of
        // a thin wisp below a dense bank negligible.
        const fraction=mass*mass/(mass*mass+90*90);
        const lower=Math.max(state.base,height-.5*spacing);
        moment+=fraction*(lower-moment);
        weight+=fraction*(1-weight);
      }
    }
    const base=weight>0?moment/weight:null;
    const updraft=condensate>0?30*clamp(2*lift/condensate):0;
    return {condensate,base,top:base===null?null:Math.max(base,roof),updraft,wind:windAt(x,y,z)};
  }
  return {column};
}

// One instance per worker. setTime accepts absolute atmospheric seconds.
// trace takes a planet-centred origin, a unit ray, terrain distance and
// radians per pixel. out = [premultiplied sRGB bytes, transmittance].
export function createCloudField(){
  const weather=weatherField().image.data,cloud=opticalDensity();
  const half=halfField(weather,64),quarter=halfField(half,32),filtered=new Float64Array(4);
  function coarseFront(fx,fy,fz,width,front){
    if(width>=98000)field(quarter,fx,fy,fz,front,16);
    else{
      const blend=width<46000?smooth((width-18000)/28000):smooth((width-46000)/52000);
      if(width<46000){
        field(weather,fx,fy,fz,front);
        field(half,fx,fy,fz,filtered,32);
      }else{
        field(half,fx,fy,fz,front,32);
        field(quarter,fx,fy,fz,filtered,16);
      }
      for(let k=0;k<4;k++)front[k]+=(filtered[k]-front[k])*blend;
    }
  }
  const {m,setTime,prepare,sample,state}=parcels(weather,cloud,coarseFront);

  function march(ox,oy,oz,dx,dy,dz,b,impact,start,end,pixelAngle,out,grazing){
    const [sx,sy,sz]=state.sun;
    const sign=b<0&&impact<inner*inner&&b+start<0?-1:1;
    const root=Math.sqrt(Math.max(0,(R+6700)**2-impact));
    const anchor=grazing?start+2500:sign*root-b;
    const ax=ox+dx*anchor,ay=oy+dy*anchor,az=oz+dz*anchor;
    const inv=1/Math.sqrt(ax*ax+ay*ay+az*az);
    const incidenceSun=(ax*sx+ay*sy+az*sz)*inv;
    const sunlight=smooth((incidenceSun+.16)/.38),slant=1/Math.max(.24,incidenceSun);
    const X=m[0]*ax+m[3]*ay+m[6]*az,Y=m[1]*ax+m[4]*ay+m[7]*az,Z=m[2]*ax+m[5]*ay+m[8]*az;
    const vx=m[0]*dx+m[3]*dy+m[6]*dz,vy=m[1]*dx+m[4]*dy+m[7]*dz,vz=m[2]*dx+m[5]*dy+m[8]*dz;
    const px=X*inv*R,py=Y*inv*R,pz=Z*inv*R;
    // At 13,500 km one cloud ray covers at least 36 km on a 756 px
    // screen. Filter unresolved fronts before the nonlinear humidity
    // test, leaving the pressure, prevailing wind and shading intact.
    const footprint=pixelAngle/Math.sqrt(Math.max(.05,Math.abs((b+anchor)*inv)));
    const width=Math.max(0,anchor*footprint);
    prepare(px,py,pz,width,grazing);
    const back=clamp(dx*sx+dy*sy+dz*sz)**8;
    const lit=.05+.95*sunlight*state.solarGain+.11*(1-sunlight)*state.moonlight;
    let transmission=1,r=0,g=0,blue=0;
    // Fixed radii prevent a moving wavefront when the lens crosses a
    // quadrature interval. Clip the support of each linear basis exactly.
    const coarse=grazing?0:smooth((width-820)/1150);
    // Same slant-range budget as the GPU, with 26 CPU intervals.
    // At 60 degrees a fixed altitude node stretched to almost 1 km.
    const incidence=Math.abs(b+start)/outer;
    const reach=76000*(1-.92*(Math.sqrt(.01+incidence*incidence)-.1));
    const growth=(reach-26*255)/26**4;
    let along=grazing?start:sign*Math.sqrt((sign<0?outer:inner)**2-impact)-b,carry=0;
    for(let i=0;i<(grazing?26:intervals);i++){
      if(along>=end&&carry<=0)break;
      const t=i+1;
      const h=sign<0?top-i*spacing:cloudFloor+i*spacing;
      const next=grazing?start+t*(255+growth*t*t*t):sign*Math.sqrt((R+h+sign*spacing)**2-impact)-b;
      const prev=along;
      along=next;
      if(next<=start)continue;
      const a=Math.max(0,start-prev),c=Math.max(0,Math.min(next,end)-prev);
      const far=(c*c-a*a)*.5/(next-prev);
      const ds=(carry+c-a-far)*(i%2===0?1+coarse:1-coarse);
      carry=far;
      const height=grazing?Math.sqrt(impact+(b+prev)**2)-R:h;
      if(height<=3194||height>=top||ds<=0)continue;
      const x=X+vx*(prev-anchor),y=Y+vy*(prev-anchor),z=Z+vz*(prev-anchor);
      const density=sample(x,y,z,height,grazing);
      if(density===0)continue;
      const {mass,detail,edge,light,moisture,f,thickness,unresolved}=state;
      const attenuation=Math.exp(-(.00155-.00034*unresolved)*density*ds);
      const weight=transmission*(1-attenuation);
      const beam=1/(1+.0022*slant*Math.max(0,moisture-.421+.72*light)*(1-f)**2*thickness);
      // The software path estimates the outward slope with one
      // sunward difference. Recessed flanks receive less of the beam
      // even when a high, thin cloud lets most of it pass.
      const slope=mass-light;
      const exposure=smooth((slope+.065*incidenceSun*f+.19)/.44);
      const glow=clamp(.05+.27*f+.14*detail+.07*edge-.19*density+.43*slope*sunlight+
        beam*(.12+.91*exposure)+.24*back);
      r+=weight*(99+156*glow);
      g+=weight*(119+135*glow);
      blue+=weight*(148+104*glow);
      transmission*=attenuation;
      if(transmission<.008)break;
    }
    out[0]=r*lit;out[1]=g*lit;out[2]=blue*lit;out[3]=transmission;
  }

  function trace(ox,oy,oz,dx,dy,dz,maxDistance,pixelAngle,out){
    out[0]=out[1]=out[2]=0;out[3]=1;
    const b=ox*dx+oy*dy+oz*dz;
    const impact=ox*ox+oy*oy+oz*oz-b*b;
    const high=outer*outer-impact;
    if(high<=0)return;
    const a=Math.sqrt(high),low=inner*inner-impact;
    let start=Math.max(0,-b-a),end=Math.min(maxDistance,-b+a);
    if(low>0){
      const s=Math.sqrt(low);
      if(-b-s>=0)end=Math.min(end,-b-s);
      else if(-b+s>0){
        if(b<0&&impact<R*R)return;
        start=-b+s;
      }
    }
    if(end<=start)return;
    // At low incidence the radial intervals span kilometres. Switch to
    // a short-step march starting at the lens, blending radiance only.
    const incidence=Math.abs(b+start)/outer;
    if(incidence>=.70)march(ox,oy,oz,dx,dy,dz,b,impact,start,end,pixelAngle,out,false);
    else {
      let r=0,g=0,blue=0,transmission=0;
      const weight=smooth((incidence-.60)/.10);
      if(weight>0){
        march(ox,oy,oz,dx,dy,dz,b,impact,start,end,pixelAngle,out,false);
        r=out[0];g=out[1];blue=out[2];transmission=out[3];
      }
      march(ox,oy,oz,dx,dy,dz,b,impact,start,end,pixelAngle,out,true);
      if(weight>0){
        out[0]+=weight*(r-out[0]);out[1]+=weight*(g-out[1]);out[2]+=weight*(blue-out[2]);
        out[3]+=weight*(transmission-out[3]);
      }
    }
  }
  // The same transported facets as orbital-water.js. Reuse the weather
  // samples and their mip chain instead of building another noise field.
  const gust=new Float64Array(4),air=new Float64Array(4);
  const surface=softwareTransport(),travel=new Float64Array(3);
  surface.set(0,0);
  function waterSlope(x,y,z,metres){
    const {x:wx,y:wy,z:wz}=state.windRotation;
    const wind=Math.hypot(wy*z-wz*y,wz*x-wx*z,wx*y-wy*x);
    const a=R*(m[0]*x+m[3]*y+m[6]*z),b=R*(m[1]*x+m[4]*y+m[7]*z),c=R*(m[2]*x+m[5]*y+m[8]*z);
    const X=.36*a-.8*b+.48*c,Y=.48*a+.6*b+.64*c,Z=-.8*a+.6*c;
    let exposure=0;
    if(metres<3900){
      field(weather,X/91270,Y/58830,Z/36670,air);
      exposure=(air[1]+.57*air[3])*(1-smooth((metres-600)/3300));
      if(metres<640){
        surface.at(x,y,z,travel);
        const a=surface.travel;
        const u=x*R-travel[0]-groupSpeedRatio*(a[1]*z-a[2]*y);
        const v=y*R-travel[1]-groupSpeedRatio*(a[2]*x-a[0]*z);
        const w=z*R-travel[2]-groupSpeedRatio*(a[0]*y-a[1]*x);
        const i=1270*air[1]+.36*u-.8*v+.48*w;
        const j=1270*air[2]+.48*u+.6*v+.64*w;
        const k=1270*air[3]-.8*u+.6*w;
        field(weather,(.36*i-.8*j+.48*k)/8230,(.48*i+.6*j+.64*k)/5480,(-.8*i+.6*k)/3640,gust);
        exposure+=(.71*gust[0]-.52*gust[1]+1.15*gust[2]-.87*gust[3])*(1-smooth((metres-110)/530));
      }
    }
    const i=X+334800,j=Y-105300,k=Z+72800;
    coarseFront((.36*i-.8*j+.48*k)/9631000,(.48*i+.6*j+.64*k)/4130000,(-.8*i+.6*k)/5710000,metres*.3,gust);
    const drift=exposure+1.65*gust[2]-1.15*gust[3];
    return Math.sqrt(.003+.00512*Math.min(3.8,Math.max(.35,.65+.078*wind+1.48*drift)));
  }
  return {trace,setTime,setSeaTime:surface.set,waterSlope};
}
