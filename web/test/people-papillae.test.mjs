import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Bone,BufferAttribute,Group,MeshDepthMaterial,MeshDistanceMaterial,MeshStandardMaterial,
  Matrix4,PerspectiveCamera,PlaneGeometry,BufferGeometry,ShaderLib,Skeleton,SkinnedMesh,Texture,Vector3} from 'three';
import {createPapillae,tessellatePad} from '../presentation/people-papillae.js';
import {papillaryShape,skinFunctions} from '../presentation/people-folds.js';
import {bindKnuckles} from '../presentation/people-knuckles.js';
import {digitalFrames,dressSurface} from '../presentation/people-surface.js';

function setup(){
  const root=new Group(),g=new PlaneGeometry(.005,.007,4,5),m=new MeshStandardMaterial({name:'body'});
  const mesh=new SkinnedMesh(g,m);
  const bones=['LeftHandMiddle1','LeftHandMiddle2','LeftHandMiddle3'].map((name,i)=>{
    const bone=new Bone();bone.name=name;bone.position.y=(i-2)*.018;root.add(bone);return bone;
  });
  mesh.layers.enable(29);
  root.add(mesh);root.updateMatrixWorld(true);mesh.bind(new Skeleton(bones));
  mesh.customDepthMaterial=new MeshDepthMaterial();
  mesh.customDistanceMaterial=new MeshDistanceMaterial();
  m.defines.PEOPLE_DIGIT_FRAME=1;
  const {position:p,normal:n}=g.attributes;
  for(const [name,width] of Object.entries({digitChart:4,digitPad:2,skinIndex:4,skinWeight:4,fingerOffset:3}))
    g.setAttribute(name,new BufferAttribute(new Float32Array(p.count*width),width));
  for(let i=0;i<p.count;i++){
    const x=p.getX(i);
    p.setZ(i,-104*x*x);
    n.setXYZ(i,208*x,0,1);
    g.attributes.skinIndex.setX(i,2);
    g.attributes.skinWeight.setX(i,1);
    g.attributes.digitChart.setXYZW(i,3.8,1,.97,7);
  }
  return {root,mesh,g,bones};
}

test('pad surface keeps its perimeter, orientation and indexed midpoint ancestry',()=>{
  const {g}=setup(),original=g.index.array.slice();
  const part=tessellatePad(g,2);
  const {source,geometry:{index,attributes:{position:p,digitPad:d}},a,b}=part;
  deepEqual(g.index.array,original);
  equal(source.length,g.attributes.position.count);
  ok(p.count>1000&&p.count<165000);
  const edges=new Set(),v=new Vector3(),u=new Vector3(),x=new Vector3();
  for(let i=0;i<source.length;i++){
    const row=Math.floor(source[i]/5);
    const boundary=row===0||row===5||source[i]%5===0||source[i]%5===4;
    equal(d.getX(i),Number(!boundary));
  }
  for(let i=source.length;i<p.count;i++){
    ok(a[i]<i&&b[i]<i);
    const key=Math.min(a[i],b[i])*p.count+Math.max(a[i],b[i]);
    ok(!edges.has(key));edges.add(key);
    ok(d.getX(i)>0);
  }
  for(let t=0;t<index.count;t+=3){
    x.fromBufferAttribute(p,index.getX(t));
    u.fromBufferAttribute(p,index.getX(t+1)).sub(x);
    v.fromBufferAttribute(p,index.getX(t+2)).sub(x);
    ok(u.cross(v).z>0);
  }
});

test('one optical target at a time, pose transfer, raycasts, shadow layers and cleanup',()=>{
  const {root,mesh,g,bones}=setup();
  const camera=new PerspectiveCamera(15,1,.01,8);
  const base=g.index.array;
  mesh.raycast=()=>equal(g.index.array,base);
  const original=mesh.raycast;
  mesh.material.onBeforeRender=()=>{};
  const pad=createPapillae(root);
  function view(z){
    camera.position.set(0,0,z);camera.lookAt(0,0,0);
    pad.update(camera,1100);
  }
  view(2);
  equal(pad.vertices,0);equal(g.index.array,base);
  view(.8);
  equal(pad.active,'LeftHand');
  equal(mesh.children[0].material,mesh.material);
  view(.097);
  equal(pad.active,'LeftHandMiddle3');
  const render=mesh.children[0];
  ok(render.material.defines.PEOPLE_RAISED);
  equal(render.material.onBeforeRender,mesh.material.onBeforeRender);
  ok(render.customDepthMaterial.defines.PEOPLE_RAISED);
  ok(render.customDistanceMaterial.defines.PEOPLE_RAISED);
  equal(render.layers.mask,mesh.layers.mask);
  ok(g.index.array!==base);mesh.raycast();ok(g.index.array!==base);
  const shape=render.geometry;
  const get=mesh.getVertexPosition;
  mesh.getVertexPosition=function(i,out){get.call(this,i,out);out.z+=.0002;return out;};
  bones[2].rotation.z=.34;
  root.updateMatrixWorld(true);
  view(.095);
  equal(mesh.children[0].geometry,shape);
  for(let i=0;i<pad.vertices;i++)ok(Math.abs(shape.attributes.fingerOffset.getZ(i)-.0002)<1e-8);
  view(2);
  equal(g.index.array,base);
  equal(mesh.raycast,original);
  equal(mesh.children.length,0);
  view(.091);pad.dispose();
  equal(g.index.array,base);equal(mesh.children.length,0);
});

test('the patch transports the mixed skin normal when the knuckle bends, then relaxes',()=>{
  const {root,mesh,g,bones}=setup();
  const camera=new PerspectiveCamera(15,1,.01,8);
  camera.position.set(0,0,.097);
  const {normal,skinIndex,skinWeight}=g.attributes;
  g.setAttribute('fingerTurn',new BufferAttribute(new Float32Array(3*normal.count),3));
  for(let i=0;i<normal.count;i++){
    skinIndex.setY(i,1);
    skinWeight.setXY(i,.58,.42);
    normal.setXYZ(i,0,0,1);
  }
  const pad=createPapillae(root);
  for(const angle of [1.12,-.64,0]){
    bones[1].rotation.x=angle;
    root.updateMatrixWorld(true);
    pad.update(camera,1100);
    const {fingerTurn}=mesh.children[0].geometry.attributes;
    const theta=Math.atan2(.42*Math.sin(angle),.58+.42*Math.cos(angle));
    for(let i=0;i<fingerTurn.count;i++){
      ok(Math.abs(fingerTurn.getX(i)-Math.tan(theta/2))<1e-6);
      equal(Math.abs(fingerTurn.getY(i)),0);
      equal(Math.abs(fingerTurn.getZ(i)),0);
    }
  }
  pad.dispose();
});

test('the physical shift samples the same material field as the fragment pass',()=>{
  const code=src=>src.slice(src.indexOf('vec2 printFlow('),src.indexOf('return vec4(height,hue'));
  ok(code(papillaryShape).length>3000);
  equal(code(papillaryShape),code(skinFunctions));
  ok(!/dFdx|dFdy|fwidth/.test(papillaryShape));
  ok(papillaryShape.includes('cell=fingerprint('));
  ok(papillaryShape.includes('normalize(normal)*(.001*height)'));
});

test('all three raised passes evaluate identical grip and digit coordinates',()=>{
  const {mesh}=setup(),m=mesh.material,bones=[];
  for(const side of ['Left','Right'])for(const finger of ['Thumb','Index','Middle','Ring','Pinky']){
    for(let i=1;i<=3;i++){
      const b=new Bone();
      b.name=side+'Hand'+finger+i;
      b.position.y=.016*i;
      b.updateMatrixWorld(true);
      bones.push(b);
    }
  }
  mesh.bind(new Skeleton(bones));
  m.userData.this={teint:true};
  m.normalMap=new Texture();
  m.aoMap=new Texture();
  const skinEffort={value:[0,0,0,0]};
  dressSurface(mesh,null,{skinEffort},{seed:743});
  let axes;
  for(const [pass,source] of [[m,ShaderLib.standard],
      [mesh.customDepthMaterial,ShaderLib.depth],[mesh.customDistanceMaterial,ShaderLib.distance]]){
    const shader={...source,uniforms:{},defines:{...pass.defines,PEOPLE_RAISED:1,PEOPLE_DIGIT_FRAME:1}};
    pass.onBeforeCompile(shader);
    axes??=shader.uniforms.digitAxes;
    equal(shader.uniforms.digitAxes,axes);
    equal(shader.uniforms.skinEffort,skinEffort);
    equal(shader.uniforms.digitHinge.value.length,10);
    ok(shader.vertexShader.includes('hingeFrame.w=smoothstep'));
    ok(shader.vertexShader.includes('float mm=jointReliefMM'));
    equal(shader.vertexShader.match(/vec3 raisedPad\(\)/g)?.length,1);
    equal(shader.vertexShader.match(/transformed\+=reliefShift/g)?.length,1);
    ok(shader.vertexShader.indexOf('fingerChart();')<shader.vertexShader.indexOf('transformed+=reliefShift'));
    ok(shader.vertexShader.indexOf('transformed+=reliefShift')<shader.vertexShader.indexOf('#include <skinning_vertex>'));
  }
  equal(axes.value.length,30);
});

test('the cap is fitted in each oblique distal frame, including the opposed thumbs',()=>{
  const geometry=new BufferGeometry(),bones=[],boneInverses=[];
  const xyz=[],normals=[],indices=[],weights=[],expected=[];
  for(const [side,sign] of [['Left',1],['Right',-1]]){
    for(const [i,name] of ['Thumb','Index','Middle','Ring','Pinky'].entries()){
      const u=new Vector3(i ? .63*sign : .15,-.82,i ? .19 : -.61).normalize();
      const across=(i?new Vector3(sign,0,0):new Vector3(0,0,1)).cross(u).normalize();
      const dorsal=u.clone().cross(across);
      const origin=new Vector3(sign*.19,1.3,.03*i);
      for(let j=1;j<=3;j++){
        bones.push({name:side+'Hand'+name+j});
        const a=origin.clone().addScaledVector(u,.018*(j-3));
        boneInverses.push(new Matrix4().makeTranslation(-a.x,-a.y,-a.z));
      }
      const radius=.0078-.00061*i+(sign<0 ? .00014 : 0),length=.018+radius;
      const tip=origin.clone().addScaledVector(u,length).addScaledVector(dorsal,.0003*sign);
      expected.push({radius:radius*1000,z:1000*dorsal.dot(tip),at:xyz.length/3});
      function add(p,n){
        xyz.push(...p.toArray());normals.push(...n.toArray());
        indices.push(bones.length-1,0,0,0);weights.push(1,0,0,0);
      }
      const centre=tip.clone().addScaledVector(u,-radius);
      for(const theta of [0,.45,.92,Math.PI/2]){
        const n=u.clone().multiplyScalar(Math.cos(theta)).addScaledVector(dorsal,-Math.sin(theta));
        add(centre.clone().addScaledVector(n,radius),n);
      }
      add(centre.clone().addScaledVector(across,radius),across);
    }
  }
  for(const [name,data,size] of [['position',xyz,3],['normal',normals,3],['skinIndex',indices,4],['skinWeight',weights,4]]){
    geometry.setAttribute(name,new BufferAttribute(Float32Array.from(data),size));
  }
  geometry.setIndex([]);
  const mesh={geometry,skeleton:{bones,boneInverses}};
  bindKnuckles(mesh);
  const {digitSpan}=digitalFrames(mesh);
  for(const [i,{radius,z,at}] of expected.entries()){
    const cap=digitSpan.value[i];
    ok(Math.abs(cap.z-z)<.001);
    ok(Math.abs(cap.w-radius)<.001);
    const uv=geometry.attributes.digitChart;
    ok(Math.abs(uv.getZ(at))<1e-6);
    ok(Math.abs(uv.getZ(at+3)-1)<1e-6);
    ok(Math.abs(uv.getZ(at+4))<1e-6);
  }
});

// A cap decimated across a longitudinal UV split. A corner survives
// arbitrary linear subdivision, even with perfectly smooth normals.
function creasedCap(){
  const rig=setup(),{g}=rig;
  const {position:p,digitPad:d}=g.attributes;
  for(let i=0;i<p.count;i++)d.setY(i,14+p.getY(i)*1000);
  p.setZ(12,p.getZ(12)+.00028);
  return rig;
}

test('the cap rounds a high corner on either patch without moving the open border or nail bed',()=>{
  const {g}=creasedCap();
  const split=g.toNonIndexed();
  const p=split.attributes.position;
  split.setIndex(Array.from({length:p.count},(_,i)=>i));
  const guard=split.userData.nailGuard=new Float32Array(p.count);
  // Mark the nail on only one UV copy. Both must remain seated.
  guard[g.index.array.indexOf(13)]=1;
  for(const id of [2,new Set([2])]){
    const {source,geometry}=tessellatePad(split,id,id===2 ? .105 : 1.06);
    const q=geometry.attributes.position;
    const points=new Map();
    for(let i=0;i<source.length;i++){
      const j=source[i],k=g.index.getX(j);
      const ref=new Vector3().fromBufferAttribute(p,j),cur=new Vector3().fromBufferAttribute(q,i);
      if(k===13||k<5||k>=25||k%5===0||k%5===4)equal(cur.distanceToSquared(ref),0);
      if(points.has(k))deepEqual(points.get(k),cur);
      points.set(k,cur);
    }
    const turn=f=>f(12).sub(f(11)).angleTo(f(13).sub(f(12)));
    const before=turn(i=>new Vector3().fromBufferAttribute(g.attributes.position,i));
    const after=turn(i=>points.get(i).clone());
    ok(after<.75*before,'turn '+after+' from '+before);
  }
});

test('motion transports the faired cap instead of adding the removed corner back',()=>{
  const {root,g,mesh,bones}=creasedCap();
  const i=tessellatePad(g,2).source.indexOf(12);
  const camera=new PerspectiveCamera(15,1,.01,8);
  camera.position.set(0,0,.097);
  const pad=createPapillae(root);
  for(const angle of [0,.9,-.47]){
    bones[2].rotation.z=angle;
    root.updateMatrixWorld(true);
    pad.update(camera,1100);
    const {position,fingerOffset}=mesh.children[0].geometry.attributes;
    ok(g.attributes.position.getZ(12)-position.getZ(i)>.00008);
    ok(new Vector3().fromBufferAttribute(fingerOffset,i).length()<1e-8);
  }
  pad.dispose();
});

test('a hinge follows the posed chord, including its limit at full flexion',()=>{
  const {root,mesh,g,bones}=setup();
  const {position,skinIndex,normal}=g.attributes;
  for(let i=0;i<position.count;i++){
    skinIndex.setX(i,position.getY(i)>0?2:1);
    position.setZ(i,0);normal.setXYZ(i,0,0,1);
  }
  g.setAttribute('fingerTurn',new BufferAttribute(new Float32Array(3*position.count),3));
  const groups=bones.map(b=>b.name.slice(0,-1));
  const plan=tessellatePad(g,new Set([0,1,2]),1.06,groups);
  ok(plan.hinges.length>4);
  const lens=new PerspectiveCamera(15,1,.01,8);
  lens.position.set(0,0,.8);
  const detail=createPapillae(root);
  for(const angle of [0,.45,.95,1.53,.67,0]){
    bones[2].rotation.x=-angle;
    root.updateMatrixWorld(true);
    detail.update(lens,1200);
    equal(detail.active,'LeftHand');
    const render=mesh.children[0];
    const {fingerOffset}=render.geometry.attributes;
    const get=i=>render.getVertexPosition(i,new Vector3()).add(
      new Vector3().fromBufferAttribute(fingerOffset,i));
    for(const {i,j,k} of plan.hinges){
      const p=get(i),q=get(j),mid=p.clone().lerp(q,.5);
      const displacement=get(k).sub(mid);
      ok(displacement.length()<=.1241*p.distanceTo(q)+1e-8);
      if(!angle)ok(displacement.length()<1e-8);
      else ok(displacement.length()>1e-7);
    }
  }
  detail.dispose();
  plan.geometry.dispose();
});

test('both joint rings round across split UV charts in a moving hand',()=>{
  const {root,mesh,g,bones}=setup();
  const {position,normal,skinIndex}=g.attributes;
  const radius=.003;
  for(let i=0;i<position.count;i++){
    const angle=position.getX(i)/radius;
    skinIndex.setX(i,position.getY(i)>0?2:1);
    position.setX(i,radius*Math.sin(angle));
    position.setZ(i,radius*(Math.cos(angle)-1));
    normal.setXYZ(i,Math.sin(angle),0,Math.cos(angle));
  }
  g.setAttribute('fingerTurn',new BufferAttribute(new Float32Array(3*position.count),3));
  const split=mesh.geometry=g.toNonIndexed();
  split.setIndex(Array.from({length:split.attributes.position.count},(_,i)=>i));
  const plan=tessellatePad(split,new Set([0,1,2]),1.06,bones.map(b=>b.name.slice(0,-1)));
  const lens=new PerspectiveCamera(15,1,.01,8);
  lens.position.set(0,0,.8);
  const detail=createPapillae(root);
  for(const angle of [0,.83,1.37,0]){
    bones[2].rotation.x=-angle;
    root.updateMatrixWorld(true);
    detail.update(lens,1200);
    const render=mesh.children[0];
    const get=i=>render.getVertexPosition(i,new Vector3()).add(
      new Vector3().fromBufferAttribute(render.geometry.attributes.fingerOffset,i));
    const edges=new Map();
    for(const {i,j,k,near,far} of plan.moves){
      if(i>=plan.source.length||j>=plan.source.length)continue;
      const a=g.index.getX(plan.source[i]),b=g.index.getX(plan.source[j]);
      if(position.getY(a)!==position.getY(b))continue;
      const key=Math.min(a,b)*position.count+Math.max(a,b);
      const mid=get(k);
      if(edges.has(key))ok(mid.distanceTo(edges.get(key))<1e-8,'UV copies must stay joined');
      edges.set(key,mid);
      const start=get(i),chord=get(j).sub(start);
      const sag=radius-Math.sqrt(radius*radius-.25*chord.lengthSq());
      // As the two rings approach one another the outside corners
      // run out of clearance before the rest of the cylinder does.
      const altitude=m=>get(m).sub(start).cross(chord).length()/chord.length();
      const expected=Math.min(sag,.084*altitude(near),.084*altitude(far));
      const rise=mid.distanceTo(start.addScaledVector(chord,.5));
      ok(Math.abs(rise-expected)<.02*expected,'circumferential rise '+rise);
    }
    equal(edges.size,8);
  }
  detail.dispose();
  plan.geometry.dispose();
});
