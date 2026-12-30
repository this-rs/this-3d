import {worldFrame} from './world.js';
import {radius} from './site.js';
import {createCloudField} from './software-clouds.js';
import {createSoftwareBiome} from './software-biome.js';
import {drawDiscs,initialSun} from './software-light.js';
import {projectSun} from '../../src/solar-position.js';
import {oceanSpectrum} from '../../src/ocean.js';
import {createSeaFlow} from './sea-flow.js';
import {oceanGrid} from './ocean-grid.js';
import {smooth} from '../../presentation/planet-rings.js';

export function groundHeight(frame,x,z){
  return frame.height(x,z);
}

// World-aligned rings, one texel of padding for central differences.
// The toroidal cache only evaluates newly exposed rows when walking.
const half=72,side=2*half+1,span=side+2,stride=10,near=.04;
const sag=1/(2*radius);
const clamp=t=>Math.max(0,Math.min(1,t));
function grid(frame,step){
  return {frame,step,elevation:new Float32Array(span*span),x:Infinity,z:Infinity};
}
function move(tile,x,z){
  const u=x-half-1,v=z-half-1;
  if(u===tile.x&&v===tile.z)return;
  for(let j=v;j<v+span;j++){
    const row=((j%span+span)%span)*span;
    for(let i=u;i<u+span;i++){
      if(j>=tile.z&&j<tile.z+span&&i>=tile.x&&i<tile.x+span)continue;
      tile.elevation[row+(i%span+span)%span]=NaN;
    }
  }
  tile.x=u;tile.z=v;
}
function sample(tile,i,j){
  const k=((j%span+span)%span)*span+(i%span+span)%span;
  if(Number.isNaN(tile.elevation[k]))
    tile.elevation[k]=groundHeight(tile.frame,i*tile.step,j*tile.step);
  return tile.elevation[k];
}

// Pixel centres are expressed in the common full frame. Even at a
// quadrant boundary both workers see the same triangles and edge ties.
export function groundRenderer(clouds=createCloudField()){
  let frame,biome,rings,depths,slopes,sky,pose,terrainDepth,lighting;
  let state,spectrum,waves,seaGrid,flow;
  const vertices=new Float64Array(stride*(side*side+2));
  const starts=new Int16Array(side),ends=new Int16Array(side);
  const color=new Float64Array(6),sampleAir=new Float64Array(4);
  const directions=192,rows=48,tau=2*Math.PI;
  const reflection=new Float32Array(directions*rows*3),ready=new Uint8Array(directions);
  const bank=new Float64Array(3);
  return function render(view,id,output){
    const {width,height,focal,time,ground,sky:celestial}=view;
    const {lat,lon,x,y:eyeY,z,pitch,yaw}=ground;
    if(!frame||frame.lat!==lat||frame.lon!==lon){
      frame=worldFrame(lat,lon);
      flow=state=spectrum=undefined;
      biome=undefined;
      rings=new Map();
    }
    if(state!==view.sea){
      state=view.sea;
      spectrum=state&&state!=='lake'?oceanSpectrum(state,flow??=createSeaFlow(frame.basis)):null;
    }
    if(spectrum)flow.setWeather(view.waveTime??0,time);
    const drift=spectrum?flow.sample(view.waveTime??0):null;
    if(!biome||lighting?.phase!==celestial?.phase||lighting?.sun.some((v,i)=>v!==celestial?.sun[i])){
      biome=createSoftwareBiome(frame,celestial);
      lighting=celestial;
    }
    const size=width*height;
    if(depths?.length!==size){
      depths=new Float32Array(size);
      terrainDepth=new Float32Array(size);
      slopes=new Float32Array(2*size);
    }
    const image=new Uint8ClampedArray(output?.byteLength===4*size?output:4*size);
    const ox=id&1?0:width,oy=id&2?0:height;
    const sy=Math.sin(yaw),cy=Math.cos(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch);
    // Transform to camera coordinates before the perspective divide.
    function project(a,b,c,out){
      a-=x;b-=eyeY;c-=z;
      const front=sy*a-cy*c,d=cp*front+sp*b;
      out[0]=ox+focal*(cy*a+sy*c)/d;
      out[1]=oy+focal*(sp*front-cp*b)/d;
      out[2]=d;
      return d>near;
    }
    const P=vertices;
    function put(k,u,v,d,nx,nz,compression=0){
      P[k]=u;P[k+1]=v;P[k+2]=d;
      P[k+3]=ox+u/d;P[k+4]=oy+v/d;P[k+5]=1/d;
      P[k+6]=nx;P[k+7]=nz;
      P[k+8]=(u< -ox*d?1:0)|(u>(width-ox)*d?2:0)|
        (v< -oy*d?4:0)|(v>(height-oy)*d?8:0)|(d<near?16:0);
      P[k+9]=compression;
    }
    function clip(a,b,k){
      const t=(near-P[a+2])/(P[b+2]-P[a+2]);
      put(k,P[a]+t*(P[b]-P[a]),P[a+1]+t*(P[b+1]-P[a+1]),near,
        P[a+6]+t*(P[b+6]-P[a+6]),P[a+7]+t*(P[b+7]-P[a+7]),P[a+9]+t*(P[b+9]-P[a+9]));
    }
    function triangle(a,b,c){
      if(P[a+8]&P[b+8]&P[c+8])return;
      // Rotate so vertex a is alone on its side of the near plane.
      if((P[a+8]|P[b+8]|P[c+8])&16){
        if((P[a+2]<near)===(P[b+2]<near)){const t=a;a=c;c=t;}
        else if((P[a+2]<near)===(P[c+2]<near)){const t=a;a=b;b=t;}
        const i=side*side*stride,j=i+stride;
        clip(a,b,i);clip(a,c,j);
        if(P[a+2]<near){raster(i,b,c);raster(i,c,j);}
        else raster(a,i,j);
      }else raster(a,b,c);
    }
    function raster(a,b,c){
      const ax=P[a+3],ay=P[a+4],bx=P[b+3],by=P[b+4],cx=P[c+3],cy=P[c+4];
      const left=Math.max(0,Math.ceil(Math.min(ax,bx,cx)-.5));
      const top=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5));
      const right=Math.min(width-1,Math.floor(Math.max(ax,bx,cx)-.5));
      const bottom=Math.min(height-1,Math.floor(Math.max(ay,by,cy)-.5));
      if(left>right||top>bottom)return;
      const det=(bx-ax)*(cy-ay)-(cx-ax)*(by-ay);
      if(Math.abs(det)<1e-10)return;
      const dx=(cy-ay)/det,dy=(ax-cx)/det,ex=(ay-by)/det,ey=(bx-ax)/det;
      for(let j=top;j<=bottom;j++){
        let u=(left+.5-ax)*dx+(j+.5-ay)*dy;
        let v=(left+.5-ax)*ex+(j+.5-ay)*ey;
        for(let i=j*width+left,end=j*width+right;i<=end;i++,u+=dx,v+=ex){
          if(u<-.000001||v<-.000001||u+v>1.000001)continue;
          const A=(1-u-v)*P[a+5],B=u*P[b+5],C=v*P[c+5],d=1/(A+B+C);
          if(d>=depths[i])continue;
          depths[i]=d;
          const nx=(A*P[a+6]+B*P[b+6]+C*P[c+6])*d;
          const nz=(A*P[a+7]+B*P[b+7]+C*P[c+7])*d;
          if(drawingSea){
            waves[3*i]=nx;
            waves[3*i+1]=nz;
            waves[3*i+2]=(A*P[a+9]+B*P[b+9]+C*P[c+9])*d;
          }else{
            slopes[2*i]=nx;
            slopes[2*i+1]=nz;
          }
        }
      }
    }

    const clearance=Math.max(0,eyeY-Math.max(0,groundHeight(frame,x,z)));
    const lift=.48*clearance;
    const first=Math.max(-4,Math.floor(Math.log2(Math.max(.01,lift)/(half-2)))+1);
    // Water and moving vegetation write to the live depth buffer. Keep
    // an immutable copy of the ground, including its underwater portions,
    // so a weather tick only reshades the visible samples.
    const key=[lat,lon,x,eyeY,z,yaw,pitch,id,width,height,focal];
    let drawingSea=false;
    if(pose&&key.every((v,i)=>pose[i]===v))depths.set(terrainDepth);
    else{
      depths.fill(Infinity);
      drawRings();
      terrainDepth.set(depths);
      pose=key;
    }
    if(spectrum&&eyeY<1800){
      // Reuse the terrain rasterizer and depth test. Each worker needs
      // only its own half-disc. The central meridian is shared exactly.
      if(waves?.length!==3*size)waves=new Float32Array(3*size);
      drawingSea=true;
      const seconds=view.waveTime??0,sign=id&1?1:-1;
      const follow=spectrum.sample(x,z,seconds).wave*clamp(1-eyeY/12);
      const altitude=smooth((1800-eyeY)/850);
      const wave={};
      const {points,triangles}=seaGrid??=oceanGrid(true);
      // The visible horizontal wedge is independent of wave height.
      // As for the terrain, keep a full diagonal of padding so a vertex
      // outside the wedge can still support a triangle on its edge.
      const lo=cp-Math.max(sp*oy,sp*(oy-height))/focal;
      const hi=cp-Math.min(sp*oy,sp*(oy-height))/focal;
      const sideLimit=lo>=0?lo:hi<=0?-hi:0;
      const forwardLimit=lo>=0?width/focal:hi<=0?-width/focal:0;
      const guard=2*Math.hypot(sideLimit,forwardLimit);
      for(let i=0,k=0;i<points.length;i+=3,k+=stride){
        const right=sign*points[i],front=points[i+2],r2=front*front+right*right;
        if(forwardLimit*front+guard*points[i+1]<sideLimit*points[i]){
          P[k+8]=32;
          continue;
        }
        const gain=altitude*smooth((2000-Math.sqrt(r2))/1000);
        const a=sy*front+cy*right,c=-cy*front+sy*right;
        wave.wave=wave.slopeX=wave.slopeZ=wave.vertical=wave.currentX=wave.currentZ=0;
        spectrum.sample(x+a,z+c,seconds,wave,points[i+1]);
        const b=(wave.wave-follow)*gain-eyeY-r2*sag;
        put(k,focal*right,focal*(sp*front-cp*b),cp*front+sp*b,
          -wave.slopeX*gain,-wave.slopeZ*gain,wave.compression*gain);
      }
      for(let i=0;i<triangles.length;i+=3){
        const a=stride*triangles[i],b=stride*triangles[i+1],c=stride*triangles[i+2];
        if(!((P[a+8]|P[b+8]|P[c+8])&32))triangle(a,b,c);
      }
    }

    function drawRings(){
      // Intersect this quadrant's viewing cone with the horizontal plane
      // before sampling any terrain. One diagonal of padding includes
      // every triangle crossing a frustum edge, even above a sheer cliff.
      const slope=width/focal;
      const forwardMin=cp-Math.max(sp*oy,sp*(oy-height))/focal;
      const forwardMax=cp-Math.min(sp*oy,sp*(oy-height))/focal;
      const margin=1.5*Math.sqrt(slope*slope+Math.max(forwardMin**2,forwardMax**2));
      const sign=id&1?1:-1;
      const planes=[[sign*cy,sign*sy,1.5]];
      if(forwardMin>=0)planes.push([slope*sy-forwardMin*sign*cy,-slope*cy-forwardMin*sign*sy,margin]);
      if(forwardMax<=0)planes.push([forwardMax*sign*cy-slope*sy,forwardMax*sign*sy+slope*cy,margin]);
      let ax,az;
      for(let level=first;level<=10;level++){
        const step=2**level;
        const mx=2*Math.floor(.5*x/step),mz=2*Math.floor(.5*z/step);
        let tile=rings.get(level);
        if(!tile){tile=grid(frame,step);rings.set(level,tile);}
        move(tile,mx,mz);
        const left=mx-half,top=mz-half;
        for(let j=0;j<side;j++){
          const v=top+j,c=v*step-z;
          let lo=0,hi=side-1;
          for(const [dx,dz,bias] of planes){
            const value=dz*c/step+bias;
            if(dx>0)lo=Math.max(lo,Math.ceil(x/step-left-value/dx));
            else if(dx<0)hi=Math.min(hi,Math.floor(x/step-left-value/dx));
            else if(value<0)hi=-1;
          }
          starts[j]=Math.min(side,lo);ends[j]=Math.max(-1,hi);
          for(let i=lo;i<=hi;i++){
            const u=left+i;
            if(level>first&&u>ax&&v>az&&u<ax+half&&v<az+half)continue;
            const a=u*step-x,front=sy*a-cy*c,right=cy*a+sy*c;
            let h=sample(tile,u,v);
            // Collapse odd vertices onto the parent triangle before each
            // level switch. Edge vertices are exactly collinear at the join.
            const edge=Math.max(Math.abs(a),Math.abs(c),lift)/step;
            if(edge>half-7&&((u|v)&1)){
              const t=clamp((edge-half+7)/5),du=u&1,dv=v&1;
              const parent=.5*(sample(tile,u-du,v-dv)+sample(tile,u+du,v+dv));
              h+=t*t*(3-2*t)*(parent-h);
            }
            const b=h-eyeY-(a*a+c*c)*sag;
            put((j*side+i)*stride,focal*right,focal*(sp*front-cp*b),cp*front+sp*b,
              (sample(tile,u-1,v)-sample(tile,u+1,v))/(2*step),
              (sample(tile,u,v-1)-sample(tile,u,v+1))/(2*step));
          }
        }
        for(let j=0;j<side-1;j++){
          const stop=Math.min(ends[j],ends[j+1]);
          for(let i=Math.max(starts[j],starts[j+1]);i<stop;i++){
            const u=left+i,v=top+j;
            if(level>first&&u>=ax&&v>=az&&u<ax+half&&v<az+half)continue;
            const p=(j*side+i)*stride,q=p+side*stride;
            triangle(p,p+stride,q+stride);triangle(p,q+stride,q);
          }
        }
        ax=left/2;az=top/2;
      }
    }

    function heightAt(a,c){
      const r=Math.max(Math.abs(a),Math.abs(c));
      const level=Math.max(first,Math.ceil(Math.log2(Math.max(.01,r)/(half-3))));
      const tile=rings.get(level);
      if(!tile)return -120;
      const step=2**level;
      const u=(x+a)/step,v=(z+c)/step,i=Math.floor(u),j=Math.floor(v);
      return (1-v+j)*((1-u+i)*sample(tile,i,j)+(u-i)*sample(tile,i+1,j))+
        (v-j)*((1-u+i)*sample(tile,i,j+1)+(u-i)*sample(tile,i+1,j+1));
    }
    // Sample the same moving shell as the orbital camera. All quadrants
    // share the optical axis as their lattice origin, including after
    // resizing. Only integrate corners used by unobstructed sky pixels.
    const m=frame.basis,spacing=view.moving?3:2,columns=Math.ceil(width/spacing)+1;
    const skySize=4*columns*(Math.ceil(height/spacing)+1);
    if(sky?.length!==skySize)sky=new Float32Array(skySize);
    sky.fill(-1);
    const planetY=radius+eyeY-(x*x+z*z)*sag;
    const X=x*m[0]+planetY*m[3]+z*m[6],Y=x*m[1]+planetY*m[4]+z*m[7],Z=x*m[2]+planetY*m[5]+z*m[8];
    const [lx,ly,lz]=celestial?.sun??projectSun(m,initialSun);
    const daylight=clamp(.19+2.25*(ly+.18));
    const night=celestial?.moonlight??0;
    const light=daylight*Math.sqrt(1-.97*(celestial?.solarEclipse??0))+(1-daylight)*.12*night;
    clouds.setTime(time,view.solar,celestial);
    let moonTransmission=1;
    if(night>0&&celestial.moon[1]>0&&daylight<1){
      const [a,b,c]=celestial.moon;
      clouds.trace(X,Y,Z,a*m[0]+b*m[3]+c*m[6],a*m[1]+b*m[4]+c*m[7],
        a*m[2]+b*m[5]+c*m[8],Infinity,.001,sampleAir);
      moonTransmission=sampleAir[3];
    }
    function corner(i,j){
      const k=4*(i+j*columns);
      if(sky[k+3]>=0)return k;
      const u=(id&1?i:-i)*spacing/focal,v=(id&2?-j:j)*spacing/focal;
      const forward=cp-sp*v,inv=1/Math.sqrt(1+u*u+v*v);
      const a=(sy*forward+cy*u)*inv,b=(sp+cp*v)*inv,c=(-cy*forward+sy*u)*inv;
      clouds.trace(X,Y,Z,a*m[0]+b*m[3]+c*m[6],a*m[1]+b*m[4]+c*m[7],
        a*m[2]+b*m[5]+c*m[8],Infinity,spacing/focal,sampleAir);
      sky.set(sampleAir,k);
      return k;
    }
    const {shade,water,drawVegetation}=biome;
    biome.prepare?.(x,z);
    // Reflect distant slopes from the virtual eye below the water. Walk
    // each requested azimuth front-to-back, retaining only elevations not
    // hidden by a closer slope. The normal of each ripple selects a row.
    ready.fill(0);
    function mirror(i){
      i%=directions;
      const start=i*rows*3;
      if(ready[i])return start;
      ready[i]=1;
      reflection.fill(0,start,start+rows*3);
      const a=Math.sin(tau*i/directions),c=-Math.cos(tau*i/directions);
      let row=0;
      for(let d=80;d<19000&&row<rows;d*=1.067){
        const u=a*d,v=c*d,h=heightAt(u,v);
        if(h<=0)continue;
        const rise=h+eyeY-d*d*sag;
        const top=Math.min(rows,80*rise/Math.sqrt(d*d+rise*rise));
        if(row>=top)continue;
        const step=d*.057;
        const nx=(h-heightAt(u+step,v))/step,nz=(h-heightAt(u,v+step))/step;
        const ny=1/Math.sqrt(1+nx*nx+nz*nz);
        shade(x+u,z+v,h,nx*ny,ny,nz*ny,step,time,bank);
        const transmission=Math.exp(-d/14200);
        for(;row<top;row++){
          const k=start+3*row;
          const f=row/(80*.63),haze=1-f*f*(3-2*f);
          reflection[k]=transmission*bank[0]+light*(172*(1-transmission)-67-123*haze);
          reflection[k+1]=transmission*bank[1]+light*(198*(1-transmission)-125-80*haze);
          reflection[k+2]=transmission*bank[2]+light*(219*(1-transmission)-176-44*haze);
        }
      }
      return start;
    }
    for(let j=0,k=0;j<height;j++){
      const v=(oy-j-.5)/focal,front=cp-v*sp,b=sp+v*cp;
      for(let i=0;i<width;i++,k++){
        const u=(i+.5-ox)/focal,a=sy*front+cy*u,c=-cy*front+sy*u;
        const len=Math.sqrt(1+u*u+v*v);
        const horizontal=a*a+c*c;
        const disc=b*b-4*eyeY*horizontal*sag;
        const surface=b<0&&disc>0?2*eyeY/(-b+Math.sqrt(disc)):Infinity;
        let d=depths[k];
        const displaced=drawingSea&&d<terrainDepth[k];
        if(displaced||surface<d){
          if(!displaced)d=depths[k]=surface;
          water(x+a*d,z+c*d,Math.max(.001,-heightAt(a*d,c*d)),a/len,b/len,c/len,d/focal,
            spectrum?view.waveTime??0:time,color,spectrum?.params[3]??1,
            displaced?waves[3*k]:0,displaced?waves[3*k+1]:0,displaced?waves[3*k+2]:0,moonTransmission,drift,flow?.axis);
          if(eyeY<60&&color[3]<.58){
            const u=Math.atan2(a,-c)*directions/tau+directions,v=color[3]*80;
            const i=Math.floor(u),j=Math.floor(v),t=u-i,s=v-j;
            const A=mirror(i)+3*j,B=mirror(i+1)+3*j;
            const gain=color[4]*clamp((60-eyeY)/40)*clamp((.58-color[3])*10);
            for(let n=0;n<3;n++)color[n]+=gain*((1-s)*((1-t)*reflection[A+n]+t*reflection[B+n])+
              s*((1-t)*reflection[A+3+n]+t*reflection[B+3+n]));
          }
        }else if(d!==Infinity){
          const nx=slopes[2*k],nz=slopes[2*k+1],ny=1/Math.sqrt(1+nx*nx+nz*nz);
          const h=eyeY+b*d+horizontal*d*d*sag;
          shade(x+a*d,z+c*d,h,nx*ny,ny,nz*ny,d/focal,time,color);
        }else{
          const up=Math.max(0,b/len),blue=Math.sqrt(up);
          const glow=Math.max(0,(lx*a+ly*b+lz*c)/len)**12;
          color[0]=(175-123*blue+glow*103)*light;
          color[1]=(201-75*blue+glow*73)*light;
          color[2]=(219-24*blue+glow*50)*light;
          if(celestial)drawDiscs(color,0,celestial,a/len,b/len,c/len,focal);
          const p=Math.abs(i+.5-ox)/spacing,q=Math.abs(oy-j-.5)/spacing;
          const l=Math.floor(p),t=Math.floor(q),s=p-l,r=q-t;
          const A=corner(l,t),B=corner(l+1,t),C=corner(l,t+1),D=corner(l+1,t+1);
          const haze=clamp(up*11);
          let visibility=1;
          for(let n=3;n>=0;n--){
            const value=(1-r)*((1-s)*sky[A+n]+s*sky[B+n])+r*((1-s)*sky[C+n]+s*sky[D+n]);
            if(n===3)visibility=1-haze*(1-value);
            else color[n]=color[n]*visibility+haze*value;
          }
        }
        image[4*k]=color[0];image[4*k+1]=color[1];image[4*k+2]=color[2];image[4*k+3]=255;
      }
    }
    drawVegetation({x,z,eyeY,yaw,pitch,id,project,depths,image,width,height,focal,time});
    for(let k=0;k<size;k++){
      const d=depths[k];
      if(d===Infinity)continue;
      const air=1-Math.exp(-d/14200);
      image[4*k]+=air*(172*light-image[4*k]);
      image[4*k+1]+=air*(198*light-image[4*k+1]);
      image[4*k+2]+=air*(219*light-image[4*k+2]);
    }
    return image.buffer;
  };
}
