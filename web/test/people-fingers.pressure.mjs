// node test/people-fingers.pressure.mjs /path/to/exports /path/to/report [steps] [--extended]
// Offline geometry checks. All distances are in the local body frame.
// The live skinning path applies the same bones and tissue offsets as WebGL.
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Box3,Matrix3,Matrix4,Quaternion,Ray,Triangle,Vector3} from 'three';
import {fingerActors} from './people-fingers.metrics.mjs';

const names=['Palm','Thumb','Index','Middle','Ring','Pinky'];
const vec=()=>new Vector3();
const rad=180/Math.PI;

// Build topology once on the rest pose. Refit bounds for each sample.
// A pair can be pruned only if its nearest possible distance exceeds the
// current minimum. All overlapping boxes survive, even after a crossing.
function tree(faces){
  const box=new Box3();
  if(faces.length<=4)return {box,faces};
  for(const f of faces)box.union(f.box);
  const u=box.getSize(vec());
  const axis=u.x>u.y&&u.x>u.z?'x':u.y>u.z?'y':'z';
  faces.sort((a,b)=>a.box.max[axis]+a.box.min[axis]-b.box.max[axis]-b.box.min[axis]);
  const m=faces.length>>1;
  return {box,left:tree(faces.slice(0,m)),right:tree(faces.slice(m))};
}
function refit(node){
  node.box.makeEmpty();
  if(node.faces)for(const f of node.faces)node.box.union(f.box);
  else node.box.union(refit(node.left)).union(refit(node.right));
  return node.box;
}
function separation(a,b){
  const x=Math.max(0,a.min.x-b.max.x,b.min.x-a.max.x);
  const y=Math.max(0,a.min.y-b.max.y,b.min.y-a.max.y);
  const z=Math.max(0,a.min.z-b.max.z,b.min.z-a.max.z);
  return x*x+y*y+z*z;
}
const sample=vec(),ray=new Ray(),ab=vec(),cd=vec(),ac=vec();
// Interior edge-edge minimum. Endpoints are covered by point-triangle
// distances. The cross test below catches an edge piercing a face.
function edgeGap(a,b,c,d){
  ab.subVectors(b,a);cd.subVectors(d,c);ac.subVectors(c,a);
  const u=ab.lengthSq(),v=cd.lengthSq(),w=ab.dot(cd),e=ac.dot(ab),f=ac.dot(cd);
  const den=u*v-w*w;
  if(den<=u*v*1e-12)return Infinity;
  const s=(e*v-w*f)/den,t=(w*e-u*f)/den;
  if(s<0||t<0||s>1||t>1)return Infinity;
  return ac.addScaledVector(ab,-s).addScaledVector(cd,t).lengthSq();
}
function pierces(a,b){
  for(let i=0;i<3;i++){
    const u=a.p[i],v=a.p[(i+1)%3];
    ray.origin.copy(u);
    ray.direction.subVectors(v,u).normalize();
    if(ray.intersectTriangle(...b.p,false,sample)&&sample.distanceToSquared(u)<u.distanceToSquared(v))return true;
  }
  return false;
}
function triangleGap(a,b,dist){
  for(let i=0;i<3;i++){
    const p=a.p[i],q=b.p[i];
    dist=Math.min(dist,p.distanceToSquared(b.tri.closestPointToPoint(p,sample)),
      q.distanceToSquared(a.tri.closestPointToPoint(q,sample)));
    for(let j=0;j<3;j++)dist=Math.min(dist,edgeGap(p,a.p[(i+1)%3],b.p[j],b.p[(j+1)%3]));
  }
  return dist;
}
function proximity(a,b){
  let best=Infinity,crossings=0;
  function visit(x,y,lower){
    if(lower>best)return;
    if(x.faces&&y.faces){
      for(const p of x.faces)for(const q of y.faces){
        const d=separation(p.box,q.box);
        if(d>best)continue;
        if(!d&&(pierces(p,q)||pierces(q,p))){crossings++;best=0;}
        else if(best>0)best=triangleGap(p,q,best);
      }
      return;
    }
    // Alternate descent so neither hierarchy reaches leaves too early.
    if(x.faces){const t=x;x=y;y=t;}
    const l=separation(x.left.box,y.box),r=separation(x.right.box,y.box);
    if(l<r){visit(y,x.left,l);visit(y,x.right,r);}
    else{visit(y,x.right,r);visit(y,x.left,l);}
  }
  visit(a,b,0);
  return {crossings,mm:1000*Math.sqrt(best)};
}
function track(mesh,side){
  const {bones,boneInverses}=mesh.skeleton;
  const {index,attributes:{skinIndex:j,skinWeight:w}}=mesh.geometry;
  const prefix=side+'Hand',map=[],points=[],groups=names.map(()=>[]),faces=[];
  const joints=[],hands=bones.map((b,i)=>{
    if(!b.name.startsWith(prefix))return;
    const finger=names.indexOf(b.name.slice(prefix.length).replace(/\d+$/,'')||'Palm');
    if(finger<0)return;
    const rot=new Matrix3();
    const part={finger,rot,b,i};
    if(finger){
      const k=+b.name.at(-1),child=k<3?b.getObjectByName(b.name.slice(0,-1)+(k+1)):undefined;
      const name=(finger===1?['CMC','MCP','IP']:['MCP','PIP','DIP'])[k-1];
      joints.push(Object.assign(part,{k,name,child,neutral:b.quaternion.clone(),patch:[]}));
    }
    return part;
  });
  const matrix=new Matrix4(),origin=vec(),end=vec(),turn=new Quaternion();
  for(let i=0;i<j.count;i++){
    let max=-1,primary;
    const weighted=[];
    for(let k=0;k<4;k++){
      const weight=w.getComponent(i,k),part=hands[j.getComponent(i,k)];
      if(weight>max){primary=part;max=weight;}
      if(weight&&part)weighted.push({weight,part});
    }
    if(!primary)continue;
    const p=mesh.getVertexPosition(i,vec());
    const point={i,p,primary,weighted};
    if(primary.k===3)(primary.pad??=[]).push(p);
    points.push(point);
    map[i]=point;
  }
  for(let i=0;i<index.count;i+=3){
    const verts=[map[index.getX(i)],map[index.getX(i+1)],map[index.getX(i+2)]];
    // Mixed digit / palm triangles are topological bridges, not pairs
    // of opposing skin patches. Exclude them from the contact count.
    if(verts.some(u=>!u||u.primary.finger!==verts[0].primary.finger))continue;
    const p=verts.map(u=>u.p),tri=new Triangle(...p),area=tri.getArea();
    if(area<1e-11)continue;
    const f={verts,p,tri,area,normal:tri.getNormal(vec()),box:new Box3().setFromPoints(p)};
    const mid=verts.map(u=>u.primary).sort((a,b)=>a.k-b.k)[1];
    mid.patch?.push(f);
    groups[mid.finger].push(f);
    faces.push(f);
  }
  const regions=groups.map(tree),pairs=[];
  for(let a=0;a<6;a++)for(let b=a+1;b<6;b++){
    const d=a===0?b:a;
    // Keep an extra test for distal pad vs palm, and thumb pad vs index.
    const tip=a===0||a===1&&b===2?tree(groups[d].filter(f=>f.verts.some(v=>v.primary.k===3))):null;
    pairs.push({a,b,tip,other:a===0?a:b});
  }
  const normal=vec(),reference=vec();
  return ()=>{
    for(const u of points)mesh.getVertexPosition(u.i,u.p);
    for(const f of faces)f.box.setFromPoints(f.p);
    for(const t of regions)refit(t);
    const contacts=pairs.map(({a,b,tip,other})=>{
      const hit=proximity(regions[a],regions[b]);
      if(tip){refit(tip);hit.tipMm=proximity(tip,regions[other]).mm;}
      return {...hit,a:names[a],b:names[b]};
    });
    for(const h of hands)if(h)h.rot.setFromMatrix4(matrix.multiplyMatrices(h.b.matrixWorld,boneInverses[h.i]));
    const regionsByBone=joints.map(h=>{
      let narrow=0,large=0,reversed=0,min=Infinity,max=0;
      for(const f of h.patch){
        const ratio=f.tri.getArea()/f.area;
        min=Math.min(min,ratio);max=Math.max(max,ratio);
        if(ratio<.35)narrow++;
        if(ratio>2.5)large++;
        reference.set(0,0,0);
        for(const v of f.verts)for(const {weight,part} of v.weighted)
          reference.addScaledVector(normal.copy(f.normal).applyMatrix3(part.rot),weight);
        if(f.tri.getNormal(normal).dot(reference)<0)reversed++;
      }
      // The GLB has no tip bone. Never report a fabricated distal length.
      const length=h.child?1000*origin.setFromMatrixPosition(h.b.matrixWorld)
        .distanceTo(end.setFromMatrixPosition(h.child.matrixWorld)):null;
      h.base??=length;
      // A distal point is a soft-tissue landmark, not a fourth rigid
      // segment. Report the skin envelope independently of bone drift.
      let reach=null;
      if(h.k===3&&h.pad){
        origin.setFromMatrixPosition(h.b.matrixWorld);
        reach=1000*Math.sqrt(h.pad.reduce((m,p)=>Math.max(m,p.distanceToSquared(origin)),0));
      }
      return {digit:names[h.finger],art:h.name,angle:turn.copy(h.b.quaternion).angleTo(h.neutral)*rad,
        length,reach,drift:length===null?null:Math.abs(length-h.base),faces:h.patch.length,narrow,large,reversed,min,max};
    });
    return {side,contacts,joints:regionsByBone};
  };
}

export async function* pressureMeasures(dir,steps=24,extended=false){
  for await(const {file,actor,body,camera} of fingerActors(dir)){
    let frame=0;
    const pose=options=>actor.update(camera,800,frame++/30,undefined,false,options);
    pose({});
    const hands=['Left','Right'].map(s=>track(body,s));
    const actions=Array.from({length:steps+1},(_,i)=>['squeeze',i/steps,{squeeze:i/steps}]);
    actions.push(['rest',0,{}],['closure',1,{fingers:1}]);
    // The thumb sweeps over the index while the thenar roll is still
    // moving. Sampling just the uniform squeeze misses this transition.
    for(const t of [.875,.89])actions.push(['curlToFist',t,{fingers:1,squeeze:t}]);
    actions.push(['pinch',1,{pinch:1}]);
    if(extended){
      const gestures=[
        ['release',u=>({squeeze:1-u})],
        ['relaxed',u=>({fingers:u})],
        ['loaded',u=>({fingers:1,squeeze:u})],
        ['opposition',u=>({fingers:1,pinch:u})],
        ['switch',u=>({pinch:1,squeeze:1-u})],
      ];
      for(const d of names.slice(1)){
        const key=d.toLowerCase();
        gestures.push([key,u=>({digits:{[key]:u}})]);
      }
      for(const [name,fn] of gestures)for(let i=0;i<=steps;i++)actions.push([name,i/steps,fn(i/steps)]);
    }
    for(const [name,t,action] of actions){
      pose(action);
      for(const h of hands)yield {file,name,t,...h()};
    }
  }
}

if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [dir,out,count]=process.argv.slice(2);
  if(!out)throw Error('usage: node test/people-fingers.pressure.mjs /path/to/exports /path/to/report [steps] [--extended]');
  const steps=Number(count??24);
  if(!Number.isInteger(steps)||steps<1||steps>240)throw Error('Expected 1–240 intervals');
  const contacts=['fiche;cote;geste;phase;region_a;region_b;intersections;ecart_mm;pulpe_mm'];
  const joints=['fiche;cote;geste;phase;doigt;articulation;rotation_deg;longueur_os_mm;derive_mm;triangles;aire_inf_35;aire_sup_250;orientation_opposee;aire_min;aire_max;portee_pulpe_mm'];
  const fixed=x=>x==null?'':x.toFixed(5);
  for await(const row of pressureMeasures(dir,steps,process.argv.includes('--extended'))){
    const info=[row.file,row.side,row.name,fixed(row.t)];
    for(const c of row.contacts)contacts.push([...info,c.a,c.b,c.crossings,fixed(c.mm),fixed(c.tipMm)].join(';'));
    for(const j of row.joints)joints.push([...info,j.digit,j.art,fixed(j.angle),fixed(j.length),j.drift,
      j.faces,j.narrow,j.large,j.reversed,fixed(j.min),fixed(j.max),fixed(j.reach)].join(';'));
  }
  mkdirSync(out,{recursive:true});
  writeFileSync(join(out,'contacts-mains.csv'),contacts.join('\n')+'\n');
  writeFileSync(join(out,'phalanges.csv'),joints.join('\n')+'\n');
}
