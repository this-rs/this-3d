import {test} from 'node:test';
import {ok,deepEqual} from 'node:assert/strict';
import {radius as R} from '../examples/descent/site.js';
import {worldFrame} from '../examples/descent/world.js';
import {createCloudField} from '../examples/descent/software-clouds.js';

const {trace,setTime}=createCloudField(),out=new Float64Array(4);
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const difference=(a,b)=>mean(a.map((x,i)=>Math.abs(x-b[i])));

function opacity(x,h,z,dx=0,dy=-1,dz=0,distance=Infinity,angle=0){
  trace(x,R+h,z,dx,dy,dz,distance,angle,out);
  const a=1-out[3];
  ok(a>=0&&a<=1);
  for(let i=0;i<3;i++)ok(out[i]>=0&&out[i]<=255*a+1e-8,'Premultiplied colour');
  return a;
}

test('CPU clouds clip against terrain, sky, and the lens inside the shell',()=>{
  setTime(0);
  const full=opacity(0,11000,0);
  ok(full>.5&&full<1,'Expected a bank over the landing column');
  let previous=0;
  for(let depth=0;depth<=7500;depth+=125){
    const upper=opacity(0,11000,0,0,-1,0,depth);
    const lower=opacity(0,11000-depth,0);
    ok(upper>=previous,'Extending the ray removed cloud');
    ok(Math.abs((1-upper)*(1-lower)-(1-full))<1e-7,'Inconsistent optical path through the eye');
    previous=upper;
  }
  ok(opacity(0,11000,0,0,-1,0,190)===0);
  ok(opacity(0,11000,0,0,1,0)===0);
  ok(opacity(0,1000,0)===0);
  ok(opacity(0,1000,0,0,1,0)>.5);
  ok(opacity(0,6800,0,1,0,0,650)>0);
});

function columns(seconds,x=0,z=0){
  setTime(seconds);
  return Float64Array.from({length:32**2},(_,i)=>
    opacity(((i%32)-15.5)*2000+x,25000,((i>>5)-15.5)*2000+z));
}

test('a solar eclipse dims the cloud bank without changing its water or opacity',()=>{
  const overhead=[0,1,0];
  setTime(0,overhead);
  const a=opacity(0,11000,0),light=out[0];
  setTime(0,overhead,{solarEclipse:1});
  ok(opacity(0,11000,0)===a&&out[0]<light*.3);
  setTime(0,overhead);
  ok(opacity(0,11000,0)===a&&out[0]===light);
});

test('CPU weather travels with the pressure system and is independent of camera history',()=>{
  const base=columns(0),later=columns(120);
  ok(mean(base)>.1&&mean(base)<.9);
  ok(Math.max(...base)>.8&&Math.min(...base)<.02,'Expected banks and gaps');
  const drift=difference(later,base);
  ok(drift>.04);
  const downwind=difference(columns(120,120*16,120*7),base);
  ok(downwind<.5*drift,'Following the local wind should recover the same cloud bank');
  const step=difference(base,columns(1/60)),second=difference(base,columns(1));
  ok(step>0&&step<second&&second<.05);
  ok(difference(columns(900),base)>.1);
  opacity(540000,13500000,21000,0,-1,0,Infinity,1/480);
  deepEqual(columns(120),later);
  deepEqual(columns(0),base);
});

test('convective cells do not tile the sky across a 128 km regional front',()=>{
  setTime(0);
  const [ex,ey,ez,x,y,z,sx,sy,sz]=worldFrame(39,-84).basis;
  const n=256,s=4,altitude=145000,eye=R+altitude;
  const pixels=new Float64Array(n*n),detail=new Float64Array(n*n);
  let clear=0;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const u=(i-n/2)*500,v=(j-n/2)*500;
    trace(eye*x+ex*u+sx*v,eye*y+ey*u+sy*v,eye*z+ez*u+sz*v,-x,-y,-z,altitude,1/360,out);
    pixels[i+j*n]=1-out[3];
    if(1-out[3]<.08)clear++;
  }
  ok(clear>.15*n*n&&clear<.8*n*n,'Expected openings between cloud banks');
  // Remove the broad fronts. Their continuity is desirable, whereas
  // identical small cells previously recurred at (-24.5 km, +14 km).
  for(let j=s;j<n-s;j++)for(let i=s;i<n-s;i++){
    const k=j*n+i;
    detail[k]=pixels[k]-.25*(pixels[k-s]+pixels[k+s]+pixels[k-s*n]+pixels[k+s*n]);
  }
  let peak=0;
  for(let dz=0;dz<72;dz++)for(let dx=-56;dx<56;dx++){
    if(dx*dx+dz*dz<20*20)continue; // At least 10 km away.
    let a=0,b=0,c=0;
    for(let j=s;j<n-s-dz;j+=2)for(let i=s+Math.max(0,-dx);i<n-s-Math.max(0,dx);i+=2){
      const u=detail[i+j*n],v=detail[i+dx+(j+dz)*n];
      a+=u*u;b+=v*v;c+=u*v;
    }
    peak=Math.max(peak,Math.abs(c)/Math.sqrt(a*b));
  }
  ok(peak<.1,'Repeated optical volume, peak correlation '+peak);
});

test('descending air does not expose a grid along any tangent axis of the optical volume',()=>{
  setTime(0);
  // Rows of the volume rotation, with the corresponding periods in
  // metres. Each row is tangent to an entire great circle. A single
  // landing site can miss all three alignment cases.
  const axes=[[.36,-.8,.48],[.48,.6,.64],[-.8,0,.60]],periods=[18670,13710,16190];
  const n=96,period=24,altitude=97000,eye=R+altitude;
  const pixels=new Float64Array(n*n),detail=new Float64Array(n*n);
  function correlation(shift){
    let aa=0,ab=0,bb=0;
    for(let j=2;j<n-2;j++)for(let i=2;i<n-2-shift;i++){
      const k=i+j*n,a=detail[k],b=detail[k+shift];
      aa+=a*a;ab+=a*b;bb+=b*b;
    }
    return ab/Math.sqrt(aa*bb);
  }
  for(const [axis,[ex,ey,ez]] of axes.entries()){
    const u=axes[(axis+1)%3],v=axes[(axis+2)%3],stride=periods[axis]/period;
    let checked=0;
    for(let turn=0;turn<5;turn++){
      const angle=2*Math.PI*turn/5,c=Math.cos(angle),s=Math.sin(angle);
      const [x,y,z]=u.map((a,i)=>c*a+s*v[i]);
      const [sx,sy,sz]=u.map((a,i)=>c*v[i]-s*a);
      for(let j=0;j<n;j++)for(let i=0;i<n;i++){
        const a=(i-n/2)*stride,b=(j-n/2)*stride;
        trace(eye*x+ex*a+sx*b,eye*y+ey*a+sy*b,eye*z+ez*a+sz*b,-x,-y,-z,altitude,1/420,out);
        pixels[i+j*n]=1-out[3];
      }
      const coverage=mean(pixels);
      if(coverage<.025||coverage>.97)continue;
      checked++;
      // Remove the broad fronts. Compare the exact period with its
      // neighbours, so a coherent cloud street is not itself a failure.
      for(let j=2;j<n-2;j++)for(let i=2;i<n-2;i++){
        const k=i+j*n;
        detail[k]=pixels[k]-.25*(pixels[k-2]+pixels[k+2]+pixels[k-2*n]+pixels[k+2*n]);
      }
      const peak=correlation(period)-.5*(correlation(period-3)+correlation(period+3));
      ok(peak<.2,'Opacity repeats every '+periods[axis]+' m, peak '+peak);
    }
    ok(checked>=2,'Insufficient cloud cover along axis '+axis);
  }
});

test('CPU descent has no concentric sampling bands at nadir or near the horizon',()=>{
  // The same polar scan and 8-bit curvature criterion as check-clouds.
  const n=96;
  for(const time of [0,120,900])for(const oblique of [false,true]){
    setTime(time);
    const radial=new Float64Array(n);
    for(let i=0;i<n;i++){
      const r=(i+.5)/n,slope=oblique?Math.tan((60+24*r)*Math.PI/180):r;
      const d=1/Math.sqrt(1+slope*slope);
      for(let j=0;j<n;j++){
        const a=2*Math.PI*(j+.5)/n;
        radial[i]+=Math.round(255*opacity(0,6000,0,d*slope*Math.cos(a),-d,d*slope*Math.sin(a),Infinity,1/n))/n;
      }
    }
    let sum=0;
    for(let i=3;i<n-3;i++)sum+=(radial[i-3]+radial[i+3]-2*radial[i])**2;
    ok(Math.sqrt(sum/(n-6))<3,'Radial bands at '+time+' seconds');
    ok(mean(radial)>1&&mean(radial)<254);
  }
});

test('oblique cloud lighting does not resolve into horizontal sheets above the mountains',()=>{
  // The opacity of a thick bank can be constant while illumination
  // reveals each quadrature plane. Measure radiance itself in equally
  // spaced angular windows, averaging over eight azimuths.
  setTime(0);
  const [ex,ey,ez,x,y,z,sx,sy,sz]=worldFrame(30,20).basis;
  const n=64,eye=R+9277,pixels=new Float64Array(n*n);
  for(const tilt of [1.04,1.24]){
    let vertical=0,lateral=0,count=0,sum=0,squares=0;
    for(let view=0;view<8;view++){
      for(let j=0;j<n;j++)for(let i=0;i<n;i++){
        const pitch=tilt+(j-n/2)/500,yaw=view*Math.PI/4+(i-n/2)/(500*Math.sin(tilt));
        const u=Math.sin(pitch)*Math.cos(yaw),v=-Math.cos(pitch),w=Math.sin(pitch)*Math.sin(yaw);
        trace(eye*x,eye*y,eye*z,u*ex+v*x+w*sx,u*ey+v*y+w*sy,u*ez+v*z+w*sz,200000,1/500,out);
        pixels[i+j*n]=out[0];
      }
      for(let j=1;j<n-1;j++)for(let i=1;i<n-1;i++){
        const k=i+j*n,p=pixels[k];
        vertical+=(pixels[k+n]+pixels[k-n]-2*p)**2;
        lateral+=(pixels[k+1]+pixels[k-1]-2*p)**2;
        count++;sum+=p;squares+=p*p;
      }
    }
    const ratio=Math.sqrt(vertical/lateral);
    ok(ratio>.55&&ratio<1.6,'Directional lighting bands at '+tilt+' rad, ratio '+ratio);
    ok(Math.sqrt(squares/count-(sum/count)**2)>8,'Missing cloud lighting contrast');
  }
});

test('orbital rotation keeps broad fronts without subpixel flashes',()=>{
  setTime(0);
  // 1180×756 at 54 degrees, one cloud integration per 2×2 pixels.
  const height=13500000,eye=R+height,focal=756/(4*Math.tan(27*Math.PI/180));
  const step=.25*height/(R*focal),s=Math.sin(step),c=Math.cos(step);
  let total=0,squares=0,curvature=0,count=0;
  for(const [cx,cy] of [[0,0],[.23,0],[-.17,.16],[0,-.224]]){
    for(let i=-48;i<48;i+=2)for(let j=-48;j<48;j+=2){
      const x=cx+(i+.5)/focal,y=cy+(j+.5)/focal;
      if(x*x+y*y>.33**2)continue;
      const d=1/Math.sqrt(1+x*x+y*y);
      trace(0,eye,0,x*d,-d,y*d,Infinity,1/focal,out);
      const a=1-out[3];
      trace(eye*s,eye*c,0,(x*c-s)*d,(-x*s-c)*d,y*d,Infinity,1/focal,out);
      const next=1-out[3];
      trace(-eye*s,eye*c,0,(x*c+s)*d,(x*s-c)*d,y*d,Infinity,1/focal,out);
      curvature+=Math.abs(next+1-out[3]-2*a);
      total+=a;
      squares+=a*a;
      count++;
    }
  }
  ok(Math.sqrt(squares/count-(total/count)**2)>.31,'Lost weather contrast');
  ok(curvature/count<.0057,'Temporal aliasing under a quarter-pixel rotation');
});
