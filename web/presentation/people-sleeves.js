import {BufferAttribute,Vector3} from 'three';

// People garments and skin use the same metre-space bind pose. Follow
// both segments of each arm, measuring the length in bone units. The
// skeleton indices can differ between a garment and the body.
function sample(mesh,{arm,forearm,hand,collar},visit){
  const {skeleton,geometry:{attributes:{position:p,skinIndex,skinWeight}}}=mesh;
  if(!skinIndex||!skinWeight)return;
  const upper=skeleton.bones.indexOf(arm),lower=skeleton.bones.indexOf(forearm),root=skeleton.bones.indexOf(collar);
  if(upper<0||lower<0)return;
  const centre=i=>new Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert());
  const elbow=centre(lower),shoulder=centre(upper);
  const a=elbow.clone().sub(shoulder),b=hand.position;
  if(!b||a.lengthSq()<1e-6||b.lengthSq()<1e-6)return;
  const radial=new Vector3(),covered=mesh.material.name==='body';
  for(let i=0;i<p.count;i++){
    let weight=0,fold=0;
    for(let k=0;k<4;k++){
      const index=skinIndex.getComponent(i,k);
      if(index===root)fold+=skinWeight.getComponent(i,k);
      if(index===upper||index===lower)weight+=skinWeight.getComponent(i,k);
    }
    if(weight<.4&&(!covered||fold+weight<.025))continue;
    const distal=p.getY(i)<elbow.y,axis=distal?b:a;
    radial.fromBufferAttribute(p,i).sub(distal?elbow:shoulder);
    const t=radial.dot(axis)/axis.lengthSq();
    radial.addScaledVector(axis,-t);
    if(radial.lengthSq()>.22*axis.lengthSq())continue;
    visit(i,t+(distal?1:0),radial);
  }
}

// A long glove or a strap is not a sleeve. Require a continuous cuff
// around the shaft and material between shoulder and cuff. Keep a strip
// of skin inside the shortest side of a slanted cuff, even on a bent arm.
function sleeve(mesh,limb){
  const edge=new Float32Array(8),bands=new Uint8Array(10);
  sample(mesh,limb,(i,t,r)=>{
    if(t<0||t>2.2)return;
    const octant=Math.min(7,Math.floor((1+Math.atan2(r.z,r.x)/Math.PI)*4));
    edge[octant]=Math.max(edge[octant],t);
    const band=Math.floor(t*5);
    if(band<bands.length)bands[band]|=1<<octant;
  });
  const cuff=Math.min(2,...edge);
  if(cuff<.45)return 0;
  for(let i=1;i<Math.floor(5*cuff);i++){
    let count=0;
    for(let mask=bands[i];mask;mask&=mask-1)count++;
    if(count<4)return 0;
  }
  return cuff-.025;
}

export function sleeveFit(meshes,shoulders){
  const clothing=meshes.filter(m=>m.visible&&m.material.name!=='body'&&!m.material.transparent);
  const lengths=shoulders.map(limb=>Math.max(0,...clothing.map(m=>sleeve(m,limb))));
  // Only the private render index changes. Preserve the entire anatomical
  // surface on the original asset and all joint, skin and morph samples.
  function mask(mesh,g){
    if(mesh.material.name!=='body'||!g.index||g.groups.length||!lengths.some(Boolean))return;
    const inside=new Uint8Array(g.attributes.position.count);
    shoulders.forEach((limb,k)=>{
      if(lengths[k])sample(mesh,limb,(i,t)=>{if(t>=0&&t<lengths[k])inside[i]=1;});
    });
    const index=g.index.array;
    let end=0;
    for(let i=0;i<index.length;i+=3){
      const a=index[i],b=index[i+1],c=index[i+2];
      if(inside[a]&&inside[b]&&inside[c])continue;
      index[end++]=a;index[end++]=b;index[end++]=c;
    }
    if(end<index.length)g.setIndex(new BufferAttribute(index.slice(0,end),1));
  }
  return {mask,coverage:lengths.join(',')};
}
