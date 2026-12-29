import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Frustum,Group,Line3,Matrix4,OrthographicCamera,PerspectiveCamera,Vector3} from 'three';
import {bakeForest,createForest,crowns} from '../examples/descent/forest.js';
import {tall} from '../examples/descent/ecology.js';
import {buildTree,createTimber,each,full,shaded,treeForm,treeShape} from '../examples/descent/timber.js';
import {createClearance} from '../examples/descent/clearance.js';
import {places,ranges,sprayBytes,inWood} from '../examples/descent/tree-mesh.js';
import {plantWindGLSL} from '../examples/descent/plant-light.js';
import {shootBatches} from '../examples/descent/shoots.js';
import {createSunMap} from '../examples/descent/sun-map.js';
import {elevation} from '../examples/descent/site.js';
import {grown,impostors,standing,trees,wood as solved} from './support/grown-stand.mjs';

const sun=new Vector3(.748,.36,-.567).normalize();
const at=(tree,k)=>{
  const v=new DataView(tree.spray.buffer,tree.spray.byteOffset+sprayBytes*k,sprayBytes);
  return [v.getUint16(0,true)/65535-.5,v.getUint16(2,true)/65535-1/32,v.getUint16(4,true)/65535-.5].map(x=>x*tree.size);
};

test('eighteen trees, six of each family from a sapling to a tall tree, inside their boxes',()=>{
  equal(trees.length,3*each);
  for(const [form,tree] of trees.entries()){
    equal(tree.family,Math.floor(form/each));
    ok(tree.sprays>100&&tree.runs.reduce((a,b,i)=>a+(i&1?b:0),0)===tree.points);
    if(form%each)ok(tree.height>trees[form-1].height-3);
    const {x:size,y:height,w:half}=impostors.boxes[form];
    equal(size,tree.size);
    equal(height,tree.height);
    ok(half>.05&&half<=.75);
    for(let k=0;k<tree.sprays;k++){
      const [x,y,z]=at(tree,k);
      ok(y>=-.01&&y<=tree.height+.1&&Math.hypot(x,z)<=half*tree.height);
    }
  }
  // Those that grew between others have a bare stem, and one can walk
  // under all that are taller than a man on a horse.
  for(let family=0;family<3;family++){
    const lowest=form=>Math.min(...Array.from({length:trees[form].sprays},(_,k)=>at(trees[form],k)[1]))/trees[form].height;
    ok(lowest(6*family+5)>lowest(6*family));
    for(let n=1;n<each;n++)ok(lowest(6*family+n)*trees[6*family+n].height>1.6);
  }
});

test('the shade on the ground is that of the trees that stand there',()=>{
  equal(crowns.length,trees.length);
  for(const [form,tree] of trees.entries()){
    const bins=Array.from({length:24},()=>[]);
    for(let k=0;k<tree.sprays;k++){
      const [x,y,z]=at(tree,k);
      bins[Math.min(23,Math.max(0,Math.floor(24*y/tree.height)))].push(Math.hypot(x,z));
    }
    let seen=0;
    const base=bins.findIndex(b=>(seen+=b.length)>.05*tree.sprays)/24;
    const wide=Math.max(...bins.map(b=>b.length>.02*tree.sprays?b.sort((a,c)=>a-c)[Math.floor(.9*b.length)]:0))/tree.height;
    ok(Math.abs(crowns[form][0]-base)<.02&&Math.abs(crowns[form][2]-wide)<.02,'stale crown '+form);
    ok(crowns[form][1]>=crowns[form][0]);
  }
});

test('each level is a lighter tree with the same stem, sound indices and nothing thrown out of its box',()=>{
  for(const [form,tree] of trees.entries()){
    let last=Infinity;
    for(let level=0;level<4;level++){
      const g=buildTree(tree,level),{position,local,leaf}=g.attributes,n=position.count;
      ok(g.userData.triangles<last&&g.index.array.every(i=>i<n));
      last=g.userData.triangles;
      // The cylinder scan uses the first index at each boundary as
      // the start of the corresponding contiguous vertex range.
      const {trunkEnd,branchEnd,wood}=g.userData;
      let first=0;
      for(const end of [trunkEnd,branchEnd,wood,g.index.count]){
        if(first===end)continue;
        const low=g.index.array[first],high=end===g.index.count?n:g.index.array[end];
        ok(g.index.array.subarray(first,end).every(k=>k>=low&&k<high));
        first=end;
      }
      let foot=Infinity,top=-Infinity;
      for(let i=0;i<n;i++){
        const kind=Math.round(4*local.getW(i));
        ok(kind>=0&&kind<=2);
        if(kind===2){
          // The stem starts in the soil, deep enough for a slope.
          const y=(position.getY(i)-1/32)*tree.size;
          foot=Math.min(foot,y);top=Math.max(top,y);
        }
        ok(Math.hypot(local.getX(i),local.getY(i),local.getZ(i))*1.5<1.6);
        ok(leaf.getX(i)>=0&&leaf.getX(i)<=1);
      }
      ok(foot<-.02*tree.size&&top<=tree.height+.1,'stem of tree '+form);
      g.dispose();
    }
    ok(last<26000,'a far tree costs '+last+' triangles');
  }
});

test('atlas and sites reuse packed vertices with independent GPU handles',t=>{
  const atlas=treeShape(trees,0,1);
  atlas.dispose();
  const first=createTimber(trees,{sun}),next=createTimber(trees,{sun});
  t.after(()=>next.dispose());
  const a=first.samples[1].geometry,b=next.samples[1].geometry;
  equal(a.index.array,atlas.index.array);
  equal(a.index.array,b.index.array);
  ok(a.index!==b.index&&a.index!==atlas.index);
  for(const [name,source] of Object.entries(atlas.attributes)){
    const x=a.attributes[name],y=b.attributes[name];
    equal(x.array,source.array);
    equal(x.array,y.array);
    ok(x!==y&&x!==source);
    equal(x.normalized,source.normalized);
    equal(x.itemSize,source.itemSize);
    if(source.isInterleavedBufferAttribute){
      ok(x.data!==y.data&&x.data!==source.data);
      equal(x.offset,source.offset);
      equal(x.data.stride,source.data.stride);
    }
  }
  equal(b.attributes.position.data,b.attributes.rank.data);
  ok(a.attributes.root.array!==b.attributes.root.array);
  first.dispose();
  equal(treeShape(trees,0,1),atlas);
});

test('whoever stands within reach of a leaf does not see its picture too',t=>{
  // A crown is wide: its leaves can be at the eye while its stem is of the
  // second level. `reach` in forest.js goes that far.
  const timber=createTimber(trees,{sun});
  t.after(()=>timber.dispose());
  const tallest=1.3*Math.max(...trees.map(tree=>tree.height)),furthest=.62*tallest+5;
  const [beside,further]=timber.samples.map(m=>m.material.defines);
  ok('NEAR' in beside&&'NEAR' in further);
  // What a frame needs is compiled before it is met: one program for all
  // families, whatever is nearby.
  equal(new Set(timber.samples.map(m=>JSON.stringify(m.material.defines))).size,4);
  ok(furthest<ranges[1],'leaves from '+furthest+' m on, and the third level from '+ranges[1]);
});

test('tree and shadow batches upload only changed records, including a temporarily hidden tail',t=>{
  const timber=createTimber(trees,{sun});
  t.after(()=>timber.dispose());
  const roots=new Float32Array([1,2,3].flatMap(x=>[x,0,0,5,1,0,1,1,1,0,0,0,1,1,1,0]));
  const [,tree,shade]=timber.samples;
  const [day,cast]=[tree,shade].map(m=>m.geometry.attributes.root.data);
  function draw(ids,opacity=1){
    for(const id of ids){
      timber.add(id,roots,16*id,20,id===1?opacity:1);
      timber.cast(id,roots,16*id);
    }
    timber.finish();
    timber.castEnd();
  }
  draw([0,1,2]);
  const versions=[day.version,cast.version];
  for(const buffer of [day,cast]){
    deepEqual(buffer.updateRanges,[{start:0,count:63}]);
    buffer.onUploadCallback();
  }
  draw([0,1,2]);
  deepEqual([day.version,cast.version],versions);
  draw([0,1,2],.37);
  deepEqual(day.updateRanges,[{start:28,count:1}]);
  equal(day.array[28],Math.fround(.37));
  deepEqual(cast.updateRanges,[]);
  day.onUploadCallback();
  draw([0,2,1]);
  draw([0]);
  draw([0,2,1]);
  for(const buffer of [day,cast]){
    deepEqual(buffer.updateRanges,[{start:21,count:42}]);
    deepEqual([buffer.array[0],buffer.array[21],buffer.array[42]],[1,3,2]);
  }
});

test('sun casters outside all receiver rays drop out while the sunward and rim trees stay',t=>{
  // Sun at positive Z. Both the corner and the deep tree would pass
  // the old square test. A distant tree towards the sun must remain.
  const positions=[[60,60,0],[0,0,-95],[0,0,95],[62,0,0],[0,0,-62]];
  const packed=Float32Array.from(positions.flatMap(([x,y,z])=>[x,y-2.5,z,5,1,0,1,1,1,0,0,0,1,1,1,0]));
  const forest=createForest(null,sun,0,null,{
    packed,runs:[packed.length],boxes:[-5,-5,-100,70,70,100],
    obstacles:new Float32Array(positions.length*3),shade:new Uint8Array(1024**2),
  },undefined,grown);
  t.after(()=>forest.dispose());
  const camera=new OrthographicCamera(-64,64,64,-64,0,380);
  camera.position.z=190;
  camera.updateMatrixWorld();
  forest.cast(camera,64);
  const g=forest.timber.samples[2].geometry,{root}=g.attributes;
  deepEqual(Array.from({length:g.instanceCount},(_,i)=>[root.getX(i),root.getY(i)+2.5,root.getZ(i)]),positions.slice(2));
});

test('draw ranges omit only sprays already collapsed by the shader, even on a shared shadow mesh',t=>{
  const timber=createTimber(trees,{sun});
  t.after(()=>timber.dispose());
  const roots=Float32Array.from([0,24].flatMap(z=>[0,0,z,5,1,0,1,1,1,0,0,0,1,1,1,0]));
  const eye=new Vector3(0,2.5,80);
  const draw=()=>{
    for(const i of [0,16]){
      timber.add(i,roots,i,60,1,eye);
      timber.cast(i,roots,i);
    }
    timber.finish();
    timber.castEnd();
  };
  draw();
  const day=timber.group.children.find(m=>m.visible).geometry,shade=timber.samples[2].geometry;
  equal(day.index,shade.index);
  function verify(g,kept){
    const {rank,local}=g.attributes;
    ok(g.drawRange.count<g.index.count);
    equal(g.drawRange.count%3,0);
    for(let i=g.drawRange.count;i<g.index.count;i++){
      const vertex=g.index.array[i];
      ok(rank.getX(vertex)>=kept&&local.getW(vertex)===0);
    }
  }
  verify(shade,shaded[0]);
  verify(day,full[0]/56);
  eye.z=40;
  draw();
  equal(day.drawRange.count,day.index.count);
  verify(shade,shaded[0]);
});

test('a downward look keeps the trunk and restores the entire shared range for a visible crown',t=>{
  const timber=createTimber(trees,{sun});
  t.after(()=>timber.dispose());
  const camera=new PerspectiveCamera(35,1.8,.1,500);
  const clip=new Matrix4(),frustum=new Frustum();
  const data=Float32Array.from([0,-14,40].flatMap(y=>[0,y,-.4,20,1,0,1,1,1,.04,-.03,.01,1,1,1,0]));
  const form=treeForm(0,20,data[11]),source=treeShape(trees,form,0);
  camera.position.y=1.7;
  camera.rotation.x=-Math.PI/2;
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  function draw(ids,cull=true){
    for(const id of ids)ok(timber.add(id,data,id*16,10,1,camera.position,cull?frustum:null,camera.projectionMatrix.elements[5]));
    timber.finish();
    return timber.group.children.find(m=>m.visible)?.geometry;
  }
  // The stem alone, that has a mesh of its own. What would come next in
  // the mesh of the tree is its limbs.
  ok(draw([0]).attributes.sheet);
  const g=draw([0,1]),{trunkEnd}=source.userData;
  ok(!g.attributes.sheet&&g.drawRange.start===trunkEnd);
  // Even the lowest omitted vertex remains above the eye. Wind and
  // lean act horizontally. Allow maximum spray growth and wood width.
  const {position,local}=g.attributes;
  for(let k=g.index.array[trunkEnd];k<position.count;k++){
    const scale=20/trees[form].height;
    const dy=1.5*Math.abs(local.getY(k))*(local.getW(k)===0?2.05:1);
    ok(scale*((position.getY(k)-1/32)*trees[form].size-dy)-.01>camera.position.y);
  }
  equal(draw([2]),undefined);
  equal(draw([0,1]).drawRange.count,g.index.count-trunkEnd);
  ok(draw([0]).attributes.sheet);
  equal(draw([0],false).drawRange.count,g.index.count-trunkEnd);
});

test('near shoots match a full distance scan in drawing order across cell boundaries',t=>{
  const timber=createTimber(trees,{sun});
  t.after(()=>timber.dispose());
  const root=Float32Array.of(-3,2,1,14,1,0,1,1,1,0,0,2,1,1,1,0);
  const tree=trees[treeForm(1,14,0)],scale=14/tree.height,span=Math.fround(scale*.5);
  const score=(eye,x,y,z,size)=>((x-eye.x)**2+(y-eye.y)**2+(z-eye.z)**2)/Math.max(.15,size);
  const points=Array.from({length:tree.sprays},(_,i)=>
    at(tree,i).map((v,j)=>Math.fround(root[j]+scale*v)));
  let selected=0;
  for(let n=0;n<36;n++){
    const eye=new Vector3(-3+2*Math.cos(n),n*.5,1+2*Math.sin(n));
    const actual=[];
    timber.reach(0,root,0,eye,{score,collect:(source,i)=>actual.push([source[i],source[i+1],source[i+2]])});
    deepEqual(actual,points.filter(p=>score(eye,...p,span)<9));
    selected+=actual.length;
  }
  ok(selected>0);
});

test('the tree that stands somewhere follows from its height first, and from chance only then',()=>{
  const counts=new Map();
  for(let i=0;i<3000;i++){
    const h=4+18*i/3000,tint=(i*.377)%1-.5,form=treeForm(1,h,tint);
    equal(form,treeForm(1,h,tint));
    const n=form-each;
    ok(h<7.6?n===0:h<13.4?n===1||n===2:n>=3&&n<=5);
    // Never stretched to a giant nor shrunk to a toy.
    ok(h/trees[form].height>.55&&h/trees[form].height<1.6);
    counts.set(n,(counts.get(n)??0)+1);
  }
  equal(counts.size,each);
  ok([3,4,5].every(n=>counts.get(n)>300));
});

test('trees and their pictures share each stem in turn, without a jump and the same way back',t=>{
  const h=14,packed=new Float32Array([0,1,2].flatMap(family=>
    [0,0,0,h,1,0,1,1,1,0,0,2*family+.05,1,1,1,.09]));
  const forest=createForest(null,sun,0,null,{
    packed,runs:[48],boxes:[-6,-1,-6,6,16,6],obstacles:[0,0,.1,0,0,.1,0,0,.1],
    shade:new Uint8Array(1024**2),
  },undefined,grown);
  t.after(()=>forest.dispose());
  const camera=new PerspectiveCamera(),far=forest.mesh.children[0].geometry;
  function sample(d){
    camera.position.set(0,1.65,d);
    forest.update(1.7,camera,false);
    const near=standing(forest).map(s=>s[4]);
    return [near[0]??0,far.instanceCount?far.attributes.shape.getW(0):0];
  }
  deepEqual(sample(3),[1,0]);
  deepEqual(sample(100),[0,1]);
  const outward=Array.from({length:161},(_,i)=>sample(55+i*.25));
  for(let i=160;i>=0;i--){
    const back=sample(55+i*.25);
    deepEqual(back,outward[i]);
    // One of the two always has a solid half, and neither jumps.
    ok(Math.max(...back)>.49);
    if(i)for(let k=0;k<2;k++)ok(Math.abs(back[k]-outward[i-1][k])<.07);
  }
});

test('the leaves within reach grow from the sprays that they take the place of',t=>{
  const packed=new Float32Array([3,40,-5,16,.6,.8,.9,1,1.1,.03,-.02,2+.12,1,1,1,.2]);
  const forest=createForest(null,sun,0,null,{packed,runs:[16],boxes:[-10,30,-20,20,70,20],obstacles:[3,-5,.3],
    shade:new Uint8Array(1024**2)},undefined,grown);
  t.after(()=>forest.dispose());
  const tree=trees[treeForm(1,16,.12)],k=16/tree.height,wide=Math.sqrt(1.1);
  const [x,y,z]=at(tree,0);
  const foot=new Vector3(3+k*(.6*x*wide-.8*z*wide+.03*y),40+k*y,-5+k*(.8*x*wide+.6*z*wide-.02*y));
  const records=[];
  forest.timber.reach('t',packed,0,foot,{score:(eye,a,b,c)=>eye.distanceTo(new Vector3(a,b,c))<1?1:9,
    collect:(source,i,family)=>{equal(family,1);records.push(source.slice(i,i+16));}});
  ok(records.length>0);
  const nearest=records.sort((a,b)=>foot.distanceTo(new Vector3(...a))-foot.distanceTo(new Vector3(...b)))[0];
  ok(foot.distanceTo(new Vector3(...nearest))<.01);
  // Some are the end of a twig, and others the part before it.
  ok(records.some(r=>r[11]===-1)&&records.some(r=>r[11]>0));
  for(const r of records){
    ok(r.every(Number.isFinite)&&r[3]===1);
    // Its leaves have one size on any twig: metres of the drawing.
    const along=new Vector3(r[4],r[5],r[6]),across=new Vector3(r[8],r[9],r[10]);
    for(const v of [along,across])ok(v.length()>.95*k&&v.length()<1.1*k);
    ok(Math.abs(along.normalize().dot(across.normalize()))<.25);
    ok(r[7]>Math.max(0,r[11])&&r[7]<.6);
  }
});

test('the wood is as tall as real trees, and rarely a sapling',()=>{
  const {packed}=bakeForest(elevation,sun),heights=[];
  for(let k=3;k<packed.length;k+=16)heights.push(packed[k]);
  heights.sort((a,b)=>a-b);
  ok(heights.length>500&&heights[Math.floor(.5*heights.length)]>8&&heights.at(-1)>16&&heights.at(-1)<27);
  equal(tall(10),17);
});

test('the bark of each family is as it was solved, and goes on over the seam of its picture',()=>{
  const {data,wide,tall,layers}=solved.bark;
  // Moss comes after the three barks, and goes on over its edges as they do.
  equal(layers,4);
  const area=wide*tall,steep=[],cracks=[];
  for(let layer=0;layer<layers;layer++){
    const at=(x,y)=>4*(layer*area+(y%tall)*wide+x%wide);
    let lean=0,shut=0,edge=0,interior=0;
    for(let y=0;y<tall;y++)for(let x=0;x<wide;x++){
      const k=at(x,y);
      lean+=Math.abs(data[k]-127.5)+Math.abs(data[k+1]-127.5);
      shut+=data[k+2]<150;
      const dx=Math.abs(data[k+3]-data[at(x+1,y)+3]),dy=Math.abs(data[k+3]-data[at(x,y+1)+3]);
      if(x===wide-1)edge+=dx;
      if(y===tall-1)edge+=dy;
      interior+=dx+dy;
    }
    ok(edge/(wide+tall)<1.3*interior/(2*area),'a seam in '+layer);
    steep.push(lean/area);cracks.push(shut/area);
  }
  // A spruce has scales, a beech the skin of its first year, a pine plates.
  ok(cracks[0]>.05&&cracks[1]<.005&&cracks[2]>.08,cracks.join(' '));
  ok(steep[1]<.35*Math.min(steep[0],steep[2]),steep.join(' '));
  ok(steep[3]>2*steep[1]);
});

test('the view from the sun follows the eye by whole texels, and only when it has walked',t=>{
  let drawn=0;
  const domElement=new EventTarget();
  const renderer={domElement,getRenderTarget:()=>null,setRenderTarget(){},clear(){},render(){drawn++;}};
  const map=createSunMap(sun,renderer),eye=new Vector3(12.3,45.6,-7.8),q=new Vector3();
  t.after(()=>map.dispose());
  let casts=0;
  const cast=(camera,reach)=>{casts++;ok(reach>=50&&camera.isOrthographicCamera);};
  equal(map.uniforms.sunCentre.value.w,0);
  ok(map.update(eye,cast));
  const where=p=>q.copy(p).applyMatrix4(map.uniforms.sunMatrix.value).clone();
  const middle=where(eye);
  ok(Math.abs(middle.x-.5)<1/1024&&Math.abs(middle.y-.5)<1/1024&&Math.abs(middle.z-.5)<1e-3);
  // What stands between here and the sun is nearer to it.
  ok(where(eye.clone().addScaledVector(sun,20)).z<middle.z);
  const fixed=new Vector3(9,44,-3),before=where(fixed);
  eye.x+=3;
  equal(map.update(eye,cast),false);
  deepEqual(where(fixed),before);
  eye.x+=9;
  ok(map.update(eye,cast));
  const moved=where(fixed).sub(before).multiplyScalar(2048);
  for(const v of [moved.x,moved.y])ok(Math.abs(v-Math.round(v))<.02);
  equal(casts,2);
  equal(drawn,2);
  // A context that goes takes the map with it, whoever listens by then.
  let left=0;
  map.target.addEventListener('dispose',()=>left++);
  domElement.dispatchEvent(new Event('webglcontextlost'));
  equal(left,1);
  domElement.dispatchEvent(new Event('webglcontextrestored'));
  equal(map.uniforms.sunCentre.value.w,0);
  ok(map.update(eye,cast));
  // No shadow at night.
  const night=createSunMap(new Vector3(.9,-.2,0).normalize(),renderer);
  equal(night.update(eye,cast),false);
  night.dispose();
  map.dispose();
  left=0;
  domElement.dispatchEvent(new Event('webglcontextlost'));
  equal(left,0,'still listening after its view');
});

test('nothing of a tree goes through a trunk or a limb of another one, nor into the slope',()=>{
  // A crowded slope: one tree every three metres.
  const height=(x,z)=>.35*x+.6*Math.sin(.3*z),all=[];
  const random=(i,n)=>{const v=Math.sin(i*127.1+n*311.7)*43758.5453;return v-Math.floor(v);};
  for(let i=0;i<36;i++){
    const x=3*(i%6)+random(i,1),z=3*Math.floor(i/6)+random(i,2),a=6.283*random(i,3);
    all.push(new Float32Array([x,height(x,z),z,8+9*random(i,4),Math.cos(a),Math.sin(a),1,1,.8+.4*random(i,5),0,0,.6*random(i,6)-.3+2*(i%3),1,1,1,0]));
  }
  const formOf=data=>{const family=Math.round(.5*data[11]);return treeForm(family,data[3],data[11]-2*family);};
  const cut=createClearance(trees,{height,find:(x,z,r,visit)=>{
    for(const data of all)if(Math.hypot(data[0]-x,data[2]-z)<r)visit(data,0,formOf(data));}});
  // Every rod of a tree that is left, as the shader places it: found here
  // from the file, and looked at point by point.
  function rods(data){
    const form=formOf(data),tree=trees[form],{point,spray}=places(tree),gone=cut(data,0,form),out=[];
    const k=data[3]/tree.height,wide=Math.sqrt(data[8]);
    const put=(x,y,z)=>new Vector3(data[0]+k*wide*(data[4]*x-data[5]*z),data[1]+k*y,data[2]+k*wide*(data[5]*x+data[4]*z));
    const is=axis=>gone&&gone[axis>>5]>>>(axis&31)&1;
    let at=0;
    for(let axis=0;axis<tree.axes;axis++){
      const many=tree.runs[2*axis+1];
      // What bears it is gone: so is it.
      ok(!is(tree.runs[2*axis])||is(axis));
      for(let i=1;i<many&&!is(axis);i++){
        const a=4*(at+i-1),b=a+4;
        out.push([put(...point.slice(a,a+3)),put(...point.slice(b,b+3)),Math.max(point[a+3],point[b+3])*k*wide,axis]);
      }
      at+=many;
    }
    for(let i=0;i<tree.sprays;i++){
      const s=spray.slice(8*i,8*i+8);
      if(!is(s[7]))out.push([put(s[0],s[1],s[2]),put(s[0]+s[3],s[1]+s[4],s[2]+s[5]),.004*k,s[7]]);
    }
    return out;
  }
  const stand=all.map(rods),p=new Vector3(),q=new Vector3();
  let kept=0,whole=0,near=0;
  all.forEach((data,i)=>{
    const {axes}=trees[formOf(data)],gone=cut(data,0,formOf(data));
    whole+=axes;
    for(let a=0;a<axes;a++)kept+=!(gone&&gone[a>>5]>>>(a&31)&1);
    for(const [a,b,r,axis] of stand[i]){
      if(!axis)continue;
      p.lerpVectors(a,b,1);
      ok(p.y>height(p.x,p.z)||axis===0,'a branch in the slope');
    }
    for(const [j,other] of stand.entries())if(j!==i)for(const [c,d,thick] of other){
      // Its trunk, and limbs as thick as an arm.
      if(thick<.06)continue;
      for(const [a,b,r,axis] of stand[i]){
        if(!axis||r>=thick||a.distanceTo(c)>a.distanceTo(b)+c.distanceTo(d)+thick)continue;
        const n=Math.max(1,Math.ceil(a.distanceTo(b)/.05));
        for(let s=0;s<=n;s++){
          p.lerpVectors(a,b,s/n);q.subVectors(d,c);
          const t=Math.min(1,Math.max(0,p.clone().sub(c).dot(q)/Math.max(1e-9,q.lengthSq())));
          near++;
          ok(q.multiplyScalar(t).add(c).distanceTo(p)>=thick,'a branch through another tree');
        }
      }
    }
  });
  ok(near>1000&&kept>.5*whole&&kept<.98*whole,kept+' of '+whole+' left, '+near+' looks');
});

test('nothing sways where the leaves of a twig are drawn one by one',()=>{
  // They do not know how far their tree leans. So the wind must begin
  // beyond them, or they would leave the wood in every gust.
  const calm=Number(plantWindGLSL.match(/stemBend[^}]*smoothstep\(([\d.]+),/)[1]);
  const batch=shootBatches(new Group(),new Vector3(0,1,0),undefined,{grown:{}});
  const eye=new Vector3();
  for(const height of [6,14,22,34])for(let family=0;family<3;family++){
    const tree=trees[treeForm(family,height,0)],k=height/tree.height;
    // The centre of a spray, and the leaf at its near or far end.
    for(let d=0;d<6;d+=.01)if(batch.score(eye,d,0,0,.5*k)<9)ok(d<calm,d+' m at '+height+' m high');
  }
});

test('the approach worker transfers the exact mesh and cannot replace a live shape',async()=>{
  const {prepareShape,primeShape,missingShapes}=await import('../examples/descent/timber.js');
  const {buffers}=await import('../examples/descent/worker-buffers.js');
  const library=trees.slice();
  for(const [form,level] of [[4,3],[6,2]]){
    const packet=prepareShape(library[form],form,level);
    const copy=structuredClone(packet,{transfer:[...buffers(packet.mesh)]});
    equal(packet.mesh.foot.byteLength,0);
    primeShape(library,copy);
    ok(!missingShapes(library).some(([f,l])=>f===form&&l===level));
    const source=treeShape(library,form,level),reference=buildTree(library[form],level);
    equal(source.attributes.position.data,source.attributes.rank.data);
    deepEqual(source.userData,reference.userData);
    deepEqual(source.index.array,reference.index.array);
    for(const [name,a] of Object.entries(reference.attributes)){
      const b=source.attributes[name];
      equal(a.itemSize,b.itemSize);
      equal(a.normalized,b.normalized);
      deepEqual(a.array,b.array);
    }
    primeShape(library,copy);
    equal(treeShape(library,form,level),source);
  }
});

test('discarded shadows skip clearance and primed empty results are definitive',t=>{
  let solves=0;
  const timber=createTimber(trees,{sun,around:{height:()=>-1,find(){solves++;}}});
  t.after(()=>timber.dispose());
  const root=Float32Array.from([0,0,0,5,1,0,1,1,1,0,0,0,1,1,1,0]);
  timber.cast(0,root,0,140,64);
  equal(solves,0);
  timber.prime(0,null);
  timber.cast(0,root,0,33,64);
  equal(timber.cut(0,root,0),null);
  const mask=Uint32Array.of(2);
  timber.prime(16,mask);
  equal(timber.cut(16,root,0),mask);
  equal(solves,0);
  timber.cast(32,root,0,33,64);
  equal(solves,1);
  timber.prime(32,mask);
  ok(timber.cut(32,root,0)!==mask);
});

test('the leaves of a twig begin at the bark of what bears it, not in its wood',()=>{
  let begun=0;
  for(const tree of [trees[4],trees[10],trees[16]]){
    const {point,spray}=places(tree),bark=inWood(tree),starts=[0];
    for(let axis=0;axis<tree.axes;axis++)starts.push(starts[axis]+tree.runs[2*axis+1]);
    const p=new Vector3(),a=new Vector3(),b=new Vector3();
    for(let i=0;i<tree.sprays;i+=7){
      const o=8*i,axis=spray[o+7],bearer=tree.runs[2*axis],l=Math.hypot(spray[o+3],spray[o+4],spray[o+5]);
      ok(bark[i]>=0&&bark[i]<=.6*l+1e-6);
      // One that is hardly longer than its bearer is thick keeps its end.
      if(!l||!axis||starts[bearer+1]-starts[bearer]<2||bark[i]>.59*l)continue;
      if(bark[i])begun++;
      p.fromArray(spray,o).addScaledVector(a.fromArray(spray,o+3),bark[i]/l);
      for(let j=starts[bearer]+1;j<starts[bearer+1];j++){
        const line=new Line3(a.fromArray(point,4*j-4),b.fromArray(point,4*j)),t=line.closestPointToPointParameter(p,true)||0;
        const deep=point[4*j-1]+t*(point[4*j+3]-point[4*j-1])-line.at(t,new Vector3()).distanceTo(p);
        ok(deep<.0025,'leaves '+deep+' m deep in the wood');
      }
    }
  }
  ok(begun>1000,begun+' twigs that start in wood');
});
