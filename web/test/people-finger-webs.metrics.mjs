// node test/people-finger-webs.metrics.mjs /path/to/exports [steps] [--stress] > webs.csv
// Mixed faces join the hand into one surface. They cannot be treated as
// contacts between opposing regions in people-fingers.pressure.mjs.
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Matrix3,Matrix4,Vector3} from 'three';
import {fingerActors} from './people-fingers.metrics.mjs';

const v=()=>new Vector3();
const e=v(),f=v(),cross=v(),tmp=v(),normal=v();
function edges([a,b,c]){
  return cross.crossVectors(e.subVectors(b.p,a.p),f.subVectors(c.p,a.p));
}

function tracking(mesh){
  const {skeleton:{bones,boneInverses},geometry:{index,attributes:{skinIndex,skinWeight,fingerOffset}}}=mesh;
  const labels=bones.map(b=>{
    const match=/^(Left|Right)Hand(?:(Thumb|Index|Middle|Ring|Pinky)[123])?$/.exec(b.name);
    if(match)return {side:match[1],digit:match[2]??'Palm'};
  });
  const matrix=new Matrix4(),rotations=bones.map(()=>new Matrix3());
  const points=[],patches=new Map(),vertices=[];
  for(let i=0;i<skinIndex.count;i++){
    let max=-1,primary;
    const blend=[];
    for(let k=0;k<4;k++){
      const w=skinWeight.getComponent(i,k),j=skinIndex.getComponent(i,k);
      if(w>max){max=w;primary=labels[j];}
      if(w)blend.push({w,r:rotations[j]});
    }
    if(!primary)continue;
    const point={...primary,i,blend,p:mesh.getVertexPosition(i,v()),offset:0};
    vertices[i]=point;
    points.push(point);
  }
  for(let i=0;i<index.count;i+=3){
    const tri=[0,1,2].map(j=>vertices[index.getX(i+j)]);
    if(tri.some(a=>!a||a.side!==tri[0].side))continue;
    const digits=[...new Set(tri.map(a=>a.digit))].sort();
    if(digits.length===1&&digits[0]!=='Palm')continue;
    const side=tri[0].side,region=digits.join('+'),key=side+region;
    const kind=digits.length===1?'palm':digits.includes('Palm')?'root':'web';
    if(!patches.has(key))patches.set(key,{side,region,kind,faces:[]});
    const area=edges(tri).length();
    if(area<2e-11)continue;
    patches.get(key).faces.push({tri,area,n:cross.clone().normalize(),ee:e.lengthSq(),ff:f.lengthSq(),ef:e.dot(f)});
  }
  return ()=>{
    for(const [i,b] of bones.entries())
      rotations[i].setFromMatrix4(matrix.multiplyMatrices(mesh.bindMatrixInverse,b.matrixWorld)
        .multiply(boneInverses[i]).multiply(mesh.bindMatrix));
    for(const u of points){
      mesh.getVertexPosition(u.i,u.p);
      u.offset=1000*tmp.fromBufferAttribute(fingerOffset,u.i).length();
    }
    return [...patches.values()].map(({side,region,kind,faces})=>{
      let narrow=0,large=0,reversed=0,min=Infinity,max=0,signed=Infinity;
      let shortest=Infinity,longest=0,peak=0,distorted=0,offset=0;
      for(const {tri,area,n,ee,ff,ef} of faces){
        const ratio=edges(tri).length()/area;
        min=Math.min(min,ratio);max=Math.max(max,ratio);
        if(ratio<.35)narrow++;
        if(ratio>2.5)large++;
        normal.set(0,0,0);
        for(const u of tri){
          offset=Math.max(offset,u.offset);
          for(const {w,r} of u.blend)normal.addScaledVector(tmp.copy(n).applyMatrix3(r),w);
        }
        const sign=cross.dot(normal.normalize())/area;
        if(sign<0)reversed++;
        signed=Math.min(signed,sign);
        // Generalised eigenvalues of the posed and resting edge Gram
        // matrices give squared principal stretches, independent of UVs.
        // Report large directional strain separately from the area tests.
        const trace=(e.lengthSq()*ff+f.lengthSq()*ee-2*e.dot(f)*ef)/(area*area);
        const hi=Math.sqrt(.5*(trace+Math.sqrt(Math.max(0,trace*trace-4*ratio*ratio))));
        const lo=hi?ratio/hi:0;
        shortest=Math.min(shortest,lo);longest=Math.max(longest,hi);
        peak=Math.max(peak,hi+lo?(hi-lo)/(hi+lo):1);
        if(hi>2||lo<.5)distorted++;
      }
      return {side,region,kind,faces:faces.length,narrow,large,reversed,min,max,signed,shortest,longest,peak,distorted,offset};
    });
  };
}

export async function* webMeasures(dir,steps=8,stress=false){
  const actions=[
    ['squeeze',t=>({squeeze:t})],
    ['pinch',t=>({pinch:t})],
  ];
  if(stress){
    actions.push(['loaded',t=>({fingers:1,squeeze:t})]);
    for(const key of ['thumb','index','middle','ring','pinky'])
      actions.push([key,t=>({digits:{[key]:t}})]);
  }
  for await(const {file,actor,body,camera} of fingerActors(dir)){
    let tick=0;
    const pose=options=>actor.update(camera,800,tick++/30,undefined,false,options);
    pose({});
    const measure=tracking(body);
    for(const [gesture,action] of actions)for(let i=0;i<=steps;i++){
      const t=i/steps;
      pose(action(t));
      for(const row of measure())yield {file,gesture,t,...row};
    }
  }
}

if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [dir,count]=process.argv.slice(2).filter(s=>s!=='--stress'),steps=Number(count??8);
  if(!dir||!Number.isInteger(steps)||steps<1||steps>240)
    throw Error('usage: node test/people-finger-webs.metrics.mjs /path/to/exports [steps] [--stress]');
  console.log('fiche;cote;geste;phase;type;region;triangles;aire_inf_35;aire_sup_250;orientation_opposee;aire_min;aire_max;aire_signee_min;allongement_min;allongement_max;anisotropie_max;hors_demi_double;correction_mm');
  for await(const row of webMeasures(dir,steps,process.argv.includes('--stress'))){
    const {file,side,gesture,t,kind,region,faces,narrow,large,reversed,min,max,signed,shortest,longest,peak,distorted,offset}=row;
    const fixed=x=>x.toFixed(6);
    console.log([file,side,gesture,fixed(t),kind,region,faces,narrow,large,reversed,
      ...[min,max,signed,shortest,longest,peak].map(fixed),distorted,fixed(offset)].join(';'));
  }
}
