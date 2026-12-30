import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Bone,BufferAttribute,Group,MeshDepthMaterial,MeshDistanceMaterial,MeshStandardMaterial,
  PerspectiveCamera,PlaneGeometry,ShaderLib,Skeleton,SkinnedMesh,Texture,Vector3} from 'three';
import {createPapillae,tessellatePad} from '../presentation/people-papillae.js';
import {papillaryShape,skinFunctions} from '../presentation/people-folds.js';
import {dressSurface} from '../presentation/people-surface.js';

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
    equal(shader.vertexShader.match(/vec3 raisedPad\(\)/g)?.length,1);
    equal(shader.vertexShader.match(/transformed\+=reliefShift/g)?.length,1);
    ok(shader.vertexShader.indexOf('fingerChart();')<shader.vertexShader.indexOf('transformed+=reliefShift'));
    ok(shader.vertexShader.indexOf('transformed+=reliefShift')<shader.vertexShader.indexOf('#include <skinning_vertex>'));
  }
  equal(axes.value.length,30);
});
