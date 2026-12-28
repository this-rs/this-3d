import {test} from 'node:test';
import {deepEqual,equal,ok,notEqual} from 'node:assert/strict';
import {Box3,Frustum,Matrix4,PerspectiveCamera,Vector3} from 'three';
import {bakeForest,createForest,forestWeightGLSL,siteHabitat} from '../examples/descent/forest.js';
import {canopyPitch} from '../examples/descent/aerial-forest.js';
import {bakeTreeline,createTreeline} from '../examples/descent/treeline.js';
import {worldFrame} from '../examples/descent/world.js';
import {elevation,fov,grid} from '../examples/descent/site.js';
import {buildRings} from '../presentation/planet-rings.js';

test('geographic stands change with location and keep a continuous moisture field across neighbouring landings',()=>{
  const at=(lat,lon)=>siteHabitat(123,worldFrame(lat,lon));
  equal(at(0,0),null);
  equal(at(0,180).seed,at(0,-180).seed);
  const first=at(0,90),second=at(0,90.0001);
  notEqual(first.seed,second.seed);
  ok(Math.abs(first.moisture(11.11949,0)-second.moisture(0,0))<1e-4);
  ok(first.trees(80,.9)>first.trees(80,.1));
  equal(first.trees(880,.9),0);
  equal(first.grass(1300),0);
  equal(at(90,0).trees(80,1),0);
  equal(at(90,0).grass(80),0);
});

test('remote clearings and distant crowns share an altitude limit and a repeatable site seed',()=>{
  const sun=new Vector3(.748,.36,-.567).normalize();
  const height=(x,z)=>Math.abs(x)>600||Math.abs(z)>600?1200:46;
  const data=buildRings({...grid,height});
  function sample(lon){
    const origin=worldFrame(0,lon),forest=createForest(height,sun,123,origin);
    const layer=createTreeline(data,forest.atlas,sun,{},forest);
    try{
      layer.update(2,null,false);
      const {attributes:{root},instanceCount}=layer.mesh.geometry;
      ok(instanceCount>0);
      for(let i=0;i<instanceCount;i++)ok(root.getY(i)<777);
      for(const sign of [-1,1]) {
        ok(forest.obstacles.some(({z})=>sign*z>200));
        ok(forest.obstacles.some(({x})=>sign*x>200));
      }
      return [forest.obstacles[0].x,root.getX(0)];
    }finally{
      layer.dispose();
      forest.dispose();
    }
  }
  const first=sample(90),nearby=sample(90.0001);
  deepEqual(sample(90),first);
  for(let i=0;i<2;i++)notEqual(first[i],nearby[i]);
});

test('aerial coverage continues past the local stand without adding obstacles or terrain queries',t=>{
  const origin=worldFrame(10,20),sun=new Vector3(.748,.36,-.567).normalize();
  let probes=0;
  const height=(x,z)=>{
    ok(x*x+z*z<=393*393);
    probes++;
    return 72;
  };
  const baked=bakeForest(height,sun,origin);
  equal(baked.packed.length,16*probes);
  equal(baked.obstacles.length,3*probes);
  ok(probes>1000);
  const forest=createForest(height,sun,origin.seed,origin,baked,{atlas:{},silhouettes:{}});
  t.after(()=>forest.dispose());
  equal(forest.aerial,baked.aerial);
  const side=Math.sqrt(forest.aerial.length/2);
  let inner=0,outer=0;
  for(let j=0;j<side;j+=3)for(let i=0;i<side;i+=3){
    const k=2*(i+j*side),coverage=forest.aerial[k];
    ok(forest.aerial[k+1]<=coverage);
    if(!coverage)continue;
    const d=canopyPitch*Math.hypot(i+.5-side/2,j+.5-side/2);
    if(d<370)inner++;
    if(d>440&&d<875)outer++;
  }
  ok(inner>100&&outer>100);
  // At the rim of the local stand a walker must still meet full trees.
  const {packed}=baked;
  let k=0;
  while(k<packed.length&&Math.hypot(packed[k],packed[k+2])<390)k+=16;
  ok(k<packed.length);
  const [x,y,z,h]=packed.subarray(k,k+4);
  const [far,near]=forest.mesh.children;
  const camera=new PerspectiveCamera(fov,16/9,.12,103000);
  camera.position.set(x,y+1.7,z+5);
  forest.update(1.7,camera);
  function find(mesh){
    const {attributes:{root,shape},instanceCount}=mesh.geometry;
    for(let i=0;i<instanceCount;i++)
      if(root.getX(i)===x&&root.getZ(i)===z)return [root.getW(i),shape.getW(i)];
  }
  deepEqual(find(near),[h,1]);
  // Camera distance, not altitude over an unrelated landing point,
  // decides whether a resident root can still contribute.
  camera.position.set(x,y+80,z+20);
  camera.lookAt(x,y,z);
  forest.update(2000,camera);
  deepEqual(find(far),[h,1]);
  ok(far.material.vertexShader.includes(forestWeightGLSL));
  camera.position.y=y+580;
  forest.update(1.7,camera);
  equal(forest.mesh.visible,false);
  equal(far.geometry.instanceCount+near.geometry.instanceCount,0);
  camera.position.set(1050,y+1.7,z);
  camera.lookAt(x,y,z);
  forest.update(1.7,camera);
  equal(forest.mesh.visible,false);
  equal(forest.obstacles.length,probes);
  // Orbit must not even visit the regional grid. A promoted crown
  // outside the dense stand must still return after descending.
  const tree=packed.slice(k,k+16);
  tree[0]=1050;
  tree[2]=z-5;
  let visits=0;
  forest.attachTreeline((position,show)=>{visits++;show(tree,0,1);});
  camera.rotation.set(0,0,0);
  forest.update(1.7,camera);
  ok(forest.mesh.visible);
  equal(near.geometry.instanceCount,1);
  equal(near.geometry.attributes.root.getZ(0),tree[2]);
  const version=near.geometry.attributes.root.data.version;
  camera.position.y=13500000;
  const orbit={position:camera.position,updateMatrixWorld(){throw Error('unused orbital frustum');}};
  for(let i=0;i<3;i++)forest.update(13500000,orbit);
  equal(visits,1);
  equal(forest.mesh.visible,false);
  equal(near.geometry.instanceCount+far.geometry.instanceCount,0);
  camera.position.y=y+1.7;
  forest.update(1.7,camera);
  equal(visits,2);
  equal(near.geometry.instanceCount,1);
  equal(near.geometry.attributes.root.data.version,version);
});

test('an isolated crown casts a lobed shadow beyond a narrow stem in both sun directions',()=>{
  const height=(x,z)=>Math.hypot(x+221,z-75)<.5?120:-Infinity;
  for(const [a,b] of [[.748,-.567],[.567,.748]]){
    const sun=new Vector3(a,.36,b).normalize();
    const {packed,shade,aerial}=bakeForest(height,sun);
    equal(packed.length,16);
    equal(aerial,undefined);
    const [x,,z,h]=packed,length=Math.hypot(a,b);
    const extent=h*(1-.5*packed[15])*length/.36;
    let stem=0,contact=0,tip=0,left=0,right=0;
    for(let i=0;i<shade.length;i++){
      if(shade[i]>245)continue;
      const u=i%1024-511.5-x,v=Math.floor(i/1024)-511.5-z;
      const along=-(a*u+b*v)/length,across=(a*v-b*u)/length;
      if(along<1.5)contact++;
      if(along>2&&along<.28*extent&&shade[i]<200)stem++;
      if(along>.8*extent)tip++;
      if(along>.5*extent&&across>1.8)left++;
      if(along>.5*extent&&across< -1.8)right++;
    }
    ok(contact>0&&tip>0);
    equal(stem,0);
    ok(left>0&&right>0);
  }
});

test('turning preserves every visible crown in draw order, including deferred uploads',t=>{
  const sun=new Vector3(.748,.36,-.567).normalize();
  const data=buildRings({...grid,half:16,levels:1,minStep:45,height:()=>22});
  const baked=bakeTreeline(data,sun),{all,boxes}=baked;
  const layer=createTreeline(null,null,sun,{},null,baked);
  t.after(()=>layer.dispose());
  const camera=new PerspectiveCamera(fov,16/9,.12,103000);
  const geometry=layer.mesh.geometry,buffer=geometry.attributes.root.data;
  const uploaded=new Float32Array(all.length),expected=new Float32Array(all.length);
  // Reference scan independent of the tile-to-crown index and its bit masks.
  const ids=new Map(),cells=[];
  for(let k=0;k<all.length;k+=8){
    const key=Math.floor(all[k]/192)+64*Math.floor(all[k+2]/192);
    if(!ids.has(key))ids.set(key,ids.size);
    cells.push(ids.get(key));
  }
  ok(cells.length>64&&cells.length%32);
  const frustum=new Frustum(),box=new Box3();
  for(let i=0;i<24;i++){
    const cull=i%7!==0;
    camera.position.set(6*i,3,-i);
    camera.rotation.set(i%5===1?Math.PI/2:-.1,.71*i,0,'YXZ');
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const visible=[];
    for(let k=0;k<boxes.length;k+=6){
      box.min.fromArray(boxes,k);
      box.max.fromArray(boxes,k+3);
      visible.push(!cull||frustum.intersectsBox(box));
    }
    let n=0;
    for(let j=0;j<cells.length;j++)if(visible[cells[j]]){
      expected.set(all.subarray(j*8,j*8+8),n);
      n+=8;
    }
    layer.update(2,camera,cull);
    equal(geometry.instanceCount,n/8);
    deepEqual(buffer.array.subarray(0,n),expected.subarray(0,n));
    const version=buffer.version;
    layer.update(2,camera,cull);
    equal(buffer.version,version);
    if(i%3===2){
      for(const {start,count} of buffer.updateRanges)uploaded.set(buffer.array.subarray(start,start+count),start);
      deepEqual(uploaded.subarray(0,n),expected.subarray(0,n));
      buffer.onUploadCallback();
    }
  }
});

test('forest canopy lighting follows each stem through culling and the two levels of detail',t=>{
  const forest=createForest(elevation,new Vector3(.748,.36,-.567).normalize());
  t.after(()=>forest.dispose());
  const camera=new PerspectiveCamera(fov,16/9,.12,103000);
  camera.position.set(17,11,-8);
  camera.rotation.set(0,-Math.PI/2,0,'YXZ');
  const layers=forest.mesh.children.map(mesh=>mesh.geometry);
  equal(layers.length,2);
  equal(layers[0].index.count,12,'Two planes per distant crown');
  const atlas=forest.mesh.children[0].material.uniforms.atlas.value;
  ok(atlas.isDataArrayTexture && atlas.generateMipmaps);
  const {width,height,depth,data}=atlas.image;
  const profiles=new Set();
  let lowCover=0,clearStem=0;
  for(let layer=0;layer<depth;layer++) {
    // Measure coverage of the lower, central and upper thirds of
    // each projection. Some stems carry scrub and some stay clear.
    const weights=[0,0,0];
    for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
      const sample=data[(layer*height+y)*width+x];
      if(sample>64)weights[Math.floor(3*y/height)]++;
    }
    if(weights[0]>width*height*.04)lowCover++;
    if(weights[0]<width*height*.01)clearStem++;
    ok(weights[1]>0 && weights[2]>0);
    profiles.add(weights.join(','));
  }
  ok(lowCover>0 && clearStem>0);
  ok(profiles.size>=12);
  const records=g=>{
    const b=g.attributes.root.data;
    return b.array.slice(0,g.instanceCount*b.stride);
  };
  const version=g=>g.attributes.root.data.version;
  forest.update(1.7,camera);
  const first=layers.map(records),versions=layers.map(version);
  ok(first.every(a=>a.length && a.every(Number.isFinite)));
  forest.update(1.7,camera);
  deepEqual(layers.map(version),versions);
  forest.update(1.7,camera,false);
  const crowns=new Map();
  let overlap=0,understory=0;
  for(const g of layers) {
    const {root,crown}=g.attributes;
    for(let i=0;i<g.instanceCount;i++) {
      const key=root.getX(i)+','+root.getZ(i);
      const light=[crown.getX(i),crown.getY(i),crown.getZ(i)];
      ok(light.every(value=>value>=0 && value<=1));
      if(light[0]<.35 && light[2]>.75)understory++;
      if(crowns.has(key)) {
        deepEqual(light,crowns.get(key));
        overlap++;
      }
      crowns.set(key,light);
    }
  }
  equal(crowns.size,forest.obstacles.length);
  ok(overlap>0 && understory>0);
  camera.rotation.y=Math.PI;
  forest.update(1.7,camera);
  camera.rotation.y=-Math.PI/2;
  forest.update(1.7,camera);
  deepEqual(layers.map(records),first);
});

test('observer changes crown detail without moving roots or casting different shadows',t=>{
  const forest=createForest(()=>6,new Vector3(.748,.36,-.567).normalize());
  t.after(()=>forest.dispose());
  const camera=new PerspectiveCamera(fov,16/9,.12,103000);
  camera.position.set(17,7.7,-8);
  camera.rotation.set(0,-Math.PI/2,0,'YXZ');
  const [far,near]=forest.mesh.children.map(mesh=>mesh.geometry);
  const obstacles=structuredClone(forest.obstacles),shadow=forest.shadow.image.data.slice();
  const counts=[.45,1,2.4].map(scale=>{
    forest.update(1.7,camera,false,{detail:()=>scale});
    ok(near.instanceCount<=near.attributes.root.count);
    return near.instanceCount;
  });
  ok(counts[0]<counts[1] && counts[1]<counts[2]);
  const observer={detail(x,y,z,radius) {
    ok(Number.isFinite(x+y+z) && radius>0);
    return z>camera.position.z?2.4:.45;
  }};
  const opacities=g=>{
    const {root,shape}=g.attributes;
    return new Map(Array.from({length:g.instanceCount},(_,i)=>
      [root.getX(i)+','+root.getZ(i),shape.getW(i)]));
  };
  forest.update(1.7,camera,false,observer);
  const complete=[far,near].map(opacities);
  forest.update(1.7,camera,true,observer);
  ok(near.instanceCount>0);
  const version=near.attributes.root.data.version;
  for(const [i,g] of [far,near].entries())
    for(const [root,alpha] of opacities(g))equal(alpha,complete[i].get(root));
  forest.update(1.7,camera,true,observer);
  equal(near.attributes.root.data.version,version);
  deepEqual(forest.obstacles,obstacles);
  deepEqual(forest.shadow.image.data,shadow);
});
