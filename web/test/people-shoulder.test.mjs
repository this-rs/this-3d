import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {Bone,BufferGeometry,Float32BufferAttribute,Group,PerspectiveCamera,Skeleton,SkinnedMesh,Vector3} from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {createAvatar} from '../examples/descent/avatar.js';
import {bindShoulders,createShoulder} from '../presentation/people-shoulder.js';
import {createPeopleLead} from '../presentation/people-lead.js';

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
