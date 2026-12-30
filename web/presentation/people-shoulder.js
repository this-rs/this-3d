import {Bone,Skeleton,MathUtils,Quaternion,Vector3} from 'three';

const {clamp,smoothstep}=MathUtils;
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z),q=()=>new Quaternion();
const xAxis=v(1,0,0),yAxis=v(0,1,0),zAxis=v(0,0,1),down=v(0,-1,0);
const turn=q();

// People has a clavicle between the sternum and the glenohumeral joint,
// but no separately skinned scapula. After the setting phase allow about
// 1 degree of upward scapular rotation per 2 degrees of humeral rotation.
// Only part of that rotation elevates the clavicle. Flexion carries the
// acromion forward, while abduction retracts it around the rib cage.
export function girdle(out,side,elevation,forward,weight){
  const setting=Math.max(0,elevation-.21);
  const blade=setting*.355*smoothstep(setting,0,.42);
  const rise=.445*blade,protraction=.145*forward-.058*blade;
  return out.setFromAxisAngle(zAxis,side*weight*rise)
    .multiply(turn.setFromAxisAngle(yAxis,-side*weight*protraction));
}

// Distal orientation is independent of the collar. Work entirely in the
// thorax frame, so neither the heading nor a slope changes the arm arcs.
export function createShoulder({side,collar,arm,forearm,hand}){
  const a=forearm.position.length(),b=hand.position.length();
  const shoulder=v(),elbow=v(),wrist=v(),axis=v(),pole=v(),dir=v(),target=v();
  const upper=q(),lower=q(),palm=q(),rotation=q(),blade=q();
  function read(){
    upper.copy(collar.quaternion).multiply(arm.quaternion);
    lower.copy(upper).multiply(forearm.quaternion);
    palm.copy(lower).multiply(hand.quaternion);
    shoulder.copy(arm.position).applyQuaternion(collar.quaternion);
    elbow.copy(forearm.position).applyQuaternion(upper).add(shoulder);
    wrist.copy(hand.position).applyQuaternion(lower).add(elbow);
  }
  function write(){
    arm.quaternion.copy(collar.quaternion).invert().multiply(upper);
    forearm.quaternion.copy(upper).invert().multiply(lower);
    hand.quaternion.copy(lower).invert().multiply(palm);
  }
  function aim(frame,child,from,to){
    dir.copy(child.position).normalize().applyQuaternion(frame);
    target.subVectors(to,from).normalize();
    frame.premultiply(rotation.setFromUnitVectors(dir,target));
  }
  function stride(weight){
    read();
    dir.subVectors(elbow,shoulder).normalize();
    const angle=Math.acos(clamp(-dir.y,-1,1));
    weight*=smoothstep(angle,.13,.28);
    if(weight===0)return;
    girdle(blade,side,angle,dir.z,weight);
    // Keep a small elbow bend. A nearly straight arm has very little
    // spare reach when a rising shoulder moves away from the wrist.
    const extra=wrist.distanceTo(shoulder);
    const trial=target.copy(shoulder).applyQuaternion(blade).distanceTo(wrist);
    if(trial>a+b-.001&&trial>extra)
      blade.slerp(rotation.identity(),1-clamp((a+b-.001-extra)/(trial-extra),0,1));
    collar.quaternion.premultiply(blade);
    shoulder.applyQuaternion(blade);
    axis.subVectors(wrist,shoulder);
    const length=axis.length();
    if(length<1e-6)return;
    axis.divideScalar(length);
    const along=(a*a-b*b+length*length)/(2*length);
    pole.subVectors(elbow,shoulder);
    pole.addScaledVector(axis,-pole.dot(axis));
    pole.setLength(Math.sqrt(Math.max(0,a*a-along*along))).addScaledVector(axis,along).add(shoulder);
    aim(upper,forearm,shoulder,pole);
    aim(lower,hand,pole,wrist);
    write();
  }

  // Scaption: lift 28 degrees forward of the frontal plane. Carry the
  // elbow crease upwards by externally rotating the humerus. The forearm
  // retains a small carrying angle, with a soft elbow at full extension.
  const plane=.49,normal=v(-Math.sin(plane),0,side*Math.cos(plane));
  const align=bone=>q().setFromUnitVectors(bone.position.clone().normalize(),down);
  const armBind=align(forearm),foreBind=align(hand);
  const middle=hand.getObjectByName((side>0?'Left':'Right')+'HandMiddle1');
  const handBind=middle?align(middle):q();
  function raise(amount){
    read();
    const blend=smoothstep(amount,0,.32);
    const angle=.13+2.81*amount;
    const external=.84*smoothstep(angle,.24,2.4);
    const flex=.19+.12*Math.sin(angle);
    const along=Math.sin(angle)*Math.sin(plane);
    girdle(blade,side,angle,along,1);
    // Start from the thorax rather than adding the arm swing twice.
    collar.quaternion.slerp(blade,blend);
    rotation.setFromAxisAngle(normal,angle).multiply(turn.setFromAxisAngle(yAxis,side*external));
    upper.slerp(blade.copy(rotation).multiply(armBind),blend);
    rotation.multiply(turn.setFromAxisAngle(xAxis,-flex))
      .multiply(turn.setFromAxisAngle(zAxis,side*.075));
    lower.slerp(blade.copy(rotation).multiply(foreBind),blend);
    rotation.multiply(turn.setFromAxisAngle(yAxis,-side*.19));
    palm.slerp(blade.copy(rotation).multiply(handBind),blend);
    write();
  }
  return {stride,raise};
}

// A straight blend between clavicle and humerus matrices collapses the
// deltoid at large elevations. Sample the rotation arc about the socket
// instead. Two neighbouring samples occupy the same two influence slots,
// so skinning stays on the GPU and CPU surface queries see the same pose.
const divisions=8;
class Socket extends Bone{
  constructor(arm,fraction){
    super();
    this.arm=arm;
    this.fraction=fraction;
    this.name=arm.name+'Socket'+fraction;
    arm.parent.add(this);
  }
  updateMatrix(){
    this.position.copy(this.arm.position);
    this.quaternion.identity().slerp(this.arm.quaternion,this.fraction);
    super.updateMatrix();
  }
}
function expand(skeleton,shoulders){
  const bones=skeleton.bones.slice(),inv=skeleton.boneInverses.slice();
  const arcs=[];
  const thorax=bones.map(b=>/^Spine[0-3]?$/.test(b.name));
  for(const limb of shoulders){
    const {arm,collar,forearm}=limb;
    const from=bones.indexOf(collar),to=bones.indexOf(arm);
    if(from<0||to<0)continue;
    const steps=[from];
    for(let i=1;i<divisions;i++){
      steps.push(bones.length);
      bones.push(new Socket(arm,i/divisions));
      inv.push(inv[to]);
    }
    steps.push(to);
    const socket=v().setFromMatrixPosition(inv[to].clone().invert());
    const length=forearm.position.length();
    arcs.push({from,to,steps,socket,length,limb,thorax});
  }
  return {skeleton:new Skeleton(bones,inv),arcs};
}
// Calibrate on a detached chain. No changes to the animation, skeleton or
// rest positions. Keep the same eight arc intervals as the native fit.
function liftedArc({side,arm,collar,forearm,hand}){
  const chain={side,arm:arm.clone(false),collar:collar.clone(false),
    forearm:forearm.clone(false),hand:hand.clone(false)};
  createShoulder(chain).raise(1);
  const rotations=Array.from({length:divisions+1},(_,i)=>
    chain.collar.quaternion.clone().multiply(q().slerp(chain.arm.quaternion,i/divisions)));
  return {rotations,shift:arm.position.clone().applyQuaternion(chain.collar.quaternion).sub(arm.position)};
}

// Smooth the arc fraction f and combined shoulder weight s over the mesh.
// Never diffuse across empty space between the inner arm and the ribs.
// Coincident UV splits share the solution; a hole, strap or cuff is an
// open boundary. Keep vertices lacking either influence as fixed anchors.
function calibrate(points,faces,{rotations,shift}){
  for(let pass=0;pass<24;pass++){
    for(const a of points){
      let sum=0,f=0,s=0;
      for(const {b,w} of a.edges){sum+=w;f+=w*b.f;s+=w*b.s;}
      if(!sum)continue;
      a.df=.65*(f/sum-a.f);
      a.ds=.5*(s/sum-a.s);
    }
    for(const a of points){a.f+=a.df*a.mobility;a.s+=a.ds*a.transfer;}
  }

  // At maximum elevation, project signed area and stretch back into a
  // compliant range. Hold the initial transported normal fixed to prevent
  // the reference following an inversion as the weights are adjusted.
  // For a face (a,b,c), d(area*2)/da = (b-c) x normal. The two derivatives
  // of a are the socket tangent and the displacement from thorax to socket.
  const x=v(),y=v(),axis=v(),cross=v(),d=v(),tmp=v();
  function jacobian(a,b,c){
    d.subVectors(b.pos,c.pos).cross(axis);
    a.u=d.dot(a.tangent)*a.mobility;
    a.v=d.dot(a.delta)*a.transfer;
    return a.u*a.u+a.v*a.v;
  }
  function accumulate(a,multiplier){
    a.df+=a.u*multiplier;
    a.ds+=a.v*multiplier;
    a.n++;
  }
  for(let pass=0;pass<12;pass++){
    for(const a of points){
      const f=divisions*a.f,i=Math.min(divisions-1,Math.floor(f));
      a.lo=rotations[i];a.hi=rotations[i+1];a.t=f-i;
      a.delta.copy(a.p).applyQuaternion(a.lo);
      a.tangent.copy(a.p).applyQuaternion(a.hi).sub(a.delta);
      a.delta.addScaledVector(a.tangent,a.t).sub(a.p).add(shift);
      a.tangent.multiplyScalar(divisions*a.s);
      a.pos.copy(a.p).addScaledVector(a.delta,a.s);
      a.n=a.df=a.ds=0;
    }
    for(const {tri,normal,area,reference} of faces){
      const [a,b,c]=tri;
      if(pass===0){
        for(const p of tri){
          reference.addScaledVector(normal,1-p.s)
            .addScaledVector(tmp.copy(normal).applyQuaternion(p.lo),p.s*(1-p.t))
            .addScaledVector(tmp.copy(normal).applyQuaternion(p.hi),p.s*p.t);
        }
        reference.normalize();
      }
      axis.copy(reference);
      cross.crossVectors(x.subVectors(b.pos,a.pos),y.subVectors(c.pos,a.pos));
      let error=.55*area-cross.dot(axis);
      if(error<=0){
        error=2*area-cross.length();
        if(error>=0)continue;
        axis.copy(cross).normalize();
      }
      const norm=jacobian(a,b,c)+jacobian(b,c,a)+jacobian(c,a,b);
      const step=error/(norm+1e-14);
      for(const p of tri)accumulate(p,step);
    }
    for(const p of points)if(p.n){
      p.f=clamp(p.f+p.mobility*clamp(p.df/p.n,-.025,.025),0,1);
      p.s=clamp(p.s+p.transfer*clamp(p.ds/p.n,-.025,.025),0,1);
    }
  }
}

function retarget(geometry,arcs){
  const {skinIndex:joints,skinWeight:weights,position}=geometry.attributes;
  for(const arc of arcs){
    const {from,to,steps,socket,length}=arc;
    const records=[],points=[],mapped=[],weld=new Map();
    for(let i=0;i<joints.count;i++){
      if(position.getY(i)<socket.y-length*.65||position.getY(i)>socket.y+length*.4)continue;
      let ia=-1,ib=-1,spinal=true;
      for(let k=0;k<4;k++){
        if(!weights.getComponent(i,k))continue;
        const j=joints.getComponent(i,k);
        if(j===from)ia=k;
        if(j===to)ib=k;
        if(j!==from&&j!==to&&!arc.thorax[j])spinal=false;
      }
      if(ia<0&&ib<0)continue;
      const a=ia<0?0:weights.getComponent(i,ia),b=ib<0?0:weights.getComponent(i,ib),s=a+b;
      const p=v().fromBufferAttribute(position,i).sub(socket);
      const along=-p.y/length,weight=b/s;
      const attach=smoothstep(along,-.04,.38)*smoothstep(weight,.33,.79);
      // Gradually engage the full attachment along the shaft. Near the
      // socket, share rotation between the native arc and fitted weights.
      const f=weight+(1-weight)*attach*(.5+.5*smoothstep(along,.25,.5));
      // Retain the common chest anchors on both sides of the armhole,
      // including skin masked beneath a garment. Only thoracic influences
      // may exchange weight with the pair. Keep the neck and elbow fixed.
      const mobility=ia<0||ib<0?0:smoothstep(weight,.2,.4)*
        smoothstep(along,-.26,-.13)*(1-smoothstep(along,.36,.56))*
        (1-smoothstep(Math.abs(p.x)/length,.26,.41));
      const transfer=spinal&&s<.99999?mobility:0;
      let point=weld.get(p.x);
      while(point&&(!p.equals(point.p)||point.s!==s||point.f!==f||point.transfer!==transfer))point=point.next;
      if(!point){
        point={p,s,f,mobility,transfer,next:weld.get(p.x),edges:[],pos:v(),delta:v(),tangent:v(),
          df:0,ds:0,u:0,v:0,lo:null,hi:null,t:0,n:0};
        points.push(point);
        weld.set(p.x,point);
      }
      mapped[i]=point;
      if(ia>=0&&ib>=0)records.push({i,ia,ib,point,s});
    }
    const index=geometry.index,faces=[];
    if(!records.length)continue;
    if(index){
      const link=(a,b)=>{
        const w=1/a.p.distanceTo(b.p);
        a.edges.push({b,w});b.edges.push({b:a,w});
      };
      for(let i=0;i<index.count;i+=3){
        const a=mapped[index.getX(i)],b=mapped[index.getX(i+1)],c=mapped[index.getX(i+2)];
        if(!a||!b||!c||!(a.mobility||b.mobility||c.mobility))continue;
        const normal=v().subVectors(b.p,a.p).cross(v().subVectors(c.p,a.p));
        const area=normal.length();
        if(area<1e-8)continue;
        link(a,b);link(b,c);link(c,a);
        faces.push({tri:[a,b,c],normal:normal.divideScalar(area),area,reference:v()});
      }
      if(faces.length){
        arc.raised??=liftedArc(arc.limb);
        calibrate(points.filter(p=>p.edges.length),faces,arc.raised);
      }
    }
    for(const {i,ia,ib,point,s} of records){
      const f=divisions*point.f,lo=Math.min(divisions-1,Math.floor(f)),u=f-lo;
      joints.setComponent(i,ia,steps[lo]);
      joints.setComponent(i,ib,steps[lo+1]);
      // Quantize the final slot by subtraction: byte weights still
      // sum to exactly 255. Preserve the split between spinal segments.
      let total=1;
      for(let k=0;k<4;k++)if(k!==ia&&k!==ib){
        if(point.s!==s&&s<1)weights.setComponent(i,k,weights.getComponent(i,k)*(1-point.s)/(1-s));
        total-=weights.getComponent(i,k);
      }
      weights.setComponent(i,ia,(1-u)*total);
      weights.setComponent(i,ib,Math.max(0,total-weights.getComponent(i,ia)));
    }
  }
}

const bindings=new WeakMap();
export function bindShoulders(meshes,shoulders,fit,{redistribute=true,native=false,coverage=''}={}){
  const key=[redistribute,native,coverage].join(':');
  const rigs=new Map(),layers=[];
  for(const mesh of meshes){
    const {geometry:g,skeleton}=mesh;
    if(!g.attributes.skinWeight||!g.attributes.skinIndex)continue;
    if(!rigs.has(skeleton))rigs.set(skeleton,expand(skeleton,redistribute?shoulders:[]));
    const rig=rigs.get(skeleton);
    if(!rig.arcs.length&&!fit)continue;
    // Leave the original 53-joint geometry valid for unposed clones.
    // Animated instances share one expanded copy, never bone palettes.
    if(!bindings.has(g))bindings.set(g,new Map());
    const variants=bindings.get(g);
    if(!variants.has(key)){
      const geometry=g.clone();
      fit?.(mesh,geometry);
      if(rig.arcs.length)retarget(geometry,rig.arcs);
      variants.set(key,{geometry,users:0});
    }
    const binding=variants.get(key);
    binding.users++;
    mesh.geometry=binding.geometry;
    mesh.skeleton=rig.skeleton;
    layers.push({mesh,g,skeleton});
  }
  return ()=>{
    for(const {mesh,g,skeleton} of layers){
      mesh.skeleton=skeleton;
      mesh.geometry=g;
      const entry=bindings.get(g).get(key);
      if(--entry.users)continue;
      entry.geometry.dispose();
      bindings.get(g).delete(key);
    }
    for(const [source,rig] of rigs){
      for(const helper of rig.skeleton.bones.slice(source.bones.length))helper.removeFromParent();
      rig.skeleton.dispose();
    }
  };
}
