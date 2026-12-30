// node test/people-nails.metrics.mjs /path/to/exports > folds.csv
// Check the returned wall and skin folds separately from the top grid.
// Their reference normals are the local outward direction and the rigid
// dorsal axis respectively, even when the digit curls towards the palm.
import {Vector3} from 'three';
import {fingerActors} from './people-fingers.metrics.mjs';

const poses=[['rest',{}],['half',{squeeze:.5}],['closed',{squeeze:1}],
  ['curl',{fingers:1}],['pinch',{pinch:1}],['load',{tool:'weight',massKg:8,lift:1}]];

function measure(plate,mesh){
  const {start,grid,outline,fold,rimCount,wallCount}=plate,contour=plate.contour??outline.map(i=>grid[i]),n=contour.length;
  const edge=i=>contour[(i+n)%n];
  const wall=i=>start+grid.length+i*wallCount;
  const point=i=>new Vector3().fromBufferAttribute(mesh.geometry.attributes.position,i);
  function inverted(j,l,num,dir){
    let bad=0;
    for(let q=0;q<num-1;q++)for(const [a,b,c] of [[j+q,j+q+1,l+q],[l+q,j+q+1,l+q+1]]){
      const cross=point(b).sub(point(a)).cross(point(c).sub(point(a)));
      if(!(cross.dot(dir)>0))bad++;
    }
    return bad;
  }
  let min=Infinity,back=0,front=0,lap=Infinity,foldNeg=0,wallNeg=0;
  const clearance=grid.concat(contour).map(h=>h.clearance*1000);
  for(let i=0;i<n;i++){
    const a=edge(i-1),b=edge(i),c=edge(i+1);
    const x=b.x-a.x,y=b.y-a.y,u=c.x-b.x,v=c.y-b.y;
    const turn=Math.atan2(x*v-y*u,x*u+y*v)*180/Math.PI;
    if(b.t<.5)back=Math.max(back,turn);
    else front=Math.max(front,turn);
    min=Math.min(min,turn);
    const k=(i+1)%n;
    const normal=point(wall(i)).sub(point(wall(i)+wallCount-1));
    lap=Math.min(lap,(normal.length()-b.clearance)*1000);
    normal.normalize();
    const outward=point(wall(k)).sub(point(wall(i))).cross(normal).normalize();
    if(b.t!==1||c.t!==1)foldNeg+=inverted(fold+rimCount*i,fold+rimCount*k,rimCount,normal);
    wallNeg+=inverted(wall(i),wall(k),wallCount,outward);
  }
  return [back,front,min,Math.min(...clearance),Math.max(...clearance),lap,foldNeg,wallNeg];
}

console.log('actor;digit;pose;proximal_max_deg;distal_max_deg;min_deg;gap_min_mm;gap_max_mm;overlap_min_mm;fold_flips;wall_flips');
for await(const {file,actor,camera} of fingerActors(process.argv[2])){
  const {nails}=actor;
  if(nails?.plates.length!==10)throw Error('Missing nail grid in '+file);
  for(const [pose,action] of poses){
    actor.update(camera,800,0,undefined,false,action);
    for(const plate of nails.plates){
      const values=measure(plate,nails.mesh);
      console.log([file,plate.name,pose,...values.map(x=>+x.toFixed(5))].join(';'));
    }
  }
}
