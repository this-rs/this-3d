import {BufferAttribute,DynamicDrawUsage,MathUtils,Matrix4,Vector3} from 'three';
import {bindHandTissue} from './people-hand-tissue.js';
import {handEffort} from './people-tendons.js';
import {palmFrames} from './people-knuckles.js';

const v=()=>new Vector3();
const ab=v(),ac=v(),axis=v(),ga=v(),gb=v(),gc=v(),temp=v();
function area(a,b,c,out){
  return out.crossVectors(ab.subVectors(b,a),ac.subVectors(c,a));
}

// The hand stays in mesh space even for a pedestrian far from the origin.
// Weld UV seams. The metacarpal skin coupled to a phalanx can slide at
// reduced mobility. At the wrist only the small forearm patch carrying
// phalanx weights is mobile. It shares no constraints with the palm.
function bind(mesh){
  const {skeleton:{bones,boneInverses},geometry:{index,attributes:{position,skinWeight,skinIndex}}}=mesh;
  const palette=bones.map((b,i)=>({b,inverse:boneInverses[i],matrix:new Matrix4(),
    hand:b.name.includes('Hand'),forearm:b.name.endsWith('ForeArm'),
    side:b.name.startsWith('Left')?1:2,digit:/Hand\w+[123]$/.test(b.name)}));
  const weld=new Map(),vertices=[],points=[],faces=[];
  let first=Infinity,last=-Infinity;
  for(let i=0;i<position.count;i++){
    let max=0,primary;
    for(let k=0;k<4;k++){
      const weight=skinWeight.getComponent(i,k);
      if(weight>max){max=weight;primary=palette[skinIndex.getComponent(i,k)];}
    }
    if(!primary?.hand&&!primary?.forearm)continue;
    const base=temp.fromBufferAttribute(position,i);
    let point=weld.get(base.x);
    while(point&&!point.base.equals(base))point=point.next;
    if(!point){
      const blend=[];
      let hinge=false;
      for(let k=0;k<4;k++){
        const w=skinWeight.getComponent(i,k);
        if(!w)continue;
        const bone=palette[skinIndex.getComponent(i,k)];
        if(bone.digit)hinge=true;
        blend.push({m:bone.matrix.elements,w});
      }
      const mobility=primary.forearm ? .20 : primary.digit ? 1 : .65;
      point={base:base.clone(),i,ids:[],blend,arm:primary.forearm,
        free:hinge?mobility:0,side:primary.side,
        digit:primary.digit?primary.b.name.slice(0,-1):null,
        faces:[],source:v(),p:v(),r:new Float64Array(9),next:weld.get(base.x)};
      weld.set(base.x,point);
      points.push(point);
    }
    first=Math.min(i,first);last=Math.max(i,last);
    vertices[i]=point;
    point.ids.push(i);
  }
  for(let i=0;i<index.count;i+=3){
    const a=vertices[index.getX(i)],b=vertices[index.getX(i+1)],c=vertices[index.getX(i+2)];
    if(!a||!b||!c||!(a.free||b.free||c.free))continue;
    // A weight gradient can stretch a thin wrist triangle even when
    // all three vertices belong primarily to the forearm. Isolate that
    // correction so it cannot change the pressure on a fingertip.
    if(a.arm!==b.arm||b.arm!==c.arm)continue;
    const n=area(a.base,b.base,c.base,v()),rest=n.length();
    if(rest<2e-11)continue;
    n.divideScalar(rest);
    // Mean-ratio quality is one for an equilateral triangle. A thin UV
    // sliver amplifies even a tiny change of its short altitude. Hold
    // those faces closer to rest than the well-conditioned patches.
    const scale=ab.lengthSq()+ac.lengthSq()+b.base.distanceToSquared(c.base);
    const quality=2*Math.sqrt(3)*rest/scale,thin=Math.max(0,1-2*quality);
    const min=rest*(.46+.16*thin),max=rest*(2.12-.60*thin);
    // A long thin triangle can keep its area while its shortest
    // direction collapses. Include the phalanges as well as the webs.
    const length=ab.length();
    const material=!a.arm?{ix:1/length,iy:length/rest,shear:ab.dot(ac)/(length*length)}:null;
    const face={a,b,c,n,rest,min,max,material,normal:v(),scheduled:0};
    faces.push(face);
    for(const u of [a,b,c])u.faces.push(face);
  }
  const active=points.filter(p=>p.faces.length);
  const arches=palmArches(mesh,palette,active);
  const tissue=bindHandTissue(mesh,arches,active,faces);
  return {palette,points:active,faces,first,last,arches,tissue,
    joints:jointSleeves(mesh,palette,active)};
}

// Position and linear part of the same blended transform. Hand vertices
// have no expression or shoulder morph targets in the native rig.
function skin(u,p){
  const r=u.r;
  r.fill(0);
  let x=0,y=0,z=0;
  for(const {m,w} of u.blend){
    r[0]+=w*m[0];r[1]+=w*m[1];r[2]+=w*m[2];
    r[3]+=w*m[4];r[4]+=w*m[5];r[5]+=w*m[6];
    r[6]+=w*m[8];r[7]+=w*m[9];r[8]+=w*m[10];
    x+=w*m[12];y+=w*m[13];z+=w*m[14];
  }
  u.source.set(r[0]*p.x+r[3]*p.y+r[6]*p.z+x,
    r[1]*p.x+r[4]*p.y+r[7]*p.z+y,r[2]*p.x+r[5]*p.y+r[8]*p.z+z);
  u.p.copy(u.source);
}

function transport({a:{r:a},b:{r:b},c:{r:c},n:{x,y,z},normal}){
  normal.set((a[0]+b[0]+c[0])*x+(a[3]+b[3]+c[3])*y+(a[6]+b[6]+c[6])*z,
    (a[1]+b[1]+c[1])*x+(a[4]+b[4]+c[4])*y+(a[7]+b[7]+c[7])*z,
    (a[2]+b[2]+c[2])*x+(a[5]+b[5]+c[5])*y+(a[8]+b[8]+c[8])*z).normalize();
}

// The displacement budget applies to the combined area and strain
// projections. Both constraints share mobilities and anchors.
function move(u,g,s){
  if(!u.free)return;
  u.p.addScaledVector(g,s*u.free);
  const d=u.p.distanceToSquared(u.source),limit=u.arm ? .0003 : u.digit ? .002 : .0015;
  if(d>limit*limit)u.p.lerp(u.source,1-limit/Math.sqrt(d));
}
// Area alone cannot detect an extension and a simultaneous compression.
// Compute the columns of the deformation gradient F in the rest frame,
// then constrain the most violated singular value along its principal
// direction. The bounds are regularisation targets for compliant skin.
function strain({a,b,c,material:{ix,iy,shear}}){
  ab.subVectors(b.p,a.p);
  ac.subVectors(c.p,a.p).addScaledVector(ab,-shear).multiplyScalar(iy);
  ab.multiplyScalar(ix);
  const x=ab.lengthSq(),y=ac.lengthSq(),z=ab.dot(ac);
  const dev=Math.sqrt((x-y)**2+4*z*z);
  const hi=Math.sqrt(.5*(x+y+dev)),lo=Math.sqrt(Math.max(0,.5*(x+y-dev)));
  const longer=hi-1.72,shorter=.60-lo;
  if(longer<.0005&&shorter<.0005)return false;
  const stretch=longer>=shorter;
  // The major axis of F^T F and its perpendicular. The coefficients
  // below are the barycentric derivatives along this material axis.
  const angle=.5*Math.atan2(2*z,x-y)+(stretch?0:Math.PI/2);
  const cs=Math.cos(angle),sn=Math.sin(angle);
  const wb=cs*ix-sn*shear*iy,wc=sn*iy,wa=-wb-wc;
  axis.copy(ab).multiplyScalar(cs).addScaledVector(ac,sn).normalize();
  const den=a.free*wa*wa+b.free*wb*wb+c.free*wc*wc;
  if(den<1e-14)return false;
  const step=.85*(stretch?-longer:shorter)/den;
  move(a,axis,step*wa);move(b,axis,step*wb);move(c,axis,step*wc);
  return true;
}

// Project the double-area vector onto a spherical shell cut by the
// transported normal's half-space. Leave margin for neighbouring faces.
function project({a,b,c,rest,min,max,normal}){
  const n=area(a.p,b.p,c.p,axis),size=n.length(),signed=n.dot(normal);
  const desired=Math.max(min,Math.min(max,size));
  if(Math.abs(desired-size)<.0002*rest&&signed>=.20*rest)return false;
  if(signed*desired>=.2*rest*size&&size>1e-18)temp.copy(n).multiplyScalar(desired/size);
  else{
    temp.copy(n).addScaledVector(normal,-signed);
    const tangent=Math.sqrt(Math.max(0,desired**2-(.2*rest)**2));
    if(temp.lengthSq()>1e-22)temp.setLength(tangent).addScaledVector(normal,.2*rest);
    else temp.copy(normal).multiplyScalar(desired);
  }
  n.subVectors(temp,n);
  const error=n.length();
  if(error<.0002*rest)return false;
  n.divideScalar(error);
  ga.subVectors(b.p,c.p).cross(n);
  gb.copy(ac).cross(n);
  gc.crossVectors(n,ab);
  const norm=a.free*ga.lengthSq()+b.free*gb.lengthSq()+c.free*gc.lengthSq();
  if(norm<1e-18)return false;
  const step=.9*error/norm;
  move(a,ga,step);move(b,gb,step);move(c,gc,step);
  return true;
}

// A reduced deformation basis in the metacarpal frame. The palmar
// eminences lift either side of the central trough as the
// thumb opposes and the little finger flexes. The dorsal extensor
// tracks fan from the wrist to the individual metacarpal heads.
// Fit in bind space only once, including on the compact pedestrian rig.
function palmArches(mesh,palette,points){
  const normal=mesh.geometry.attributes.normal;
  if(!normal)return [];
  const arches=[];
  for(const frame of palmFrames(mesh)){
    if(!frame)continue;
    const {id,origin,forward,radial,length,dorsal}=frame;
    const wrist=palette[id],side=wrist.side;
    const digits=['Thumb','Index','Middle','Ring','Pinky'].map(name=>{
      const part=k=>palette.find(t=>t.b.name===wrist.b.name+name+k);
      const a=part(1),b=part(2),c=part(3);
      if(!a||!b||!c)return;
      const at=t=>v().setFromMatrixPosition(t.inverse.clone().invert());
      const base=at(a),middle=at(b),end=at(c);
      const axis=middle.clone().sub(base).normalize();
      const tip=end.clone().sub(middle).setLength(.136*length).add(end);
      base.sub(origin);
      return {axis,tip,pad:v(),a:a.matrix,b:b.matrix,c:c.matrix,
        x:base.dot(radial),y:base.dot(forward),load:0};
    });
    if(!digits.every(Boolean))continue;
    const width=digits[1].x-digits[4].x;
    if(width<.012)continue;
    const nodes=[];
    for(const u of points){
      if(u.side!==side||u.arm||!u.free||u.digit&&!u.digit.endsWith('Thumb'))continue;
      const p=ab.subVectors(u.base,origin),t=p.dot(forward)/length,x=p.dot(radial)/width;
      const facing=temp.fromBufferAttribute(normal,u.i).dot(dorsal);
      const edge=MathUtils.smoothstep(t,.06,.24)*(1-MathUtils.smoothstep(t,.74,1.04));
      if(!edge||Math.abs(x)>.92)continue;
      const volar=edge*MathUtils.smoothstep(-facing,.05,.70);
      const back=edge*MathUtils.smoothstep(facing,.18,.81);
      if(!volar&&!back)continue;
      // The trough between the two cushions deepens with the arch.
      const centre=Math.exp(-((x+.08)**2/.06+(t-.51)**2/.11));
      const weights=digits.map(({x:head,y},i)=>{
        let cushion=0;
        if(i===0||i===4){
          const lateral=i===0?head/width*(.58+.67*t):head/width*(.64+.54*t);
          const belly=Math.exp(-(((x-lateral)/.24)**2+((t-.43)/.33)**2));
          if(i===0)return volar*(1.68*belly-.38*centre);
          cushion=volar*(1.53*belly-.38*centre);
        }
        const along=t*length/Math.max(.3*length,y);
        const across=(x-head/width*(.27+.73*along))/.098;
        // Redistribute the surface on either side of the tendon.
        const ridge=Math.exp(-across*across)-.42*Math.exp(-.22*across*across);
        return cushion-1.22*back*ridge;
      });
      nodes.push({u,weights,volar});
    }
    arches.push({side,nodes,digits,dorsal,length,forward,wrist:wrist.b,hand:wrist.matrix});
  }
  return arches;
}

function cupPalm(arches,sides,tissue){
  let changed=false;
  for(const {side,nodes,digits,dorsal,length,hand,wrist} of arches){
    if(!(side&sides))continue;
    // Chord lengths of relative rotations measure excursion without
    // responding to a rigid swing of the wrist or the whole arm.
    for(const d of digits){
      ab.copy(d.axis).transformDirection(hand);
      ac.copy(d.axis).transformDirection(d.a);
      const basal=ab.distanceTo(ac);
      ab.copy(d.axis).transformDirection(d.b);
      d.load=MathUtils.smoothstep(.86*basal+.44*ab.distanceTo(ac),0,1.08);
      d.pad.copy(d.tip).applyMatrix4(d.c);
    }
    const effort=tissue&&handEffort(wrist);
    axis.copy(dorsal).transformDirection(hand);
    for(const {u,weights,volar} of nodes){
      let rise=0,clearance=Infinity;
      for(let i=0;i<digits.length;i++){
        const motor=effort?.[i];
        const drive=motor?(volar?motor.intrinsic:motor.extensor):0;
        rise+=weights[i]*(motor ? .52*digits[i].load+.64*drive : digits[i].load);
        if(volar)clearance=Math.min(clearance,u.source.distanceToSquared(digits[i].pad));
      }
      // Yield to fingertip contact before the area and strain solve.
      if(volar)rise*=MathUtils.smoothstep(clearance/(length*length),.045,.13);
      if(effort){
        // The deep sheet is measured along the outward surface normal.
        // On the dorsum that is opposite to the palmar lifting direction.
        u.belly=(volar?1:-1)*rise*length*12.7;
        continue;
      }
      if(Math.abs(rise)<1e-5)continue;
      move(u,axis,-rise*length*.0127);
      changed=true;
    }
  }
  return changed;
}

// The linear blend of two phalanx rotations narrows the joint. On
// the plane of flexion its maximum loss is 1 - cos(angle/2). Return
// part of that lost radius across the joint, spread along the skin
// instead of following the sharp edge of the rig's vertex weights.
function jointSleeves(mesh,palette,points){
  const {digitChart:chart,normal}=mesh.geometry.attributes;
  if(!chart||!normal)return [];
  const joints=new Map();
  for(const t of palette){
    if(!t.digit||!/[23]$/.test(t.b.name))continue;
    const prev=palette.find(x=>x.b===t.b.parent);
    if(!prev?.digit)continue;
    const start=v().setFromMatrixPosition(prev.inverse.clone().invert());
    const centre=v().setFromMatrixPosition(t.inverse.clone().invert());
    const along=centre.clone().sub(start).normalize();
    joints.set(t.b.name,{along,a:prev.matrix,b:t.matrix,side:t.side,nodes:[]});
  }
  for(const u of points){
    if(!u.digit)continue;
    const phase=chart.getX(u.i),k=Math.round(phase),joint=joints.get(u.digit+k);
    if(!joint)continue;
    const d=Math.abs(phase-k);
    const falloff=Math.max(0,1-(d/.49)**2)**2;
    if(falloff<.001)continue;
    const n=v().fromBufferAttribute(normal,u.i),facing=chart.getZ(u.i);
    // Keep the mobile dorsal envelope. Limit return between adjacent
    // fingers and attenuate it in the compressed volar fold.
    const radius=Math.min(.010,chart.getW(u.i)*.0005);
    const scale=radius*falloff*(.34+.48*Math.max(0,-facing)-.22*Math.max(0,facing));
    const ring=new Set();
    for(const f of u.faces)for(const p of [f.a,f.b,f.c])if(p!==u)ring.add(p);
    joint.nodes.push({u,n,scale,falloff,ring:[...ring],shift:v()});
  }
  return [...joints.values()];
}

function rotateLocal(out,r,{x,y,z}){
  return out.set(r[0]*x+r[3]*y+r[6]*z,r[1]*x+r[4]*y+r[7]*z,r[2]*x+r[5]*y+r[8]*z);
}

function restoreRadius(joints,sides){
  let changed=false;
  for(const {a,b,along,side,nodes} of joints){
    if(!(sides&side))continue;
    ab.copy(along).transformDirection(a);ac.copy(along).transformDirection(b);
    const loss=Math.max(0,1-.5*ab.add(ac).length());
    if(loss<.0002)continue;
    changed=true;
    for(const {u,n,scale,shift,ring,falloff} of nodes){
      rotateLocal(shift,u.r,n).normalize().multiplyScalar(Math.min(.00148,loss*scale));
      // Smooth the change of curvature in a co-moving frame. Filtering
      // absolute positions here would erase the rest knuckle and fold.
      ab.set(0,0,0);ac.set(0,0,0);
      for(const q of ring){ab.add(q.base);ac.add(q.source);}
      ab.multiplyScalar(1/ring.length).sub(u.base);
      ac.multiplyScalar(1/ring.length).sub(u.source);
      ac.sub(rotateLocal(temp,u.r,ab)).clampLength(0,.00115);
      shift.addScaledVector(ac,.72*falloff*Math.min(1,loss*10));
    }
    for(const {u,shift} of nodes)move(u,shift,1);
  }
  return changed;
}


export function bindFingerProjection(mesh,linkDelta){
  if(!mesh?.geometry.index)return;
  const g=mesh.geometry,links=g.attributes.liveLink.array;
  const dynamic=name=>{
    const a=new BufferAttribute(new Float32Array(3*g.attributes.position.count),3).setUsage(DynamicDrawUsage);
    g.setAttribute(name,a);
    return a;
  };
  const offset=dynamic('fingerOffset'),turn=dynamic('fingerTurn');
  const bones=mesh.skeleton.bones.filter(b=>/Hand\w+[123]$/.test(b.name));
  const pending=[[],[]],before=v(),after=v(),p=v();
  let generation=0;
  function revisit(u,next){
    for(const f of u.faces){
      if(f.scheduled===generation)continue;
      f.scheduled=generation;
      next.push(f);
    }
  }
  let model,dirty=false;
  function solve(values,sides){
    const {palette,points,faces,joints,arches}=model??=bind(mesh);
    for(const {b,inverse,matrix} of palette)
      matrix.multiplyMatrices(mesh.bindMatrixInverse,b.matrixWorld).multiply(inverse).multiply(mesh.bindMatrix);
    for(const u of points)if(u.side&sides)skin(u,linkDelta(links,u.i,values,0,p).add(u.base));
    dirty=restoreRadius(joints,sides);
    if(cupPalm(arches,sides,model.tissue))dirty=true;
    if(model.tissue?.apply(sides,move))dirty=true;
    // Sweep once, then revisit only the one-ring of changed triangles.
    let sweep=faces;
    for(let i=0;i<64&&sweep.length;i++){
      const next=pending[i%2];
      next.length=0;
      generation++;
      for(const f of sweep){
        if(!i){
          if(!(f.a.side&sides))continue;
          transport(f);
        }
        // Resolve strain and area together, reserving final iterations
        // for winding and area where the motion cap prevents satisfying both.
        const affected=i<40&&f.material&&strain(f);
        if(project(f)||affected){
          dirty=true;
          revisit(f.a,next);revisit(f.b,next);revisit(f.c,next);
        }
      }
      sweep=next;
    }
    if(!dirty)return;
    model.tissue?.finish();
    for(const u of points){
      if(!(u.side&sides)||u.p.equals(u.source))continue;
      before.set(0,0,0);after.set(0,0,0);
      for(const {a,b,c} of u.faces){
        before.add(area(a.source,b.source,c.source,temp));
        after.add(area(a.p,b.p,c.p,temp));
      }
      // Apply the one-ring's rotation to the authored shading normal.
      // Cayley coordinates keep a zero correction strictly neutral.
      before.normalize();after.normalize();
      axis.crossVectors(before,after).divideScalar(Math.max(1,1+before.dot(after)));
      temp.subVectors(u.p,u.source);
      for(const i of u.ids){
        temp.toArray(offset.array,3*i);
        axis.toArray(turn.array,3*i);
      }
    }
  }
  return {update(values){
    model?.tissue?.reset();
    const reset=dirty;
    if(reset){
      offset.array.fill(0,3*model.first,3*model.last+3);
      turn.array.fill(0,3*model.first,3*model.last+3);
      dirty=false;
    }
    // A resting pedestrian has no hand buffers to fit. Build the patch
    // lazily and restrict one-handed gestures to the active side.
    let sides=0;
    for(const b of bones)if(Math.abs(b.quaternion.w)<.99995)sides|=b.name.startsWith('Left')?1:2;
    if(sides)solve(values,sides);
    if(reset||dirty)for(const attr of [offset,turn]){
      if(!attr.updateRanges.length)attr.addUpdateRange(3*model.first,3*(1+model.last-model.first));
      attr.needsUpdate=true;
    }
  },reports:()=>g.userData.handTissue?.reports,dispose(){model?.tissue?.dispose();g.deleteAttribute('fingerOffset');g.deleteAttribute('fingerTurn');}};
}
