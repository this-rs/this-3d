// Near-field materials and plants for the CPU depth renderer. Placement
// uses the two planetary charts of the WebGL scene, even after re-landing.
import {noise,radius as R,trailDistance} from './site.js';
import {regionalClimate,tall,trunkRadius} from './ecology.js';
import {highlight,initialSun} from './software-light.js';
import {waterGlint,lunarSlope} from './water-moon.js';
import {projectSun} from '../../src/solar-position.js';
import {worldFrame} from './world.js';
import {createPlacement,randomStream,climate,grade,woodStems} from './placement.js';

const clamp=t=>Math.max(0,Math.min(1,t));
function smooth(t){t=clamp(t);return t*t*(3-2*t);}
const mix=(a,b,t)=>a+(b-a)*t;
const tau=Math.PI*2;
// These trees and boulders are landmarks of the clearing in grove.js.
const pines=[[-4.2,-6.1,9.1,19414],[-6.3,-9.6,7.6,1112997148],[-6.9,-8.2,5.4,879473970],
  [-6.8,-13.1,3.8,2366813140],[-8.6,-14,5.8,3188953373],[10.3,-13.2,5.7,2866575223],
  [12.1,-13.8,7.1,4102250673],[9.7,-14.5,2.7,1187439870]];
const boulders=[[2.3,-4.4,.84],[1.84,-5.1,.37],[3.3,-4.6,.59],[-2.2,-4.8,.51],
  [-1.76,-4.3,.24],[-3.4,-5.2,.62],[-3.6,-9,.9],[3.7,-10,.83],[5.3,-11,1.34]];

function rootSites(frame){
  const placement=createPlacement(frame);
  const nearby=frame.basis[4]>0&&Math.hypot(frame.basis[3],frame.basis[5])*R<1200;
  // Choose roots on the planet independently of the observer's chart.
  // The moving search circle only decides which records to retain.
  function visit(cx,cz,step,reach,salt,accept,woodland=false){
    const location=frame.location(cx,R-(cx*cx+cz*cz)/(4*R),cz);
    const search=createPlacement(worldFrame(location.lat,location.lon));
    search.visit(step,reach,salt,(sample,random,seed)=>{
      const p=placement.project(sample.u,sample.v,sample.sign);
      accept(p,random,seed);
    },woodland);
  }
  function stand(x,z,treeRadius,rockRadius,plant){
    const inlet=p=>p.sign>0&&Math.abs(p.u)<448&&p.v>-181&&p.v<361;
    // Look a little further, for those that a stem has to give way to.
    for(const {point,y,h,seed,family,habitat} of woodStems(accept=>visit(x,z,5.6,treeRadius+3,84188,accept,true)))
      if((point.x-x)**2+(point.z-z)**2<=treeRadius*treeRadius)plant(point,y,h,seed,'pine',family,habitat.spread);
    if(nearby){
      // Keep the original clearing on its own planting grid, even when
      // the search circle straddles the boundary with the global atlas.
      visit(x,z,5.6,treeRadius,84188,(p,rand,seed)=>{
        if(!inlet(p)||Math.abs(p.u)<17+Math.abs(p.v)*.16)return;
        const {y,trees,wet}=climate(p);
        if(y<1.4||rand()>=trees||rand()<smooth((grade(p,y).slope-.49)/.65))return;
        const h=tall(3.8+9*rand()**1.25)*(.86+.39*wet)*Math.min(1,.38+y/11)*(.59+.41*trees);
        plant(p,y,h,seed,'pine');
      });
      for(const [u,v,h,seed] of pines){
        const p=placement.project(u,v);
        plant(p,frame.height(p.x,p.z),tall(h),seed,'pine');
      }
      for(const [u,v,r] of boulders){
        const p=placement.project(u,v);
        plant(p,frame.height(p.x,p.z),r,Math.round(31071*u),'rock');
      }
    }
    visit(x,z,2.1,rockRadius,421801,(p,rand,seed)=>{
      const path=p.sign>0&&Math.abs(p.v)<150&&trailDistance(p.u,p.v)<.85;
      if(path)return;
      const y=frame.height(p.x,p.z);
      if(y<-.1)return;
      const dry=smooth((y-.4)/.9);
      if(rand()>.74-.47*dry)return;
      const r=.043+(.54+.52*smooth((y-450)/430))*rand()**4;
      plant(p,y,r,seed,'rock');
    });
  }
  return {visit,stand};
}

// The walker calls this for each substep. Keep its search bounded, but
// run the same root selection and size rules as the depth renderer.
const contacts=new WeakMap();
export function obstacles(frame,x=0,z=0){
  let state=contacts.get(frame);
  if(!state){
    state={...rootSites(frame),x:Infinity,z:Infinity,discs:[]};
    contacts.set(frame,state);
  }
  if(Math.abs(x-state.x)>4||Math.abs(z-state.z)>4){
    state.x=x;state.z=z;
    const discs=[];
    state.stand(x,z,12,12,(p,y,h,seed,type)=>{
      if(type==='rock'&&h<.26)return;
      if((p.x-x)**2+(p.z-z)**2>144)return;
      discs.push({x:p.x,z:p.z,radius:type==='pine' ? trunkRadius(h) : .79*h});
    });
    state.discs=discs;
  }
  return state.discs;
}

export function createSoftwareBiome(frame,sky){
  const m=frame.basis,{visit,stand}=rootSites(frame);
  const [sx,sy,sz]=sky?.sun??projectSun(m,initialSun);
  const sunLength=Math.hypot(sx,sy,sz);
  const day=smooth((sy+.18)/.36);
  const daylight=.2+.8*day*Math.sqrt(1-.99*(sky?.solarEclipse??0))+(1-day)*.17*(sky?.moonlight??0);
  const [moonx,moony,moonz]=sky?.moon??[0,-1,0];
  const moonlight=moony>0?(1-smooth((sy+.16)/.185))*(sky?.moonlight??0):0;
  const beamX=sy>0?sx/sunLength:moonx,beamY=sy>0?sy/sunLength:moony;
  const beamZ=sy>0?sz/sunLength:moonz;
  const beamWeight=sy>0?smooth(sy/.12)*(1-(sky?.solarEclipse??0)):moonlight;
  const moonRGB=sky?.spectrum?.lunarTint??[1,.97,.91];
  const sunRGB=sky?.spectrum?.solarTint??[1,1,1];
  const polar=smooth(((.32*m[3]+.33*m[4]-m[5])/Math.hypot(.32,.33,1)-.63)/.26);
  const nearby=m[4]>0&&Math.hypot(m[3],m[5])*R<1200;
  // The walking patch spans only a few hundred metres. Keep the two
  // stationary waves out of the per-pixel loop.
  const region=regionalClimate(m[3],m[4],m[5],frame.height(0,0),.5);
  const {aridity,tropical,woodland}=region;
  let forest=[],meadow=[],fx=Infinity,fz=Infinity,mx=Infinity,mz=Infinity;
  // Metre coordinates on the same planet across adjacent tangent frames.
  const scale=2*R/(1+Math.abs(m[4])),east=m[3]*scale,south=m[5]*scale;
  const downhill=m[4]<0?-1:1;
  const ex=scale/R*(m[0]-downhill*m[1]*east/(2*R)),ez=scale/R*(m[2]-downhill*m[1]*south/(2*R));
  const ux=scale/R*(m[6]-downhill*m[7]*east/(2*R)),uz=scale/R*(m[8]-downhill*m[7]*south/(2*R));

  // Soft ground contacts and cast shadows, rasterised once per stand
  // in world coordinates. No additional rays in the terrain shader.
  const size=384,shadeMap=new Uint8Array(size*size);
  function shadow(x,z,r,darkness){
    const u=(x-fx)*3+size*.5,v=(z-fz)*3+size*.5;
    const spread=Math.max(1.3,3*r);
    const right=Math.min(size-1,u+spread),bottom=Math.min(size-1,v+spread);
    for(let j=Math.max(0,Math.ceil(v-spread));j<=bottom;j++){
      for(let i=Math.max(0,Math.ceil(u-spread));i<=right;i++){
        const d=((i-u)**2+(j-v)**2)/(spread*spread);
        if(d<1){
          const k=i+j*size;
          shadeMap[k]=Math.max(shadeMap[k],darkness*Math.min(1,1.6*(1-d)));
        }
      }
    }
  }
  function shade(x,z,height,nx,ny,nz,pixel,time,out){
    const u=east+ex*x+ux*z,v=south+ez*x+uz*z;
    // Drop frequencies once the projected footprint covers a feature.
    // Oblique slopes occupy a wider patch of rock than a level meadow.
    const span=pixel/Math.max(.34,ny);
    const mass=noise(.0018*u-.001*v,.0017*v+.00094*u);
    const fault=noise(.007*u+.004*v,height*.015+mass*2.7+.002*v);
    const bank=(span<33?(1-smooth(span/33))*noise(u*.036+v*.013,v*.027-u*.009):0)+.38*mass;
    const cracks=span<1.6?(1-smooth(span/1.6))*noise(.53*u-.23*v+.33*height,.43*v+.17*u):0;
    const clumps=span<.52?(1-smooth(span/.52))*noise(1.63*u+.5*v,2.1*v-.75*u):0;
    const grit=span<.10?(1-smooth(span/.10))*noise(9*v+4*u,13*u-5*v):0;
    const grain=span<.024?(1-smooth(span/.024))*noise(u*57+v*22,v*51-u*16):0;
    const patch=.37*bank+.20*cracks+.18*clumps;
    const rock=Math.max(1-smooth((ny+.09*clumps+.1*mass-.51)/.36),smooth((height+110*bank+156*mass-410)/410));
    // Exposed rock breaks through on steep, sun-facing faces. Tie the
    // wind-loaded lee to the slope and the world-space strata, including
    // beyond the range of individual granules.
    const lee=.47*nx-.81*nz;
    const deposits=height+78*bank+62*cracks+135*mass+78*fault+125*lee;
    const snow=Math.max(polar*smooth(height*.5),smooth((deposits-730)/288))
      *smooth((ny+.092*clumps+.065*fault+.06*bank-.49)/.4);
    const beach=1-smooth((height+.35*bank+.12*cracks-.22)/1.3);
    const trail=nearby&&Math.abs(v)<160?1-smooth((trailDistance(u,v)+.15*clumps+.065*grit-.42)/.52):0;
    const soil=Math.max(beach,trail,1-smooth((.52+patch)/.38));
    const wet=1-smooth((height+.065*clumps+.032*grit-.06)/.51);
    // Warm weathered faces, fine sediment along the lake, and a cooler
    // mossy understory on sheltered slopes.
    let r=mix(87+38*bank-33*cracks,149+23*beach,soil);
    let g=mix(104+41*bank-12*cracks,123+31*beach,soil);
    let b=mix(48+15*bank-9*cracks,92+36*beach,soil);
    const dry=aridity*(1-beach),jungle=tropical*(1-soil);
    r=r*(1-.37*jungle)+dry*(67+12*bank);
    g=g*(1-.08*jungle)+dry*8;
    b=b*(1-.12*jungle)+dry*7;
    // Narrow fractures follow dipping seams. Filter them separately
    // from the larger terraces visible across the lake.
    const seam=span>.4&&span<80?noise(.017*u-.012*v+.6*fault,.024*height+.006*u+.49*mass):0;
    const fold=(.35-Math.abs(seam+.27*fault))*smooth((span-.4)/2)*(1-smooth(span/80));
    const strata=39*fault+18*bank+19*cracks-48*fold+(span<9?
      24*(1-smooth(span/9))*noise(.073*u+.035*v,height*.14+.032*u+.46*bank):0);
    r=mix(r,121+strata+18*mass,rock);g=mix(g,119+.89*strata,rock);b=mix(b,116+.75*strata-12*mass,rock);
    const soilLight=.12*cracks+.19*clumps+.25*grit+.25*grain;
    const drift=.031*mass+.058*fault+.062*bank-.032*fold+.038*cracks+.019*clumps+.033*grit+.021*grain;
    const speckle=mix(soilLight,drift,snow);
    const lambert=clamp(nx*sx+ny*sy+nz*sz);
    let occlusion=1;
    const a=3*(x-fx)+size*.5,d=3*(z-fz)+size*.5;
    if(a>=0&&a<size-1&&d>=0&&d<size-1){
      const i=Math.floor(a),j=Math.floor(d),k=i+j*size;
      const lo=mix(shadeMap[k],shadeMap[k+1],a-i),hi=mix(shadeMap[k+size],shadeMap[k+size+1],a-i);
      occlusion-=mix(lo,hi,d-j)/255;
    }
    const stands=woodland*(1+.44*tropical)*smooth((span-.28)/3)*(1-snow)*(1-rock)*(1-beach)*clamp(.42-.46*bank-.24*mass);
    const diffuse=mix(.46+.2*ny+.85*lambert,.39+.21*ny+.64*lambert,snow);
    const gain=(diffuse+speckle)*(1-.39*wet)*(1-.52*stands)*daylight;
    r=mix(r,216,snow);g=mix(g,226,snow);b=mix(b,240,snow);
    const red=r*gain*occlusion,green=g*gain*(.1+.9*occlusion)+2,blue=b*gain*(.28+.72*occlusion)+9;
    const shoulder=highlight(Math.max(red,green,blue));
    out[0]=red*shoulder;
    out[1]=green*shoulder;
    out[2]=blue*shoulder;
  }

  function water(x,z,depth,dx,dy,dz,pixel,time,out,wind=1,slopeX=0,slopeZ=0,compression=0,moonTransmission=1,drift,axis){
    const px=x-(drift?.offsetX??0),pz=z-(drift?.offsetZ??0);
    const u=east+ex*px+ux*pz,v=south+ez*px+uz*pz;
    const swell=noise(.064*u+.056*v-time*.29,.037*v-.03*u);
    const fade=1-smooth(pixel/3.2);
    const a=.31*swell+fade*noise(.61*u+.23*v-time*.76,.83*v-.34*u+time*.37);
    const b=.33*swell+fade*noise(.27*u-.41*v+time*.24,.42*v+.52*u-time*.49);
    const small=1-smooth(pixel/.75);
    const ripple=small*noise(2.94*v+1.33*u-time*1.72,4.21*u-1.6*v+time*.81);
    const capillary=pixel<.12?(1-smooth(pixel/.12))*noise(8*u-16*v+time*3.2,21*u+9*v-time*4.1):0;
    const nx=slopeX+wind*(.043*a+.029*ripple+.037*capillary);
    const nz=slopeZ+wind*(.058*b-.018*ripple+.024*capillary);
    const norm=1/Math.sqrt(1+nx*nx+nz*nz);
    const incidence=clamp((-dy-nx*dx-nz*dz)*norm);
    const fresnel=.021+.91*(1-incidence)**5;
    const y=clamp(dy+2*incidence*norm);
    const haze=1-smooth(y/.63);
    const sun=clamp(((dx+2*incidence*nx*norm)*sx+y*sy+(dz+2*incidence*nz*norm)*sz)/sunLength);
    const sparkle=sy>0?172*sun**3900+34*sun**150:0;
    let glitter=0;
    if(moonlight>0&&incidence>0){
      // Unresolved lunar trail, using the same half-vector and slope
      // distribution as the GPU. Canvas stores display-space bytes.
      const inv=1/Math.sqrt(Math.max(.000001,2-2*(moonx*dx+moony*dy+moonz*dz)));
      const nl=Math.max(0,(nx*moonx+moony+nz*moonz)*norm);
      const nh=clamp((nx*(moonx-dx)+moony-dy+nz*(moonz-dz))*norm*inv);
      glitter=65025*moonTransmission*moonlight*waterGlint(nl,incidence,nh,.5/inv,lunarSlope(wind,pixel));
    }
    const bed=noise(u*.71+v*.18+a,v*.53-u*.29)+.5*ripple;
    const shallow=Math.exp(-.32*Math.max(0,depth)/(.62+.38*incidence));
    const foam=34*(1-smooth((depth+.035*a)/.1))*clamp(.65+b+ripple);
    // Shade the moving face relative to a flat receiver. Use the
    // resolved slope for light, leaving small ripples to the reflection.
    let face=1,cap=0;
    if(slopeX||slopeZ||compression){
      const incidence=(beamY+slopeX*beamX+slopeZ*beamZ)/Math.sqrt(1+slopeX*slopeX+slopeZ*slopeZ);
      const direct=beamWeight*(sy>0?1:moonTransmission);
      const slopeLight=direct*(clamp(incidence)-clamp(beamY));
      face=Math.max(.56,Math.min(1.47,1+1.28*slopeLight+.72*compression));
      // Project the slope along the local swell. Let compressed water
      // on its rear face retain a broken edge of bubbles. Reuse the
      // advected ripple field, with no foam in an uncompressed trough.
      if(compression>.045){
        const crest=smooth((compression-.094)/.133);
        const down=axis?slopeX*axis[0]+slopeZ*axis[1]:slopeZ;
        const tail=.42*smooth((compression-.045)/.113)*smooth((-down-.025)/.16);
        const bubbles=smooth((.31+.35*swell+.37*b+.24*ripple+.12*capillary)/.67);
        cap=Math.max(crest,tail)*(.25+.68*bubbles);
      }
    }
    const gloss=foam+wind*(6*a+4*ripple+5*capillary);
    out[0]=(mix(face*(8+shallow*(132+25*bed)),67+123*haze,fresnel)+gloss)*daylight;
    out[1]=(mix(face*(50+shallow*(93+23*bed)),125+80*haze,fresnel)+gloss)*daylight;
    out[2]=(mix(face*(67+shallow*(47+17*bed)),176+44*haze,fresnel)+gloss)*daylight+4;
    for(let i=0;i<3;i++){
      const reflected=out[i]+sparkle*sunRGB[i]*daylight;
      const white=(207+12*i)*daylight*(.78+.22*face);
      out[i]=mix(glitter?Math.sqrt(reflected*reflected+glitter*moonRGB[i]):reflected,white,cap);
    }
    out[3]=y;out[4]=fresnel*(1-cap);out[5]=daylight;
  }

  function prepare(x,z){
    if(Math.abs(x-fx)>16||Math.abs(z-fz)>16){
      fx=32*Math.round(x/32);fz=32*Math.round(z/32);
      shadeMap.fill(0);
      forest=[];
      function plant(point,y,h,seed,type,family=0,spread=1){
        const {x,z}=point;
        forest.push({x,y,z,h,seed,type,family,spread});
        if(type==='rock'){
          shadow(x,z,h*1.48,139);
          const length=h/Math.max(.32,sy);
          shadow(x-.55*sx*length,z-.55*sz*length,h*.96,98);
        }
        else if(Math.abs(x-fx)<86&&Math.abs(z-fz)<86){
          shadow(x,z,h*.18*spread,127);
          for(let a=.14;a<.98;a+=.1){
            const s=a*h/Math.max(.32,sy);
            shadow(x-sx*s,z-sz*s,.24*h*spread*(1-a)+.26,106-47*a);
          }
        }
      }
      stand(fx,fz,178,62,plant);
    }
    if(Math.abs(x-mx)>4||Math.abs(z-mz)>4){
      mx=8*Math.round(x/8);mz=8*Math.round(z/8);
      meadow=[];
      if(polar>.95)return;
      visit(mx,mz,.37,17,332377,(p,rand,seed)=>{
        const y=frame.height(p.x,p.z);
        if(y<.08||y>1030)return;
        const path=p.sign>0&&Math.abs(p.v)<150?trailDistance(p.u,p.v):2;
        const cover=smooth((path+.15*rand()-.61)/.39)*smooth((y-.1)/.8)*(1-smooth((y-450)/530))*(1-polar);
        const patch=noise(p.u*.5+p.v*.14,p.v*.36-p.u*.31);
        const h=(.12+.31*rand())*cover*clamp(.78+.46*patch)*region.pasture;
        if(h>.03)meadow.push({x:p.x,y,z:p.z,h,seed,type:'grass'});
        else if(y<2||rand()<.22)meadow.push({x:p.x,y,z:p.z,h:.014+.058*rand()**2,seed,type:'rock'});
      });
    }
  }

  function scatter(x,z,radius,callback){
    prepare(x,z);
    for(const entries of [forest,meadow])for(const p of entries){
      if((p.x-x)**2+(p.z-z)**2<=radius*radius)callback(p.x,p.z,p.y,p.h,p.type,p.seed,p.family);
    }
  }

  function drawVegetation({x,z,yaw,project,depths,image,width,height,focal,time}){
    prepare(x,z);
    const root=new Float64Array(3),tip=new Float64Array(3),twig=new Float64Array(3);
    const rightX=Math.cos(yaw),rightZ=Math.sin(yaw),side=rightX*sx+rightZ*sz;
    function put(i,j,d,r,g,b,coverage){
      if(i<0||j<0||i>=width||j>=height||d<=.04)return;
      const k=j*width+i;
      if(d>depths[k]+.001)return;
      if(coverage>.48)depths[k]=d;
      image[4*k]=mix(image[4*k],r,coverage);
      image[4*k+1]=mix(image[4*k+1],g,coverage);
      image[4*k+2]=mix(image[4*k+2],b,coverage);
    }
    // A tapered stroke advances along the dominant axis. Blend edge
    // pixels and update their depth only when the blade covers its centre.
    function stroke(u,v,d,U,V,D,thickness,r,g,b){
      const pad=thickness+1;
      if(Math.max(u,U)<-pad||Math.min(u,U)>width+pad||Math.max(v,V)<-pad||Math.min(v,V)>height+pad)return;
      const dx=U-u,dy=V-v,vertical=Math.abs(dy)>Math.abs(dx);
      const n=Math.max(1,Math.ceil(Math.abs(vertical?dy:dx)));
      if(n>4096)return;
      for(let k=0;k<=n;k++){
        const f=k/n,a=u+f*dx,c=v+f*dy,q=d+f*(D-d);
        const radius=Math.min(19,thickness*(1-.76*f))+.42;
        const across=vertical?a:c,major=Math.floor(vertical?c:a);
        const tone=.61+.42*f;
        for(let l=Math.floor(across-radius);l<=across+radius;l++){
          const alpha=clamp(radius+.22-Math.abs(l+.5-across));
          if(alpha>0)put(vertical?l:major,vertical?major:l,q,r*tone,g*tone,b*tone,alpha);
        }
      }
    }

    function grass(p,rnd){
      const d=root[2],heightPx=focal*p.h/d;
      if(heightPx<1.1||d<.3||d>13.7)return;
      const x0=root[0],y0=root[1];
      if(x0< -heightPx||x0>width+heightPx||y0< -heightPx||y0>height+heightPx)return;
      const sway=heightPx*(.085*Math.sin(1.7*time+.86*p.z+1.6*p.x)+.05*side);
      const dry=rnd()<.18+.78*aridity-.14*tropical;
      const light=(.56+.56*rnd())*daylight;
      const blades=Math.min(18,Math.ceil(3+heightPx*.55));
      for(let i=0;i<blades;i++){
        const r=rnd()-.5,len=heightPx*(.51+.65*rnd());
        const x1=x0+r*heightPx*.96,y1=y0+heightPx*(.18*rnd()-.025);
        const bend=sway+len*(.86*r+.68*(rnd()-.5));
        const gain=light*(.64+.59*rnd());
        const red=gain*(dry?163:114),green=gain*(dry?135:123),blue=gain*(dry?80:63);
        const width=.31+heightPx*.009;
        if(heightPx<11)stroke(x1,y1,d,x1+bend,y1-len,d,width,red,green,blue);
        else{
          const xm=x1+.37*bend,ym=y1-.66*len;
          stroke(x1,y1,d,xm,ym,d,width,red*.84,green*.84,blue*.84);
          stroke(xm,ym,d,x1+bend,y1-len,d,width*.62,red,green,blue);
        }
      }
    }

    function stone(p,rnd){
      const radius=Math.min(2*width,focal*p.h/root[2]);
      if(radius<.5)return;
      const cx=root[0],cy=root[1]-.12*radius,ry=radius*(.54+.43*rnd());
      const shade=(.68+.54*rnd())*daylight*(p.y<.34?.72:1);
      const tilt=(rnd()-.5)*.51;
      const slope=(rnd()-.5)*.63,top=.59+.38*rnd(),chip=.54+.35*rnd();
      const x0=Math.max(0,Math.floor(cx-1.25*radius)),x1=Math.min(width-1,cx+1.25*radius);
      const y0=Math.max(0,Math.floor(cy-1.3*ry)),y1=Math.min(height-1,cy+1.3*ry);
      for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++){
        const u=(i+.5-cx)/radius,v=(cy-j-.5)/ry+tilt*u;
        const e=1-u*u-v*v;
        if(e<-.21)continue;
        const ridge=noise(2.4*u+p.x+.61*v,2.7*v+p.z-.56*u);
        const cap=top-v+slope*u,cut=chip-.76*u-.54*v;
        const face=Math.min(e+.23*ridge,cap,cut)+.09*noise(p.z+7*u,9*v+p.x);
        if(face<=0)continue;
        const k=Math.sqrt(face);
        const strata=noise(p.x+u*5-3*v,p.z+11*v+u*4+.56*ridge);
        const grain=radius>6?noise(31*v-17*u+p.z,25*u+13*v-p.x):0;
        const light=shade*(.48+.55*clamp(side*u+.67*v+.34*k+.27*ridge+.18*strata)
          +.22*ridge+.21*grain+.13*strata+(cap<e&&cap<cut?.17:cut<e?-.11:0));
        const cover=smooth((p.y-815)/265);
        const powder=cover*smooth((v+.23*ridge+.08*grain+.31*k-.47)/.24);
        const ice=daylight*(.65+.25*sy+.1*ridge+.043*grain+.09*side*u);
        put(i,j,root[2]-p.h*k,mix(142*light+10*strata,204*ice,powder),
          mix(134*light+3,214*ice,powder),mix(119*light+11,230*ice,powder),clamp(face*radius));
      }
    }

    function crown(p,rnd){
      const size=focal*p.h/root[2],d=root[2];
      if(size<2||d<.15)return;
      const leanX=.043*(rnd()-.5),leanZ=.043*(rnd()-.5),hue=.82+.38*rnd();
      if(!project(p.x+leanX*p.h,p.y+p.h,p.z+leanZ*p.h,tip))return;
      const pad=size*.35;
      if(Math.max(root[0],tip[0])< -pad||Math.min(root[0],tip[0])>width+pad||
        Math.max(root[1],tip[1])< -pad||Math.min(root[1],tip[1])>height+pad)return;
      stroke(root[0],root[1]+2,d,tip[0],tip[1],tip[2],size*.016,96*daylight,73*daylight,51*daylight);
      if(size>96){
        const bark=randomStream(p.seed^810);
        for(let i=0;i<48;i++){
          const v=bark()*.58,t=v+.026+bark()*.16,u=bark()-.5;
          const c=(.54+clamp(.19+side*u)*.8+.55*bark())*daylight;
          const shift=.028*size*u;
          stroke(mix(root[0],tip[0],v)+shift,mix(root[1],tip[1],v),mix(d,tip[2],v)-.02,
            mix(root[0],tip[0],t)+shift*.91,mix(root[1],tip[1],t),mix(d,tip[2],t)-.02,
            .68,105*c,83*c,59*c);
        }
      }
      const broad=p.family===1;
      const bare=(broad?.38:p.family===2?.29:.15)+.19*rnd(),tiers=Math.min(24,Math.max(5,Math.round(size*.29)));
      const turn=tau*rnd(),spread=(.16+.093*rnd())*p.spread;
      for(let j=0;j<tiers;j++){
        const f=bare+(1-bare)*(j+.3*rnd())/tiers;
        const crown=(f-bare)/(1-bare);
        const radius=p.h*spread*(broad?Math.sqrt(4*crown*(1-crown)):(1.07-f)**.72);
        const ax=p.x+leanX*p.h*f,ay=p.y+p.h*f,az=p.z+leanZ*p.h*f;
        if(!project(ax,ay,az,tip))continue;
        const branches=size>62?6:3;
        for(let l=0;l<branches;l++){
          const a=turn+j*2.39996+(l+.47*rnd())*tau/branches;
          const vx=Math.cos(a),vz=Math.sin(a),reach=radius*(.54+.51*rnd());
          const drop=reach*((broad?.06:.32)-.46*f+.21*rnd());
          if(!project(ax+reach*vx,ay-drop,az+reach*vz,twig))continue;
          const gain=hue*daylight*(.49+.54*rnd())*(.59+.69*clamp(.27+vx*sx+vz*sz)+.36*f);
          const r=gain*(broad?81-29*tropical:67),g=gain*(broad?110:87),b=gain*48;
          const x0=tip[0],y0=tip[1],z0=tip[2];
          const dx=twig[0]-x0,dy=twig[1]-y0,dz=twig[2]-z0;
          stroke(x0,y0,z0,twig[0],twig[1],twig[2],Math.min(3,size*.019),r,g,b);
          if(size<26)continue;
          const span=focal*reach/d;
          const n=Math.min(62,Math.ceil(span*1.1));
          for(let k=0;k<n;k++){
            const t=(k+.8*rnd())/n;
            const x1=x0+dx*t,y1=y0+dy*t,z1=z0+dz*t;
            const needle=(.28+.85*rnd())*span*(.23-.13*t);
            const sign=k%2?1:-1;
            const run=needle*(.38*vx+sign*.83);
            const hang=needle*(.21+.89*rnd()-.49*t);
            const sun=.87+.66*rnd();
            stroke(x1,y1,z1,x1+run,y1+hang,z1-.003,Math.min(1.7,.45+span*.024),r*sun,g*sun,b*sun);
            if(span>8)stroke(x1+.39*run,y1+.39*hang,z1-.004,x1+run*1.14,y1-.35*needle,
              z1-.006,.39+span*.016,r*sun,g*sun,b*sun);
          }
        }
      }
    }

    let seed=0;
    const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    for(const entries of [forest,meadow])for(const p of entries){
      if(!project(p.x,p.y,p.z,root))continue;
      seed=p.seed;
      if(p.type==='pine')crown(p,rand);
      else if(p.type==='rock')stone(p,rand);
      else grass(p,rand);
    }
  }
  return {shade,water,scatter,prepare,drawVegetation};
}
