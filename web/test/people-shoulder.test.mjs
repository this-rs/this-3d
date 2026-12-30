import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {existsSync,readFileSync} from 'node:fs';
import {Bone,BufferAttribute,BufferGeometry,Float32BufferAttribute,Group,Matrix3,Matrix4,PerspectiveCamera,Ray,Skeleton,SkinnedMesh,Vector3} from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {createAvatar} from '../examples/descent/avatar.js';
import {sampleMobilite} from '../examples/descent/people-controls.js';
import {bindShoulders,createShoulder} from '../presentation/people-shoulder.js';
import {createPeopleLead} from '../presentation/people-lead.js';
import {createPasserby} from '../presentation/people-scene.js';
import {readAnatomy} from '../presentation/people-live.js';

const xyz=bone=>bone.getWorldPosition(new Vector3());
const down=new Vector3(0,-1,0);

test('the socket preserves its radius through scaption and restores the source binding',()=>{
  for(const side of [-1,1]){
    const root=new Group(),bones=[];
    for(const [x,y,z] of [[.025,.060,.094],[.124,-.042,-.090],[.024,-.296,-.024],[.054,-.254,.092]]){
      const bone=new Bone();
      bone.position.set(side*x,y,z);
      (bones.at(-1)??root).add(bone);
      bones.push(bone);
    }
    const [collar,arm,forearm,hand]=bones,rig={side,collar,arm,forearm,hand};
    root.updateMatrixWorld(true);
    const rest=xyz(arm),skeleton=new Skeleton(bones),g=new BufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute([rest.x+side*.05,rest.y,rest.z],3));
    g.setAttribute('skinIndex',new Float32BufferAttribute([0,1,0,0],4));
    g.setAttribute('skinWeight',new Float32BufferAttribute([.5,.5,0,0],4));
    const mesh=new SkinnedMesh(g);
    root.add(mesh);
    mesh.bind(skeleton);
    const pose=createShoulder(rig),unbind=bindShoulders([mesh],[rig]);
    let previous;
    for(let i=0;i<=100;i++){
      for(const b of bones)b.quaternion.identity();
      pose.raise(i/100);
      root.updateMatrixWorld(true);
      const socket=xyz(arm),elbow=xyz(forearm),wrist=xyz(hand);
      ok(Math.abs(socket.distanceTo(elbow)-forearm.position.length())<1e-6);
      ok(Math.abs(wrist.distanceTo(elbow)-hand.position.length())<1e-6);
      ok(Math.abs(mesh.getVertexPosition(0,new Vector3()).distanceTo(socket)-.05)<.0001);
      if(previous)ok(previous.distanceTo(wrist)<.031);
      previous=wrist;
    }
    const elevation=xyz(forearm).sub(xyz(arm)).angleTo(down);
    ok(elevation>2.8&&elevation<3);
    ok(xyz(arm).y-rest.y>.045&&xyz(arm).y-rest.y<.075);
    unbind();
    equal(mesh.skeleton,skeleton);
    equal(collar.children.length,1);
  }
});

test('a split UV seam preserves shared motion and byte sums across the armhole',()=>{
  const root=new Group(),bones=['Spine3','LeftShoulder','LeftArm','LeftForeArm','LeftHand'].map(name=>{
    const b=new Bone();b.name=name;return b;
  });
  const [,collar,arm,forearm,hand]=bones;
  bones.forEach((b,i)=>(i?bones[i-1]:root).add(b));
  arm.position.x=.15;
  forearm.position.y=-.3;
  hand.position.y=-.25;
  root.updateMatrixWorld(true);
  const a=[.17,-.03,.04],b=[.19,-.05,.03],c=[.17,-.08,.025],d=[.19,-.09,.025];
  const weights=[[64,98,93,0],[12,64,179,0],[32,110,113,0],[8,60,187,0]];
  const order=[0,1,2,1,3,2],g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([a,b,c,b,d,c].flat(),3));
  g.setAttribute('skinIndex',new BufferAttribute(new Uint8Array(order.flatMap(()=>[0,1,2,0])),4));
  g.setAttribute('skinWeight',new BufferAttribute(new Uint8Array(order.flatMap(i=>weights[i])),4,true));
  g.setIndex([0,1,2,3,4,5]);
  const mesh=new SkinnedMesh(g),rig={side:1,collar,arm,forearm,hand};
  root.add(mesh);mesh.bind(new Skeleton(bones));
  const restore=bindShoulders([mesh],[rig]);
  deepEqual(arm.quaternion.toArray(),[0,0,0,1]);
  createShoulder(rig).raise(1);
  root.updateMatrixWorld(true);
  const {skinWeight:w,skinIndex:j}=mesh.geometry.attributes;
  for(let i=0;i<order.length;i++){
    equal(w.array.subarray(i*4,i*4+4).reduce((a,b)=>a+b),255);
    ok(j.getY(i)>=bones.length||j.getZ(i)>=bones.length);
  }
  for(const [a,b] of [[1,3],[2,5]])
    ok(mesh.getVertexPosition(a,new Vector3()).distanceTo(mesh.getVertexPosition(b,new Vector3()))<1e-8);
  restore();
  deepEqual([...g.attributes.skinWeight.array],order.flatMap(i=>weights[i]));
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
for(const native of [false,true]){
  const file=native?dir&&join(dir,'lead.glb'):process.env.THIS_3D_PEOPLE_GLB;
  test('the runner retains deltoid surface area during scaption '+(native?'with People Live':'without Live'),{skip:!file},async t=>{
    const original={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
    Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
    t.after(()=>Object.assign(globalThis,original));
    const anatomy=native?{wasm:new WebAssembly.Module(readFileSync(join(dir,'people-live.wasm'))),
      data:readFileSync(join(dir,'lead.anatomy.bin'))}:undefined;
    const lead=await createPeopleLead(readFileSync(file),{anatomy});
    t.after(()=>lead.dispose());
    const camera=new PerspectiveCamera(35,1,.05,30);
    camera.position.set(-.35,1.66,1);
    const named=(side,n)=>lead.group.getObjectByName(side+n);
    for(const side of ['Left','Right']){
      const get=n=>named(side,n);

      let body;
      lead.group.traverse(o=>{if(o.isSkinnedMesh&&o.material.name==='body')body=o;});
      const origin=new Vector3().setFromMatrixPosition(body.skeleton.boneInverses[body.skeleton.bones.indexOf(get('Arm'))].clone().invert());
      const {index,attributes:{position}}=body.geometry;
      const vertices=new Map(),triangles=[];
      for(let i=0;i<position.count;i++){
        const p=new Vector3().fromBufferAttribute(position,i),d=p.clone().sub(origin);
        if(Math.abs(d.x)<.092&&d.y>-.10&&d.y<.085&&Math.abs(d.z)<.11)
          vertices.set(i,{bind:p,pose:new Vector3()});
      }
      const u=new Vector3(),v=new Vector3();
      const area=(a,b,c)=>u.subVectors(b,a).cross(v.subVectors(c,a)).length();
      for(let i=0;i<index.count;i+=3){
        const a=vertices.get(index.getX(i)),b=vertices.get(index.getX(i+1)),c=vertices.get(index.getX(i+2));
        if(!a||!b||!c)continue;
        const bind=area(a.bind,b.bind,c.bind);
        if(bind>1e-8)triangles.push({a,b,c,bind});
      }
      ok(triangles.length>1000);
      const pose=options=>lead.update(camera,800,0,undefined,false,options);
      for(const reach of [.42,.59,.9,1]){
        pose({reach});
        for(const [i,p] of vertices)body.getVertexPosition(i,p.pose);
        let crushed=0,stretched=0;
        for(const {a,b,c,bind} of triangles){
          const ratio=area(a.pose,b.pose,c.pose)/bind;
          ok(Number.isFinite(ratio));
          if(ratio<.35)crushed++;
          if(ratio>2.5)stretched++;
        }
        t.diagnostic(side+' reach '+reach+' of '+triangles.length+' triangles, '+crushed+' below 35%, '+stretched+' above 250%');
        ok(crushed<triangles.length*.035,side+' '+reach+' crushed '+crushed+'/'+triangles.length);
        ok(stretched<triangles.length*.08,side+' '+reach+' stretched '+stretched+'/'+triangles.length);
      }
      ok(xyz(get('ForeArm')).sub(xyz(get('Arm'))).angleTo(down)>2.8);
      pose({reach:1,tool:'mic'});
      const grip=xyz(get('Hand'));
      pose({tool:'mic'});
      ok(grip.distanceTo(xyz(get('Hand')))<1e-6);
    }
    if(native){
      lead.update(camera,800,0,undefined,false,{reach:1});
      checkSurfaces(t,lead,anatomy,'lead');
      for(const seconds of [3,5.05]){
        lead.update(camera,800,1,undefined,false,sampleMobilite(seconds));
        checkArmhole(lead);
      }
    }
    const get=n=>named('Right',n);
    // A shoulder carried only by the trunk would have no local travel.
    // Compare phase to the same-side wrist and foot in the chest frame.
    const sun=new Vector3(1,1,1).normalize(),light=createDaylight({sun});
    const actor=createAvatar({height:()=>0,sun,light});
    t.after(()=>{actor.dispose();light.dispose();});
    const chest=lead.group.getObjectByName('Spine3');
    const z=name=>chest.worldToLocal(xyz(get(name))).z;
    function centred(values){
      const mean=values.reduce((sum,x)=>sum+x,0)/values.length;
      return values.map(x=>x-mean);
    }
    const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
    const correlation=(a,b)=>dot(a,b)/Math.sqrt(dot(a,a)*dot(b,b));
    for(const speed of [1.35,4.7]){
      const shoulder=[],hand=[],foot=[];
      for(let i=0;i<32;i++){
        const elapsed=speed*10+i/25,distance=speed*elapsed;
        actor.update({x:0,z:-distance,base:0,yaw:0,elapsed,distance,speed,swim:0});
        lead.update(camera,800,elapsed,actor,true);
        shoulder.push(z('Arm'));
        hand.push(z('Hand'));
        foot.push(z('Foot'));
      }
      const travel=Math.max(...shoulder)-Math.min(...shoulder);
      ok(travel>(speed<2?.009:.017)&&travel<.034);
      ok(correlation(centred(hand),centred(shoulder))>.8);
      ok(correlation(centred(hand),centred(foot))<-.4);
    }
  });
}

// Compare oriented faces to their bind normal transported by the same
// bone rotations. A world-space dot product would count lifting the arm
// itself as a flip. The medial fold tracks the humeral axis, which varies
// notably with stature. The shoulder and fold samples may overlap.
function inspect(mesh,side){
  const {bones,boneInverses}=mesh.skeleton;
  const centre=name=>new Vector3().setFromMatrixPosition(
    boneInverses[bones.findIndex(b=>b.name===side+name)].clone().invert());
  const socket=centre('Arm'),axis=centre('ForeArm').sub(socket),length=axis.length(),sign=side==='Left'?1:-1;
  const rotations=bones.map((b,i)=>new Matrix3().setFromMatrix4(new Matrix4().copy(mesh.bindMatrixInverse)
    .multiply(b.matrixWorld).multiply(boneInverses[i]).multiply(mesh.bindMatrix)));
  const fraction=bones.map(b=>b.name.startsWith(side+'ArmSocket')?Number(b.name.slice((side+'ArmSocket').length)):
    Number(b.name===side+'Arm'||b.name===side+'ForeArm'||b.name.startsWith(side+'Hand')));
  const {index,attributes:{position,skinWeight,skinIndex,liveLink}}=mesh.geometry;
  const vertices=[];
  for(let i=0;i<position.count;i++){
    const bind=new Vector3().fromBufferAttribute(position,i),d=bind.clone().sub(socket),t=d.y/axis.y;
    const cap=Math.abs(d.x)<.092&&Math.abs(d.z)<.11&&d.y>-.10&&d.y<.085;
    const fold=t>.065&&t<.49&&Math.abs(sign*(d.x-axis.x*t)+.10*length)<.16*length&&
      Math.abs(d.z-axis.z*t)<.25*length;
    if(!cap&&!fold)continue;
    let sum=0,arm=0;
    for(let k=0;k<4;k++){
      const w=skinWeight.getComponent(i,k);
      sum+=w;
      arm+=w*fraction[skinIndex.getComponent(i,k)];
    }
    ok(Math.abs(sum-1)<1e-6);
    ok(liveLink.getX(i)!==65535,'unlinked shoulder sample');
    vertices[i]={bind,cap,fold,arm,i,pos:mesh.getVertexPosition(i,new Vector3())};
  }
  const metrics=()=>({count:0,crushed:0,stretched:0,flipped:0,gradient:0});
  const result={cap:metrics(),fold:metrics()};
  const cross=(a,b,c)=>new Vector3().subVectors(b,a).cross(new Vector3().subVectors(c,a));
  const tmp=new Vector3(),reference=new Vector3();
  for(let j=0;j<index.count;j+=3){
    const a=vertices[index.getX(j)],b=vertices[index.getX(j+1)],c=vertices[index.getX(j+2)];
    if(!a||!b||!c)continue;
    const normal=cross(a.bind,b.bind,c.bind);
    if(normal.length()<1e-8)continue;
    const posed=cross(a.pos,b.pos,c.pos),ratio=posed.length()/normal.length();
    ok(Number.isFinite(ratio));
    reference.set(0,0,0);
    for(const {i} of [a,b,c])for(let k=0;k<4;k++)
      reference.addScaledVector(tmp.copy(normal).applyMatrix3(rotations[skinIndex.getComponent(i,k)]),
        skinWeight.getComponent(i,k));
    for(const key of ['cap','fold'])if(a[key]&&b[key]&&c[key]){
      const m=result[key];
      m.count++;
      if(ratio<.35)m.crushed++;
      if(ratio>2.5)m.stretched++;
      if(reference.dot(posed)<0)m.flipped++;
      for(const [u,v] of [[a,b],[b,c],[c,a]])
        m.gradient=Math.max(m.gradient,.01*Math.abs(u.arm-v.arm)/u.bind.distanceTo(v.bind));
    }
  }
  return result;
}

function checkSurfaces(t,actor,anatomy,name){
  const {links}=readAnatomy(anatomy.data);
  const meshes=[];
  actor.group.traverse(m=>{if(m.geometry?.attributes.liveLink)meshes.push(m);});
  equal(meshes.length,links.length);
  let layers=0;
  for(const [i,mesh] of meshes.entries()){
    // The full index-to-cage mapping survives masking and retargeting.
    const {position,liveLink,skinIndex}=mesh.geometry.attributes;
    equal(liveLink.count,position.count);
    deepEqual(liveLink.array.subarray(0,links[i].length),links[i]);
    for(let j=links[i].length/4;j<liveLink.count;j++){
      equal(mesh.material.name,'body');
      ok(/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(mesh.skeleton.bones[skinIndex.getX(j)].name));
      for(let k=0;k<3;k++)ok(liveLink.getComponent(j,k)<actor.anatomyPoints);
    }
    const skin=mesh.material.name==='body';
    if(!(skin&&name==='lead')&&!['sports top','t-shirt','sweater','long sleeves'].includes(mesh.material.name))continue;
    layers++;
    for(const side of ['Left','Right']){
      const {cap,fold}=inspect(mesh,side);
      t.diagnostic(name+' '+side+' '+mesh.material.name+' '+JSON.stringify({cap,fold}));
      ok(cap.count>300&&fold.count>0);
      ok(cap.crushed<.035*cap.count&&cap.stretched<.08*cap.count&&cap.flipped<.03*cap.count);
      ok(cap.gradient<.6);
      if(skin){
        ok(cap.crushed<.012*cap.count&&cap.stretched<.05*cap.count&&cap.flipped<.018*cap.count);
        ok(fold.count>1000&&fold.crushed<.018*fold.count&&fold.stretched<.11*fold.count);
        ok(fold.flipped<.035*fold.count&&fold.gradient<.6);
      }else if(fold.count>200){
        ok(fold.crushed<.02*fold.count&&fold.stretched<.3*fold.count);
        ok(fold.flipped<.1*fold.count&&fold.gradient<.5);
      }
    }
  }
  equal(layers,name==='lead'?2:1);
}

for(const name of ['scene','variante/scene','extra/age/scene','extra/muscle/scene','extra/forte/scene']){
  const extra=name.startsWith('extra/');
  let file=dir&&join(dir,name);
  if(file&&extra&&!existsSync(file+'.glb'))file=join(dir,'..',name);
  test('the native sleeve retains its links and opens with the axilla '+name,
    {skip:!file||extra&&!existsSync(file+'.glb')},async t=>{
      const original={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
      Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
      t.after(()=>Object.assign(globalThis,original));
      const anatomy={wasm:new WebAssembly.Module(readFileSync(join(dir,'people-live.wasm'))),
        data:readFileSync(file+'.anatomy.bin')};
      const bytes=readFileSync(file+'.glb');
      const actor=await createPasserby(bytes,createHash('sha256').update(bytes).digest('hex'),{anatomy});
      t.after(()=>actor.dispose());
      const camera=new PerspectiveCamera(35,1,.05,30);
      camera.position.set(-.35,1.66,1);
      actor.update(camera,800,0,undefined,false,{reach:1});
      checkSurfaces(t,actor,anatomy,name);
    });
}

// A continuous skin index alone does not ensure the garment stays above
// it. Check the front of the runner's armholes in the flexion and overhead
// poses. Probe only the visible skin strip extending below each cloth edge.
function checkArmhole(actor){
  let body,top;
  actor.group.traverse(m=>{
    if(m.material?.name==='body')body=m;
    if(m.material?.name==='sports top')top=m;
  });
  const {index,attributes:{position}}=top.geometry;
  const cloth=Array.from({length:position.count},(_,i)=>top.getVertexPosition(i,new Vector3()));
  const skin=body.geometry.attributes.position,hit=new Vector3();
  const ray=new Ray(new Vector3(),new Vector3(0,0,1));
  let covered=0;
  for(const i of new Set(body.geometry.index.array)){
    if(skin.getY(i)<1.25||skin.getY(i)>1.39||skin.getZ(i)<.03||Math.abs(skin.getX(i))>.14)continue;
    body.getVertexPosition(i,ray.origin);
    ray.origin.z-=.015;
    let front=-Infinity;
    for(let j=0;j<index.count;j+=3){
      const a=cloth[index.getX(j)],b=cloth[index.getX(j+1)],c=cloth[index.getX(j+2)];
      if(ray.origin.y<Math.min(a.y,b.y,c.y)||ray.origin.y>Math.max(a.y,b.y,c.y))continue;
      if(ray.intersectTriangle(a,b,c,false,hit))front=Math.max(front,hit.z);
    }
    if(!Number.isFinite(front))continue;
    ok(front>=ray.origin.z+.015,'skin crosses the top at vertex '+i);
    covered++;
  }
  ok(covered>0);
}
