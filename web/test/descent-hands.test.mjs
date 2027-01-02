import test from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {athlete} from '../examples/descent/athlete.js';
import {createAvatar} from '../examples/descent/avatar.js';
import {createHands} from '../examples/descent/hands.js';

// Bind landmarks in millimetres, rounded independently of the rig.
// Each row runs from the proximal anchor to the fingertip.
const landmarks=[
  [[177,811,27],[148,802,41],[128,778,55],[114,755,55]],
  [[187,740,28],[179,714,29],[167,692,28],[151,670,27]],
  [[200,738,6],[191,704,1],[180,678,-3],[166,654,-7]],
  [[207,743,-11],[200,714,-19],[192,690,-25],[181,667,-33]],
  [[206,752,-31],[201,733,-38],[195,719,-42],[187,702,-49]],
].map(row=>row.map(point=>new Vector3(...point).multiplyScalar(.001)));

function transform(uniforms,id,p){
  return p.clone().applyQuaternion(uniforms.digitRotation.value[id]).add(uniforms.digitShift.value[id]);
}

test('the 30 rigid finger links share their knuckles through curl and spread',()=>{
  const rig=createHands(),u=rig.uniforms,rotation=u.digitRotation.value;
  equal(rotation.length,31);
  equal(u.digitShift.value.length,31);
  for(const [curl,spread] of [[0,1],[.105,.19],[.325,.85],[.62,.52],[.95,.52],[1,0]]){
    rig.pose(1,curl,spread);
    rig.pose(-1,1-curl,1-spread);
    for(const offset of [0,15])for(const [finger,row] of landmarks.entries()){
      for(let j=0;j<3;j++){
        const id=offset+3*finger+j+1,previous=j?id-1:0;
        const start=transform(u,id,row[j]);
        const end=transform(u,id,row[j+1]);
        // Both neighbouring transforms must agree at the shared pivot.
        // Allow submillimetre error from the rounded landmarks.
        ok(start.distanceTo(transform(u,previous,row[j]))<.0006,'broken link '+id);
        ok(Math.abs(end.distanceTo(start)-row[j].distanceTo(row[j+1]))<1e-8);
        ok(Math.abs(rotation[id].length()-1)<1e-8);
        ok(rotation[id].dot(rotation[previous])>0,'antipodal blend '+id);
      }
    }
  }
});

test('both athlete LODs retain weighted vertices on every finger link and both wrists',t=>{
  for(const close of [false,true]){
    const geometry=athlete(close);
    t.after(()=>geometry.dispose());
    const {position,rig,digits}=geometry.attributes;
    equal(digits.count,position.count);
    const weights=new Float64Array(31),blended=new Set();
    for(let i=0;i<digits.count;i++){
      const a=digits.getX(i),b=digits.getY(i),w=digits.getZ(i);
      ok(Number.isInteger(a)&&Number.isInteger(b)&&a>=0&&b>=0&&a<=15&&b<=15);
      ok(w>=0&&w<=1);
      if(!a&&!b)continue;
      const mirrored=position.getX(i)<0,offset=mirrored?15:0;
      equal(rig.getX(i),mirrored?8:14);
      if(a)weights[offset+a]+=1-w;
      if(b)weights[offset+b]+=w;
      if(w>0&&w<1&&a&&b&&Math.abs(a-b)===1)blended.add(offset+Math.min(a,b));
    }
    for(let id=1;id<=30;id++){
      ok(weights[id]>1,'missing digit '+id);
      if(id%3)ok(blended.has(id),'unweighted transition '+id);
    }
  }
});

test('cavities stay local to skin folds and bare feet match their wetted area at both LODs',t=>{
  const means=[];
  for(const close of [false,true]){
    const g=athlete(close),{position,tint,panel}=g.attributes;
    t.after(()=>g.dispose());
    let face=0,count=0,palm=0;
    for(let i=0;i<position.count&&panel.getX(i)>=1;i++){
      const shade=tint.getX(i),y=position.getY(i);
      ok(shade>=0&&shade<=1);
      if(y>1.712)equal(shade,0,'no creases on the smooth crown');
      if(y>1.515&&position.getZ(i)>.07){face+=shade;count++;}
      if(y<.85&&panel.getX(i)>1.9)palm=Math.max(palm,shade);
    }
    ok(palm>.2&&face/count>.1);
    means.push(face/count);
    const a=new Vector3(),b=new Vector3(),c=new Vector3(),areas=[0,0];
    for(let i=0;i<g.index.count;i+=3){
      a.fromBufferAttribute(position,g.index.getX(i));
      b.fromBufferAttribute(position,g.index.getX(i+1));
      c.fromBufferAttribute(position,g.index.getX(i+2));
      if((a.y+b.y+c.y)/3<.103)areas[a.x>0?1:0]+=.5*b.sub(a).cross(c.sub(a)).length();
    }
    for(const area of areas)ok(Math.abs(area-.058)<.002);
  }
  ok(Math.abs(means[0]-means[1])<.025);
});

test('the running hand curls, the swimming fingers spread, and contact normals follow each palm',t=>{
  const sun=new Vector3(.748,.36,-.567).normalize();
  const light=createDaylight({sun}),actor=createAvatar({height:()=>0,sun,light});
  t.after(()=>{actor.dispose();light.dispose();});
  const u=actor.mesh.material.uniforms;
  function sample(speed,swim){
    actor.reset();
    const widths=[],reaches=[];
    let prior;
    for(let i=0;i<=120;i++){
      const elapsed=i/60;
      actor.update({x:-2,z:5,yaw:.52,base:-1.3*swim,pitch:.1,roll:-.08,elapsed,
        speed,swim,distance:elapsed*speed,wetsuit:true,close:true});
      actor.mesh.updateMatrixWorld();
      const poses=u.digitRotation.value;
      if(prior)for(let k=1;k<=30;k++)ok(poses[k].angleTo(prior[k])<.13);
      prior=poses.map(q=>q.clone());
      for(const side of [0,1]){
        // Tip spacing in the wrist frame isolates the finger motion
        // from the bend at the elbow and the full overhead recovery.
        const tips=landmarks.map((row,j)=>transform(u,15*side+3*j+3,row[3]));
        const width=tips[1].distanceTo(tips[4]);
        ok(width>.06&&width<.1);
        for(let j=1;j<4;j++)ok(tips[j].distanceTo(tips[j+1])>.015);
        widths.push(width);
        reaches.push(tips[2].distanceTo(new Vector3(.186,.85,0)));
        const expected=new Vector3(side?1:-1,0,0)
          .transformDirection(u.joints.value[side?8:14]).transformDirection(actor.mesh.matrixWorld);
        const {nx,ny,nz}=actor.contacts[side];
        ok(expected.distanceTo(new Vector3(nx,ny,nz))<1e-7);
      }
    }
    return {width:Math.max(...widths)-Math.min(...widths),
      minReach:Math.min(...reaches),maxReach:Math.max(...reaches)};
  }
  const run=sample(4.6,0),crawl=sample(1.9,1);
  ok(run.maxReach-run.minReach>.003);
  ok(crawl.minReach>run.maxReach+.005);
  ok(crawl.width>run.width+.005);
});
