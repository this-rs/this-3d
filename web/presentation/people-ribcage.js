import {MathUtils} from 'three';

const {clamp,smoothstep}=MathUtils;
const axial=/^(Hips|Spine[0-3]?|LeftShoulder|RightShoulder)$/;
const count=20;

// Recover left, right, anterior and posterior extents at horizontal cuts
// of the actual skinned meshes in bind space. A dressed People export may
// omit skin beneath the clothes. Fill only missing quadrants with cloth.
function sections(mesh,hip,height,levels){
  const {geometry:{index,attributes:{position:p,skinIndex,skinWeight}},skeleton}=mesh;
  if(!p||!index||!skinIndex||!skinWeight)return;
  const trunk=skeleton.bones.map(b=>axial.test(b.name)),valid=new Uint8Array(p.count);
  for(let i=0;i<p.count;i++){
    let weight=0;
    for(let k=0;k<4;k++)if(trunk[skinIndex.getComponent(i,k)])weight+=skinWeight.getComponent(i,k);
    if(weight>=.88)valid[i]=1;
  }
  const step=height/count;
  for(let i=0;i<index.count;i+=3){
    for(let k=0;k<3;k++){
      const a=index.getX(i+k),b=index.getX(i+(k+1)%3);
      if(!valid[a]||!valid[b])continue;
      const from=(p.getY(a)-hip.y)/step,to=(p.getY(b)-hip.y)/step;
      if(from>=to)continue;
      for(let j=Math.max(0,Math.ceil(from));j<to&&j<=count;j++){
        const t=(j-from)/(to-from),ring=levels[j];
        const x=p.getX(a)*(1-t)+p.getX(b)*t-hip.x;
        const z=p.getZ(a)*(1-t)+p.getZ(b)*t-hip.z;
        if(Math.abs(x)>Math.abs(z))ring[x<0?0:1]=Math.max(ring[x<0?0:1],Math.abs(x));
        else ring[z<0?2:3]=Math.max(ring[z<0?2:3],Math.abs(z));
      }
    }
  }
}

export function ribcage(meshes,hip,spine){
  const levels=()=>Array.from({length:count+1},()=>[0,0,0,0]);
  const skin=levels(),cloth=levels();
  let height=0;
  const [base,waist,diaphragm,top]=spine.map(b=>height+=b.position.y);
  if(!(top>diaphragm&&diaphragm>waist&&waist>base))return;
  for(const mesh of meshes)sections(mesh,hip,height,mesh.material.name==='body'?skin:cloth);
  const cuts=[];
  for(let j=0;j<=count;j++){
    const [left,right,back,front]=skin[j].map((r,k)=>r||cloth[j][k]);
    if(!left||!right||!back||!front)continue;
    cuts.push({j,width:left+right,back,depth:front+back});
  }
  if(cuts.length<4)return;
  // Interpolate across small cropped areas, then smooth the support
  // functions over adjacent levels so no horizontal ridge is visible.
  const table=levels().map((_,j)=>{
    let i=0;
    while(i+2<cuts.length&&cuts[i+1].j<j)i++;
    const a=cuts[i],b=cuts[i+1],t=clamp((j-a.j)/(b.j-a.j),0,1);
    const mix=f=>a[f]+(b[f]-a[f])*t;
    return {width:mix('width'),back:mix('back'),depth:mix('depth')};
  });
  const rings=table.map((r,j)=>{
    const average=f=>((table[j-1]??r)[f]+2*r[f]+(table[j+1]??r)[f])*.25;
    const depth=average('depth');
    return {depth,back:average('back'),area:Math.PI*.25*average('width')*depth};
  });

  // Partition an estimated resting tidal volume between the lower ribs
  // and abdominal wall. Integrate changes in elliptical cross-section
  // with lateral strain 60% of the anteroposterior strain. This models
  // a surface displacement, not lung tissue or intrathoracic pressure.
  const step=height/count;
  const tidal=.00048*clamp(height/.413,.7,1.3);
  function band(centre,radius,share){
    const profile=y=>1-smoothstep(Math.abs(y-centre),0,radius);
    let linear=0,quadratic=0;
    rings.forEach(({area},j)=>{
      const w=profile(j*step),slice=area*step*(j===0||j===count?.5:1);
      linear+=1.6*w*slice;
      quadratic+=.6*w*w*slice;
    });
    const target=tidal*share;
    const strain=Math.min(.055,2*target/(linear+Math.sqrt(linear*linear+4*quadratic*target)));
    return y=>strain*profile(y);
  }
  const ribs=band((diaphragm+top)*.5,top-diaphragm,.58);
  const abdomen=band(waist,diaphragm-base,.42);
  return (out,x,y,z,thorax)=>{
    const e=(thorax?ribs:abdomen)(y);
    if(!e)return out.set(0,0,0);
    const u=clamp(y/step,0,count),i=Math.min(count-1,Math.floor(u)),t=u-i;
    const a=rings[i],b=rings[i+1],depth=a.depth*(1-t)+b.depth*t;
    const back=a.back*(1-t)+b.back*t;
    const front=clamp((z+back)/depth,0,1);
    return out.set(.6*x,(thorax?.44:-.18)*depth*front,z+back-.16*depth).multiplyScalar(e);
  };
}
