// A volume can cut a vertical line more than once. Keep the oriented
// skin all the way from the pressure solution to the eye and the limbs.
// The control points are in material order, never sorted by X or by Y.
import {samples,sections,frames,profiles} from './breaker-sections.js';

const clamp=x=>Math.max(0,Math.min(1,x));
function smooth(a,b,x){
  const u=clamp((x-a)/(b-a));
  return u*u*(3-2*u);
}
const mix=(a,b,t)=>a+(b-a)*t;
const stride=4*samples;
const subdivisions=6;
export const skinSamples=samples;

// Interpolate between adjacent planes of the 3-D solution, and then
// between adjacent time steps. Similar gravity waves scale with L,
// velocity and time with sqrt(L). The unit box is 80 cells wide.
function skin(r){
  if(r.skin)return r.skin;
  const line=r.skin=new Float32Array(stride);
  const a=r.age*(frames-1),b=r.slice*(sections-1);
  const m=Math.min(frames-2,Math.floor(a)),n=Math.min(sections-2,Math.floor(b));
  const offset=(m*sections+n)*stride;
  const read=i=>{
    const j=i+offset,k=j+sections*stride;
    return mix(mix(profiles[j],profiles[j+stride],b-n),
      mix(profiles[k],profiles[k+stride],b-n),a-m);
  };
  const cell=r.scale/12,velocity=Math.sqrt(80*cell);
  for(let i=0;i<stride;i+=4){
    const u=read(i)*.01*cell,h=read(i+1)*.01*cell;
    // The ends continue into the carrier beneath the free surface.
    const fall=smooth(.52,1,Math.abs(u)/(1.65*r.scale));
    const s=u/r.step;
    line[i]=r.u+u;
    line[i+1]=r.base-.5*r.bend*s*s+h-r.scale*(2*fall-.05)-r.sink;
    line[i+2]=.01*velocity*read(i+2);
    line[i+3]=.01*velocity*read(i+3);
  }
  // Transverse gravity waves corrugate the leading edge. Resolve
  // wavelengths longer than four section spacings. The velocities
  // include the derivatives of the short orbital displacements.
  const k1=2.15/r.pitch,k2=6.12/r.pitch;
  const w1=Math.sqrt(9.81*k1),w2=Math.sqrt(9.81*k2);
  const p=k1*(r.v+.41*r.u)-r.time*w1,q=k2*(.33*r.u-r.v)-r.time*w2;
  const s1=Math.sin(p),s2=Math.sin(q),c1=Math.cos(p),c2=Math.cos(q);
  for(let j=0;j<stride;j+=4){
    const gain=r.scale*.058*smooth(.03,.81,(line[j+1]-r.base)/r.scale);
    line[j]+=gain*(.41*s1+.15*s2);
    line[j+1]+=gain*(c1+.45*c2);
    line[j+2]-=gain*(w1*.41*c1+w2*.15*c2);
    line[j+3]+=gain*(w1*s1+w2*.45*s2);
  }
  return line;
}

// Find crests along the fetch in world metres. Physics can ask for a
// single column of water outside the camera footprint or before render.
export function createBreakers(sea,bounds){
  const {height:H,axis:[x,z],params:[,k,omega],coast,span=0}=sea;
  if(H<.24||(!coast&&H<2))return null;
  const step=Math.max(.85,.68*H),pitch=.69*step,reach=step*11;
  const width=bounds?bounds[0]/2:Infinity,length=bounds?bounds[1]/2:Infinity;
  const rows=new Map(),bed={};
  let stamp;
  function begin(t){
    if(t===stamp)return;
    rows.clear();
    stamp=t;
  }
  function rowAt(j){
    let row=rows.get(j);
    if(!row){
      row={v:j*pitch,nodes:new Map(),peaks:new Map()};
      rows.set(j,row);
    }
    return row;
  }
  function node(row,i){
    let value=row.nodes.get(i);
    if(value)return value;
    const u=i*step,v=row.v;
    const px=x*u-z*v,pz=z*u+x*v;
    let depth=Infinity;
    if(coast){
      coast.sampleBed(px,pz,bed);
      depth=bed.depth;
    }
    if(Math.abs(px)>=width||Math.abs(pz)>=length||depth<=.12||
       H<2&&depth>H*3){
      value={wave:0,depth:0};
    }else{
      value=sea.sample(px,pz,stamp,{wave:0,depth,driftX:0,driftZ:0,compression:0,breaking:0},
        Math.max(span,.48*step),bed);
      value.depth=depth;
    }
    row.nodes.set(i,value);
    return value;
  }
  function detect(row,i){
    const b=node(row,i);
    if(!b.depth||b.wave<=0)return null;
    const a=node(row,i-1),c=node(row,i+1);
    if(!a.depth||!c.depth||a.wave>=b.wave||b.wave<c.wave)return null;
    const bend=2*b.wave-a.wave-c.wave,tilt=(c.wave-a.wave)*.5;
    const offset=step*tilt/bend,u=i*step+offset,v=row.v;
    const peak=b.wave+.5*tilt*tilt/bend;
    const depth=b.depth,shoal=b.breaking??0;
    const steep=(peak-c.wave)/(step-offset);
    const open=smooth(.084,.187,b.compression+.16*steep)*smooth(.12,.44,peak/H);
    const shallow=shoal*smooth(.018,.19,peak/Math.min(H,depth));
    const strength=Math.max(open,shallow)*smooth(.005,.075,bend/step);
    if(strength<.025)return null;
    // The crest outruns the water. Phase varies across its width with
    // the cross-sea and earlier dissipation on the shallower side.
    const skew=Math.sin(.69*k*u+1.53*k*v-.41*omega*stamp);
    // The library spans .24 s for a one-metre wave. The local
    // equivalent wavelength is 80 cells at a peak scale of H/3.
    const phase=stamp/(.24*Math.sqrt(H*80/36))+.21*skew+.37*shoal+.23*k*u;
    const age=phase-Math.floor(phase);
    const active=smooth(0,.27,age)*(1-smooth(.83,1,age));
    if(active<.005)return null;
    const scale=Math.min(.33*H,.32*depth,.31*step+.27*peak);
    const range=Math.min(width-Math.abs(x*u-z*v),length-Math.abs(z*u+x*v));
    if(range<=2.25*scale)return null;
    const size=strength*active*smooth(2.25,4,range/scale);
    // Sample the projected shore current only at surviving crests. It
    // includes the longshore stream and undertow, with no second copy
    // of the orbital motion already in the volume solution.
    const drift=coast?sea.sample(x*u-z*v,z*u+x*v,stamp,undefined,span):b;
    return {i,u,v,base:peak,bend,step,scale,age,pitch,time:stamp,
      sink:(1-size)*scale*1.26,slice:.5+.5*skew,
      dx:drift.driftX??0,dz:drift.driftZ??0,foam:Math.max(shoal,open)};
  }
  function peak(j,i){
    const row=rowAt(j);
    let r=row.peaks.get(i);
    if(r===undefined)row.peaks.set(i,r=detect(row,i));
    return r;
  }
  function neighbour(r,j){
    let here=null,distance=1.12*step;
    for(let i=r.i-1;i<=r.i+1;i++){
      const q=peak(j,i);
      if(!q||Math.abs(q.age-r.age)>.44)continue;
      const d=Math.abs(q.u-r.u);
      if(d<distance){here=q;distance=d;}
    }
    return here;
  }
  function joined(r,j,d){
    const q=neighbour(r,j+d);
    return q&&neighbour(q,j)===r?q:null;
  }
  // Resolve the front between probes as a curved strip in material
  // order. Limit its excursions so a dry tip cannot overshoot the
  // carrier again. Both the contact and render paths use these knots.
  function refine(prev,a,b,next){
    if(a.knots)return a.knots;
    skin(a);
    skin(b);
    const knots=a.knots=[a];
    for(let i=1;i<subdivisions;i++){
      const t=i/subdivisions,s=1-t;
      function curve(key){
        const x=a[key],y=b[key],d=y-x;
        const slope=q=>q*d>0?2*q*d/(q+d):0;
        if(key==='sink')return x+t*t*(1+2*s)*d;
        const m=prev?slope(x-prev[key]):0,n=next?slope(next[key]-y):0;
        return x+t*t*(1+2*s)*d+s*t*(s*m-t*n);
      }
      const v=mix(a.v,b.v,t),scale=curve('scale');
      const r={v,scale,step,pitch,time:stamp,u:curve('u'),base:curve('base'),bend:curve('bend'),
        sink:curve('sink'),age:curve('age'),
        slice:curve('slice'),foam:curve('foam'),dx:curve('dx'),dz:curve('dz')};
      skin(r);
      knots.push(r);
    }
    knots.push(b);
    return knots;
  }
  function strip(i,j,put,at){
    const a=peak(j,i);
    if(!a)return;
    const b=joined(a,j,1);
    if(!b)return;
    // The tongue retreats into the sea at both lateral ends. Never
    // bridge two independent crest trains when they cross.
    const prev=joined(a,j,-1),next=joined(b,j+1,1);
    if(!prev)a.sink=Math.max(a.sink,1.65*a.scale);
    if(!next)b.sink=Math.max(b.sink,1.65*b.scale);
    if(a.sink>=1.25*a.scale&&b.sink>=1.25*b.scale)return;
    const knots=refine(prev,a,b,next);
    const first=at===undefined?0:Math.min(subdivisions-1,Math.floor(clamp((at-a.v)/pitch)*subdivisions));
    const end=at===undefined?subdivisions:first+1;
    for(let k=first;k<end;k++){
      const p=knots[k],q=knots[k+1];
      put(p,q,p.skin,q.skin);
    }
  }
  function visit(px,pz,t,put){
    begin(t);
    const u=x*px+z*pz,v=x*pz-z*px;
    const j0=Math.floor(v/pitch);
    for(let j=j0-16;j<=j0+16;j++){
      const radius=Math.sqrt(Math.max(0,reach*reach-(j*pitch-v)**2));
      for(let i=Math.ceil((u-radius)/step);i*step<=u+radius;i++)strip(i,j,put);
    }
  }
  // Slice the *triangles*, including their diagonal, at this transverse
  // coordinate. Each consecutive pair of crossings encloses liquid.
  // Leave the base wave intact inside the air gap below a plunging lip.
  function column(px,pz,t,base){
    if(Math.abs(px)>=width||Math.abs(pz)>=length)return;
    begin(t);
    const u=x*px+z*pz,v=x*pz-z*px;
    const j=Math.floor(v/pitch),i=Math.round(u/step);
    let bands;
    function cut(a,b,A,B){
      const f=clamp((v-a.v)/(b.v-a.v)),hits=[];
      const dx=mix(a.dx,b.dx,f),dz=mix(a.dz,b.dz,f);
      let from=mix(A[0],B[0],f);
      function crossing(p,q,r,s){
        const to=mix(A[r],B[s],f);
        if((from>u)!==(to>u)){
          const m=(u-from)/(to-from);
          const read=n=>mix(mix(A[p+n],B[q+n],f),mix(A[r+n],B[s+n],f),m);
          const velocity=read(2);
          hits.push({y:read(1),vx:dx+x*velocity,vz:dz+z*velocity,vy:read(3)});
        }
        from=to;
      }
      for(let k=4;k<stride;k+=4){
        crossing(k-4,k-4,k,k-4);
        crossing(k,k-4,k,k);
      }
      hits.sort((p,q)=>q.y-p.y);
      for(let k=0;k<hits.length&&hits[k].y>base;k+=2){
        const {y,vx,vy,vz}=hits[k];
        (bands??=[]).push({bottom:Math.max(base,hits[k+1]?.y??base),top:y,vx,vy,vz});
      }
    }
    for(let q=i-2;q<=i+2;q++)strip(q,j,cut,v);
    if(bands?.length>1){
      bands.sort((a,b)=>a.bottom-b.bottom);
      for(let q=1;q<bands.length;){
        if(bands[q-1].top>=bands[q].bottom){
          bands[q-1].top=Math.max(bands[q-1].top,bands[q].top);
          bands.splice(q,1);
        }else q++;
      }
    }
    return bands;
  }
  return {visit,column,reach,axis:sea.axis};
}

// Equivalent submerged cap for a spherical contact. Only the volume
// inside liquid intervals feels drag. A limb in the barrel stays dry.
export function breakerLoad(layers,y,r){
  const cap=h=>{const f=clamp(.5+.5*(h-y)/r);return f*f*(3-2*f);};
  let wet=0,x=0,vertical=0,z=0;
  for(const a of layers){
    const f=cap(a.top)-cap(a.bottom);
    wet+=f;x+=f*a.vx;vertical+=f*a.vy;z+=f*a.vz;
  }
  return {wet,x,vertical,z};
}

export function throughWater(layers,y,base){
  let h=base;
  if(layers)for(const a of layers){
    if(h>=a.bottom||y>=a.bottom&&y<=a.top)h=Math.max(h,a.top);
  }
  return h;
}
