import {MathUtils,Vector3} from 'three';
import {handEffort} from './people-tendons.js';

const {smoothstep,clamp}=MathUtils;
const v=()=>new Vector3();

// Recover the humeral envelope on the exported (already tailored) skin.
// Intersect edges rather than averaging vertices: a dense patch or a UV
// seam near the armhole must not pull the shaft towards the ribs.
function sections(nodes,index){
  const rings=[];
  for(let i=0;i<16;i++){
    const t=.28+i*.038;
    let lo=Infinity,hi=-Infinity;
    function cut(a,b){
      if(!a||!b||a.t>t||b.t<=t)return;
      const x=a.x+(b.x-a.x)*(t-a.t)/(b.t-a.t);
      lo=Math.min(lo,x);hi=Math.max(hi,x);
    }
    for(let k=0;k<index.length;k+=3){
      const a=nodes.get(index[k]),b=nodes.get(index[k+1]),c=nodes.get(index[k+2]);
      cut(a,b);cut(b,c);cut(c,a);
    }
    if(!Number.isFinite(hi-lo)||hi-lo<.08||hi-lo>.52)return;
    rings.push({center:.5*(hi+lo),radius:.5*(hi-lo)});
  }
  return rings;
}

// Smooth out a local sideways kink between the deltoid insertion and
// the distal shaft. Retain the measured asymmetry, taper and muscle
// contours. A straight or gently curved centreline needs no correction.
function centreline(rings){
  const first=rings[0].center,last=rings[11].center;
  const error=rings.map(({center},i)=>i>=11?0:first+(last-first)*i/11-center);
  const peak=Math.max(...error.map(Math.abs));
  const strength=smoothstep(peak,.005,.021)*Math.min(.86,.026/Math.max(.001,peak));
  return t=>{
    const j=(t-.28)/.038;
    let s=0;
    for(let i=1;i<11;i++)s+=error[i]*Math.exp(-.5*((i-j)/1.21)**2);
    return strength*s/(1.21*Math.sqrt(2*Math.PI))*smoothstep(t,.19,.285);
  };
}

export function bindArmSections(mesh,{positions,index,contacts}){
  const {bones,boneInverses}=mesh.skeleton;
  const arms=[];
  for(const name of ['Left','Right']){
    const arm=bones.findIndex(b=>b.name===name+'Arm');
    const elbow=bones.findIndex(b=>b.name===name+'ForeArm');
    const hand=bones.find(b=>b.name===name+'Hand');
    if(arm<0||elbow<0||!hand)continue;
    const at=i=>v().setFromMatrixPosition(boneInverses[i].clone().invert());
    const origin=at(arm),axis=at(elbow).sub(origin),length=axis.length();
    if(length<.02)continue;
    axis.normalize();
    const lateral=new Vector3(name==='Left'?1:-1,0,0).projectOnPlane(axis).normalize();
    const front=new Vector3(0,0,1).projectOnPlane(axis).normalize();
    const ids=bones.map(b=>b.name.startsWith(name+'Arm')||b.name.startsWith(name+'ElbowArc')||b===bones[elbow]);
    const nodes=new Map();
    for(let point=0;point<positions.length/3;point++){
      let share=0;
      for(let j=8*point;j<8*point+4;j++)if(ids[contacts[j]])share+=contacts[j+4]/255;
      if(share<.5)continue;
      const d=v().fromArray(positions,3*point).sub(origin).divideScalar(length);
      const t=d.dot(axis),x=d.dot(lateral),z=d.dot(front);
      if(t<.12||t>1.47||Math.abs(x)>.31||Math.abs(z)>.34)continue;
      nodes.set(point,{t,x,z,share});
    }
    const rings=sections(nodes,index);
    if(!rings)continue;
    const fit=centreline(rings),sites=[];
    for(const [point,{t,x,z,share}] of nodes){
      const coupling=smoothstep(share,.5,.94);
      const bias=fit(t)*length*coupling;
      const band=Math.exp(-(((t-.59)/.235)**2))*smoothstep(t,.25,.44)*(1-smoothstep(t,.77,.94));
      const fore=smoothstep(t,1.02,1.17)*(1-smoothstep(t,1.27,1.44));
      if(!bias&&!band&&!fore)continue;
      const ring=rings[clamp(Math.round((t-.28)/.038),0,15)];
      const breadth=(x-ring.center)/ring.radius;
      const depth=z/ring.radius;
      // Preserve first-order cross-section area as the anterior belly
      // shortens, with a much weaker response over the triceps.
      const gain=length*coupling*.0038;
      const flex=v().addScaledVector(front,.7*depth+.23)
        .addScaledVector(lateral,-.7*breadth).multiplyScalar(gain*band);
      const grip=v().addScaledVector(front,.48*depth+.17)
        .addScaledVector(lateral,-.48*breadth).multiplyScalar(gain*fore);
      sites.push({point,base:lateral.clone().multiplyScalar(bias),flex,grip});
    }
    arms.push({hand,hinge:bones[elbow],sites});
  }
  if(!arms.length)return;
  // Use a private output buffer. The Wasm state must remain the
  // unmodified source even on repeated samples of a paused frame.
  let buffer;
  const d=v();
  return values=>{
    buffer??=new Float32Array(values.length);
    buffer.set(values);
    for(const {hand,hinge,sites} of arms){
      const angle=2*Math.acos(Math.min(1,Math.abs(hinge.quaternion.w)));
      const flexion=smoothstep(angle,.12,1.96);
      const effort=handEffort(hand);
      let load=0;
      if(effort)for(const e of effort)load+=e.flexor/effort.length;
      for(const {point:p,base,flex,grip} of sites){
        const {x,y,z}=d.copy(base).addScaledVector(flex,flexion).addScaledVector(grip,load);
        const j=p*8;
        buffer[j]+=x;buffer[j+1]+=y;buffer[j+2]+=z;
      }
    }
    return buffer;
  };
}
