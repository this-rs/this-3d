import {BufferAttribute,MathUtils,Vector3} from 'three';

const {clamp,smoothstep}=MathUtils;
const v=()=>new Vector3();
const unit=x=>clamp(x,0,1);

// Same bind landmarks as the jacket and trousers, in metres above the boots.
export function stance(s,floor){
  const x=s<0?-.152:.134,z=s<0?.074:-.098,heel=floor(x,z);
  const foot=(u,y,v)=>[x+u+s*.16*v,heel+y,z+v];
  return {x,z,heel,foot,hip:[.026+s*.093,.926+s*.008,0],
    joint:[s*.157+.021,.511+.5*heel,.061+z*.55],ankle:foot(0,.115,0)};
}
export function sleeve(s){
  return {shoulder:[.024+s*.2,1.44,.073],elbow:[.023+s*.277,1.35+s*.018,.368],
    wrist:[.024+s*.14,1.632,.309+s*.014]};
}

// Contact modes shared by the GPU and CPU. Both hands hold one instrument,
// so impulses through either cuff also load the head. Boots stay planted.
export const recoilGLSL=/* glsl */`
attribute vec4 response;
uniform vec3 recoil[6];
uniform float twist;
void react(inout vec3 p,inout vec3 n){
  float turn=response.x*twist;
  p.xz+=turn*vec2(p.z-.05,.025-p.x);
  n.xz+=turn*vec2(n.z,-n.x);
  p+=response.x*recoil[0]+response.y*recoil[1]+response.z*recoil[int(response.w)];
}
`;

// Closest points on two finite segments, including parallel, zero-length
// and endpoint cases. Advance by the signed gap to the current separating
// plane. Translation cannot create an earlier hit across that plane.
function sweepPair(p,q,d,hit,scratch){
  const {u,w,r,n}=scratch;
  const radius=p.radius+q.radius;
  u.subVectors(p.b,p.a);
  w.subVectors(q.b,q.a);
  const a=u.lengthSq(),b=u.dot(w),c=w.lengthSq(),det=a*c-b*b;
  let t=0;
  for(let step=0;step<12;step++){
    r.subVectors(p.a,q.a).addScaledVector(d,t);
    const e=u.dot(r),f=w.dot(r);
    let s=det>1e-14?unit((b*f-c*e)/det):0;
    const k=c>1e-14?unit((b*s+f)/c):0;
    s=a>1e-14?unit((k*b-e)/a):0;
    n.copy(r).addScaledVector(u,s).addScaledVector(w,-k);
    const dist=n.length();
    if(dist>1e-10)n.multiplyScalar(1/dist);
    else if(d.lengthSq())n.copy(d).normalize().negate();
    else n.set(0,0,1);
    const gap=dist-radius,closing=-n.dot(d);
    if(gap<=1e-7){
      if(d.lengthSq()?closing<=1e-10:gap>=0)return;
      if(t===hit.fraction&&hit.penetration>=-gap)return;
      hit.fraction=t;
      hit.penetration=Math.max(0,-gap);
      hit.nx=n.x;hit.ny=n.y;hit.nz=n.z;
      hit.member=s<.5?p.i:p.j;
      hit.other=q.name;
      hit.link=q;hit.weight=k;
      return;
    }
    if(closing<=1e-10)return;
    t+=gap/closing;
    if(t>1||t>hit.fraction)return;
  }
}

// Avatar landmarks are the same 14 animated points used by the water
// solver. Derive hip and ankle centres instead of crossing the legs at
// the pelvis or connecting the knee straight to the toe box.
function createPlayer(){
  const nodes=Array.from({length:20},v),links=[];
  function link(a,b,radius,i=a,j=b){links.push({a:nodes[a],b:nodes[b],radius,i,j});}
  link(8,7,.139);
  link(5,6,.086);
  link(18,19,.103,13,13);
  link(18,4,.038,13,4);
  for(let i=0;i<2;i++){
    link(5+i,9+i,.071);
    link(9+i,i,.045);
    link(14+i,11+i,.091,8);
    link(11+i,16+i,.07,11+i,2+i);
    link(16+i,2+i,.062,2+i);
  }
  const across=v(),front=v(),up=v();
  function align(points,ox,oy,oz){
    for(let i=0;i<14;i++){
      const p=points[i];
      nodes[i].set(p.x+ox,p.y+oy,p.z+oz);
    }
    across.subVectors(nodes[5],nodes[6]).normalize();
    up.subVectors(nodes[7],nodes[8]).normalize();
    front.crossVectors(across,up).normalize();
    for(let i=0;i<2;i++){
      nodes[14+i].copy(nodes[8]).addScaledVector(across,i?-.094:.094);
      nodes[16+i].copy(nodes[2+i]).addScaledVector(front,-.15);
    }
    nodes[18].lerpVectors(nodes[7],nodes[13],.63);
    nodes[19].lerpVectors(nodes[7],nodes[13],.8);
  }
  return {links,align};
}

export function createHikerBody({x,y,z,yaw,floor,geometry}){
  const cos=Math.cos(yaw),sin=Math.sin(yaw);
  const legs=[stance(-1,floor),stance(1,floor)];
  const modes=[36,5,3.8,3.8,9,9]; // Effective masses (kg), trunk, head, elbows, knees.
  const omega=[10,18,21,21,24,24]; // Critically damped spring frequencies (rad/s).
  const limits=[.092,.041,.061,.061,.036,.036];
  const recoil=modes.map(v),velocity=modes.map(v);
  const twist={value:0},inertia=3.8;
  let spin=0,last,active=false;
  function weights(u,h,w,out,i){
    const side=Number(u>.024),above=h-legs[side].heel;
    out[i]=smoothstep(h,.14,1.41)*smoothstep(above,.21,.45);
    out[i+1]=smoothstep(h,1.49,1.63);
    out[i+2]=h>.93?smoothstep(w,.195,.34)*(1-smoothstep(h,1.38,1.63)):
      smoothstep(above,.018,.30)*(1-smoothstep(h,.55,.93));
    out[i+3]=(h>.93?2:4)+side;
  }
  const pos=geometry.attributes.position,response=new Float32Array(pos.count*4);
  for(let i=0;i<pos.count;i++)weights(pos.getX(i),pos.getY(i),pos.getZ(i),response,4*i);
  geometry.setAttribute('response',new BufferAttribute(response,4));
  geometry.boundingSphere.radius+=.23;

  const endpoints=[],capsules=[];
  function point(bind){
    const w=new Float32Array(4),p=v().fromArray(bind);
    weights(...bind,w,0);
    const node={p,w,world:v(),rib:smoothstep(p.y,1.02,1.42)};
    endpoints.push(node);
    return node;
  }
  function link(name,start,end,radius){
    const from=point(start),to=point(end);
    capsules.push({name,from,to,a:from.world,b:to.world,radius,min:v(),max:v()});
  }
  link('chest',[.025,1.0,.016],[.025,1.36,.063],.15);
  link('shoulders',[-.118,1.388,.068],[.167,1.388,.068],.116);
  link('head',[.024,1.566,.098],[.024,1.701,.101],.108);
  link('pack',[-.099,1.22,-.211],[.142,1.22,-.211],.131);
  link('bedroll',[-.187,1.016,-.292],[.239,1.024,-.293],.066);
  for(let i=0;i<2;i++){
    const s=i?1:-1,side=i?'right':'left';
    const {hip,joint,ankle,foot}=legs[i],{shoulder,elbow,wrist}=sleeve(s);
    link(side+'Thigh',hip,joint,.098);
    link(side+'Shin',joint,ankle,.079);
    link(side+'Boot',foot(0,.063,-.023),foot(0,.063,.151),.064);
    link(side+'Arm',shoulder,elbow,.081);
    link(side+'Forearm',elbow,wrist,.069);
    link(side+'Hand',wrist,[.024+s*.088,1.685,.303],.051);
    link(side+'Barrel',[.024+s*.041,1.68,.195],[.024+s*.052,1.718,.413],.042);
    link(side+'Pack',[.025+s*.083,1.096,-.203],[.025+s*.083,1.433,-.19],.124);
  }

  function pose(breath){
    for(const {p,w,world,rib} of endpoints){
      const turn=w[0]*twist.value;
      world.set(p.x+turn*(p.z-.05),p.y+.003*breath*rib,p.z+turn*(.025-p.x)+.002*breath*rib);
      world.addScaledVector(recoil[0],w[0]).addScaledVector(recoil[1],w[1]).addScaledVector(recoil[w[3]],w[2]);
      world.set(x+world.x*cos+world.z*sin,y+world.y,z+world.z*cos-world.x*sin);
    }
    for(const q of capsules){
      q.min.copy(q.a).min(q.b).addScalar(-q.radius);
      q.max.copy(q.a).max(q.b).addScalar(q.radius);
    }
  }
  pose(0);
  const player=createPlayer(),delta=v(),lo=v(),hi=v();
  const scratch={u:v(),w:v(),r:v(),n:v()},hit={};
  function sweep(points,ox=0,oy=0,oz=0,dx=0,dy=0,dz=0){
    // Cheap conservative reject. No ground footprint contributes to a hit.
    const root=points[8];
    if(Math.abs(root.x+ox-x)>2.35+Math.abs(dx)||Math.abs(root.z+oz-z)>2.35+Math.abs(dz)
      ||Math.abs(root.y+oy-y-.9)>2.7+Math.abs(dy))return null;
    player.align(points,ox,oy,oz);
    delta.set(dx,dy,dz);
    hit.fraction=Infinity;
    for(const p of player.links){
      lo.copy(p.a).min(p.b).addScalar(-p.radius);
      hi.copy(p.a).max(p.b).addScalar(p.radius);
      lo.x+=Math.min(dx,0);lo.y+=Math.min(dy,0);lo.z+=Math.min(dz,0);
      hi.x+=Math.max(dx,0);hi.y+=Math.max(dy,0);hi.z+=Math.max(dz,0);
      for(const q of capsules){
        if(lo.x>q.max.x||hi.x<q.min.x||lo.y>q.max.y||hi.y<q.min.y||lo.z>q.max.z||hi.z<q.min.z)continue;
        sweepPair(p,q,delta,hit,scratch);
      }
    }
    hit.used=false;
    return hit.fraction<=1?hit:null;
  }

  // Project the relative velocity and impulse onto the very same modes
  // used to move the endpoint hit. An off-axis push also turns the trunk.
  const axis=v(),load=new Float64Array(modes.length);
  function impact(contact,vx,vy,vz){
    if(contact!==hit||hit.used)return 0;
    hit.used=true;
    const {nx,ny,nz,member,link,weight}=hit;
    axis.set(nx*cos-nz*sin,ny,nx*sin+nz*cos);
    load.fill(0);
    let lever=0;
    for(let i=0;i<2;i++){
      const {p,w}=i?link.to:link.from,k=i?weight:1-weight;
      load[0]+=k*w[0];load[1]+=k*w[1];load[w[3]]+=k*w[2];
      lever+=k*w[0]*((p.z-.05)*axis.x-(p.x-.025)*axis.z);
    }
    const mass=member<2?4:member<4?12:member===7||member===8?53:9;
    let closing=spin*lever-(vx*nx+vy*ny+vz*nz),inverse=1/mass+lever*lever/inertia;
    for(let i=0;i<modes.length;i++){
      closing+=load[i]*velocity[i].dot(axis);
      inverse+=load[i]*load[i]/modes[i];
    }
    if(!(closing>0))return 0;
    const impulse=Math.min(92,1.04*closing/inverse);
    for(let i=0;i<modes.length;i++)velocity[i].addScaledVector(axis,-load[i]*impulse/modes[i]);
    spin-=lever*impulse/inertia;
    active=true;
    return impulse;
  }

  function reset(){
    for(let i=0;i<modes.length;i++){velocity[i].setScalar(0);recoil[i].setScalar(0);}
    twist.value=spin=0;
    active=false;
    last=undefined;
    pose(0);
  }
  function update(seconds,breath){
    const dt=seconds-(last??seconds);
    if(dt<0||dt>1)reset();
    last=seconds;
    if(active&&dt>0){
      const decay=Math.exp(-11*dt),drift=(spin+11*twist.value)*dt;
      twist.value=clamp((twist.value+drift)*decay,-.19,.19);
      spin=(spin-11*drift)*decay;
      active=Math.abs(spin)>.001||Math.abs(twist.value)>.0001;
      for(let i=0;i<modes.length;i++){
        const w=omega[i],d=Math.exp(-w*dt),p=recoil[i],u=velocity[i];
        // Closed-form critical damping is stable over long display frames.
        scratch.u.copy(u).addScaledVector(p,w).multiplyScalar(dt);
        p.add(scratch.u).multiplyScalar(d).clampLength(0,limits[i]);
        u.addScaledVector(scratch.u,-w).multiplyScalar(d);
        if(u.lengthSq()>1e-6||p.lengthSq()>1e-8)active=true;
      }
      if(!active)reset();
    }
    pose(breath);
  }
  return {sweep,impact,reset,update,uniforms:{recoil:{value:recoil},twist},get active(){return active;}};
}
