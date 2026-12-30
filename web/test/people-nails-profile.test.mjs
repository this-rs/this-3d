import {test} from 'node:test';
import {ok,equal,deepEqual,notDeepEqual} from 'node:assert/strict';
import {Bone,BufferAttribute,Group,MeshStandardMaterial,Ray,Skeleton,SkinnedMesh,SphereGeometry,Vector3} from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {createNails} from '../presentation/people-nails.js';

// A bilateral fixture exercises both the fitting and live response without
// a catalogue export. Rotate an elliptical distal pad around its long axis.
function hands(t,profile,radius=.007,angle=.18){
  const root=new Group(),bones=[new Bone()],pads=[];
  root.add(bones[0]);
  for(const [side,sign] of [['Left',1],['Right',-1]]){
    const base=new Bone(),tip=new Bone();
    base.name=side+'HandIndex2';tip.name=side+'HandIndex3';
    base.position.x=sign*.04;tip.position.y=-.018;
    bones[0].add(base);base.add(tip);bones.push(base,tip);
    const g=new SphereGeometry(1,20,20);
    g.scale(.0059,.017,radius).rotateY(sign*angle).translate(sign*.04,-.025,0);
    const n=g.attributes.position.count;
    const j=new Uint8Array(n*4),w=new Uint8Array(n*4);
    for(let i=0;i<n;i++){j[i*4]=bones.length-1;w[i*4]=255;}
    g.setAttribute('skinIndex',new BufferAttribute(j,4));
    g.setAttribute('skinWeight',new BufferAttribute(w,4,true));
    g.setAttribute('digitChart',new BufferAttribute(new Float32Array(n*3),3));
    pads.push(g);
  }
  const material=new MeshStandardMaterial({name:'body'});
  const body=new SkinnedMesh(mergeGeometries(pads),material);
  root.add(body);root.updateMatrixWorld(true);
  body.bind(new Skeleton(bones));
  const result=createNails(root,profile);
  equal(result.plates.length,2);
  // Distant actors may compile before their first close update.
  const geom=result.mesh.geometry;
  equal(geom.attributes.normal.count,geom.attributes.position.count);
  result.update(null,0);
  t.after(()=>{
    result.dispose();
    equal(body.geometry.attributes.nailSource,undefined);
    equal(body.geometry.userData.nailGuard,undefined);
    equal(body.material.userData.nailLayer,undefined);
    body.geometry.dispose();body.material.dispose();body.skeleton.dispose();
    for(const g of pads)g.dispose();
  });
  return result;
}

test('the plate follows the real dorsal section and the stable individual profile',t=>{
  const profile={age:37,seed:1702,skin:.38,fatMm:8,muscle:.92,blood:1.04};
  const a=hands(t,profile),b=hands(t,{...profile});
  const other=hands(t,{...profile,seed:8755});
  const broad=hands(t,profile,.009),rotated=hands(t,profile,.007,-.18);
  const coords=n=>n.mesh.geometry.attributes.position.array;
  deepEqual(coords(a),coords(b));
  notDeepEqual(coords(a),coords(other));
  notDeepEqual(a.plates[0].traits,a.plates[1].traits);
  for(const [i,plate] of a.plates.entries()){
    ok(broad.plates[i].widthM>plate.widthM*1.14);
    ok(rotated.plates[i].up.angleTo(plate.up)>.03);
    ok(plate.grid.every(h=>h.clearance>.000049&&h.clearance<.002));
    const {position:p}=a.mesh.geometry.attributes;
    const at=i=>new Vector3().fromBufferAttribute(p,plate.start+i);
    const normal=at(103).sub(at(91)).cross(at(188).sub(at(6))).normalize();
    for(let y=0;y<14;y++)for(let x=0;x<12;x++){
      const k=y*13+x;
      for(const [l,m,n] of [[k,k+1,k+13],[k+13,k+1,k+14]]){
        ok(at(m).sub(at(l)).cross(at(n).sub(at(l))).dot(normal)>0);
      }
    }
  }
});

test('bed colour responds only to the loaded side, holds on pause and recovers after release',t=>{
  const nails=hands(t);
  const [left,right]=nails.plates;
  const {bedResponse,position}=nails.mesh.geometry.attributes;
  const initial=position.array.slice();
  const grip=[{grip:.85},{grip:0}];
  nails.update(null,.08,grip);
  const engaged=left.pressure;
  ok(engaged>.1&&engaged<.8);
  equal(bedResponse.getX(left.start),Math.fround(engaged));
  equal(bedResponse.getX(right.start),0);
  nails.update(null,.08,grip);
  equal(left.pressure,engaged);
  nails.update(null,.16,[{grip:0},{grip:0}]);
  ok(left.pressure>0&&left.pressure<engaged);
  nails.update(null,1,undefined,{side:'right',pinch:1});
  equal(left.pressure,0);
  ok(right.pressure>.2);
  deepEqual(position.array,initial);
});

test('a local skin contact changes the vascular path under a colourless plate',t=>{
  const nails=hands(t,{seed:85,age:40});
  const {geometry,material,parent}=nails.mesh;
  equal(geometry.attributes.color,undefined);
  equal(material.vertexColors,false);
  const {tissueMm}=geometry.attributes;
  const [left,right]=nails.plates;
  const initial=tissueMm.array.slice();
  const skin=parent.geometry.attributes.position;
  // Raise one dorsal triangle upstream of the tip, leaving the bone
  // and the opposite hand stationary.
  const h=left.grid[5*13+3];
  for(const i of [h.a,h.b,h.c]){
    const p=new Vector3().fromBufferAttribute(skin,i).addScaledVector(left.up,.00013);
    skin.setXYZ(i,p.x,p.y,p.z);
  }
  nails.update(null,.07);
  const path=tissueMm.array;
  ok(path.subarray(left.start,left.fold).every(x=>x>.48&&x<2.1));
  ok(path.subarray(left.start,left.fold).some((x,i)=>initial[left.start+i]-x>.04));
  deepEqual(path.slice(right.start,right.stop),initial.slice(right.start,right.stop));
  for(const p of [left,right]){
    for(const [i,index] of p.outline.entries()){
      const wall=p.start+p.grid.length+i*p.wallCount*p.contour.length/p.outline.length;
      equal(path[wall],path[p.start+index]);
    }
  }
});

test('the distal silhouette rounds into the side walls and the folds rejoin the fingertip',t=>{
  for(const [seed,radius] of [[54,.006],[271,.009],[50171,.0076],[342075,.008]]){
    const nails=hands(t,{seed,age:66},radius);
    const {geometry:g}=nails.mesh;
    const at=i=>new Vector3().fromBufferAttribute(g.attributes.position,i);
    for(const attr of Object.values(g.attributes))equal(attr.count,g.attributes.position.count);
    for(const {grid,start,stop,outline,contour,fold,wallCount,rimCount} of nails.plates){
      equal(start+grid.length+wallCount*contour.length,fold);
      equal(stop,fold+rimCount*contour.length);
      const n=contour.length,steps=n/outline.length;
      ok(steps>=2&&Number.isInteger(steps));
      const edge=i=>contour[(i+n)%n];
      for(let i=0;i<n;i++){
        const a=edge(i-1),b=edge(i),c=edge(i+1);
        const x=b.x-a.x,y=b.y-a.y,u=c.x-b.x,v=c.y-b.y;
        const turn=Math.atan2(x*v-y*u,x*u+y*v)*180/Math.PI;
        ok(turn>0&&turn<14,'convex outline without a sharp corner');
        const wall=start+grid.length+wallCount*i;
        const p=at(wall);
        if(i%steps===0)deepEqual(p,at(start+outline[i/steps]));
        const thickness=g.attributes.plateDepth;
        equal(thickness.getX(wall),0);
        const dir=at(wall+wallCount-1).sub(p).normalize();
        for(let j=1;j<wallCount;j++){
          ok(thickness.getX(wall+j)>thickness.getX(wall+j-1));
          const depth=at(wall+j).sub(p).dot(dir);
          ok(Math.abs(depth*1000-thickness.getX(wall+j))<.0002);
        }
        const q=at(wall+1).sub(p),r=at(wall+2).sub(p),s=at(wall+wallCount-1).sub(p);
        ok(q.length()>0&&q.length()<r.length()&&r.length()<s.length());
        ok(q.angleTo(s)>r.angleTo(s),'the upper bevel turns into the side wall');
        ok(s.length()>=b.clearance+.0001,'wall continues below the skin');
        if(b.t<.75){
          const j=fold+rimCount*i;
          const ridge=at(j+5).sub(p),outer=at(j+rimCount-1).sub(p);
          ok(ridge.dot(s)<outer.dot(s),'outer fold descends to the skin');
        }
      }
    }
  }
});

test('the physical bevel varies across the free edge and stays circular beneath the folds',t=>{
  for(const [seed,radius] of [[85,.006],[271,.009]]){
    const nails=hands(t,{seed,age:66},radius);
    const {position,plateDepth}=nails.mesh.geometry.attributes;
    const at=i=>new Vector3().fromBufferAttribute(position,i);
    for(const {start,grid,wallCount,contour,traits} of nails.plates){
      const radii=[];
      for(const [i,h] of contour.entries()){
        const j=start+grid.length+i*wallCount;
        const delta=at(j+2).sub(at(j));
        const axis=at(j).sub(at(j+wallCount-1)).normalize();
        const drop=-delta.dot(axis);
        const roll=delta.addScaledVector(axis,drop).length();
        ok(Math.abs(drop*1000-plateDepth.getX(j+2))<.0002);
        if(h.t!==1){
          ok(Math.abs(roll-drop)<2e-7,'protected lateral and proximal wall');
          continue;
        }
        radii.push(roll/traits.depth);
        ok(roll>.115*traits.depth&&roll<.34*traits.depth);
        if(Math.abs(h.r)<.5)ok(drop>roll+.09*traits.depth,'distal return steepens');
      }
      ok(Math.max(...radii)-Math.min(...radii)>.006,'non-uniform wear');
      for(let i=1;i<radii.length;i++)ok(Math.abs(radii[i]-radii[i-1])<.045);
    }
  }
});

test('keratin detail stays in millimetres on each digit and covers the fold without a seam',t=>{
  const nails=hands(t,{seed:12,age:40});
  const {bedMetric,position}=nails.mesh.geometry.attributes;
  const at=i=>new Vector3().fromBufferAttribute(bedMetric,i);
  equal(position.count,bedMetric.count);
  ok(bedMetric.array.every(Number.isFinite));
  for(const plate of nails.plates){
    const {grid,start,fold,rimCount}=plate;
    for(const [i,h] of grid.entries()){
      const p=at(start+i);
      ok(Math.abs(p.x-1000*h.x)<.00001&&Math.abs(p.y-1000*h.y)<.00001);
      ok(Math.abs(p.z-1000*plate.traits.depth)<.00001);
    }
    for(let i=0;i<plate.contour.length;i++){
      const n=fold+rimCount*i;
      const span=at(n).distanceTo(at(n+rimCount-1));
      ok(span>.4&&span<2.1);
    }
  }
});

test('cuticle scales follow the curved rim in millimetres and never wrap across a drawn triangle',t=>{
  for(const [seed,radius] of [[48,.006],[71,.009]]){
    const nails=hands(t,{seed,age:52},radius);
    const {bedShape:shape,bedMetric:metric,uv}=nails.mesh.geometry.attributes;
    const before=shape.array.slice();
    for(const {start,fold,rimCount,contour,lip,traits} of nails.plates){
      equal(shape.getY(start),Math.fround(traits.moon));
      equal(shape.getZ(start),Math.fround(traits.edge));
      equal(shape.getW(start),Math.fround(traits.hue));
      let seams=0;
      for(const [i,h] of contour.entries()){
        const k=(i+1)%contour.length,next=contour[k];
        const a=fold+i*rimCount,b=fold+k*rimCount;
        const ds=shape.getZ(b)-shape.getZ(a);
        if(ds<0){
          seams++;
          ok(h.t===1&&next.t===1,'wrapping occurs in the open free edge');
        }else ok(Math.abs(ds-1000*Math.hypot(next.x-h.x,next.y-h.y))<1e-5);
        equal(shape.getY(a),-shape.getW(a));
        if(h.t<.5)equal(uv.getX(a),1);
        if(lip[i].strength<1)ok(uv.getX(a)<.05,'film ends before the lateral fold drops');
        for(let j=0;j<rimCount;j++){
          equal(uv.getX(a+j),uv.getX(a));
          const d=shape.getY(a+j);
          const fromEdge=Math.hypot(metric.getX(a+j)-h.x*1000,metric.getY(a+j)-h.y*1000);
          ok(Math.abs(Math.abs(d)-fromEdge)<1e-5);
          equal(d,Math.fround(lip[i].radii[j]*1000));
          equal(shape.getZ(a+j),shape.getZ(a));
          equal(shape.getW(a+j),shape.getW(a));
        }
      }
      equal(seams,1);
    }
    nails.update(null,.09,undefined,{squeeze:1});
    deepEqual(shape.array,before,'material coordinates stay attached under pressure');
  }
});

test('the refined top segments close the original grid and remain separate from the bevel',t=>{
  const nails=hands(t,{seed:85,age:71});
  const g=nails.mesh.geometry;
  const {position,plateDepth}=g.attributes;
  const at=i=>new Vector3().fromBufferAttribute(position,i);
  for(const {start,grid,outline,fold,stop,contour,wallCount} of nails.plates){
    const first=start+grid.length;
    equal(grid.length,195);
    equal(outline.length,52);
    for(let i=start;i<first;i++)equal(plateDepth.getX(i),0);
    for(let i=fold;i<stop;i++)equal(plateDepth.getX(i),0);
    const dorsal=at(first).sub(at(first+wallCount-1)).normalize();
    let filled=0;
    for(let i=0;i<g.index.count;i+=3){
      const ids=[0,1,2].map(j=>g.index.getX(i+j));
      if(!ids.every(j=>j>=start&&j<fold&&plateDepth.getX(j)===0))continue;
      if(!ids.some(j=>j>=first))continue;
      const [a,b,c]=ids.map(at);
      ok(b.sub(a).cross(c.sub(a)).dot(dorsal)>0,'outward winding at the bevel');
      filled++;
    }
    equal(filled,contour.length-outline.length);
  }
});

test('the refractive offsets and the highlight frame follow each measured plate',t=>{
  const nails=hands(t,{age:55,seed:137});
  const shader={uniforms:{},vertexShader:'',fragmentShader:''};
  nails.mesh.material.onBeforeCompile(shader);
  const {plateScale,growthAxes}=shader.uniforms;
  for(const [i,p] of nails.plates.entries()){
    const id=nails.mesh.geometry.attributes.plateId;
    for(let k=p.start;k<p.stop;k++)equal(id.getX(k),i);
    const y=new Vector3().fromArray(growthAxes.value,3*i);
    ok(Math.abs(y.length()-1)<1e-6);
    ok(y.dot(p.axis)>.9);
    ok(Math.abs(plateScale.value[2*i]*p.widthM-.002)<1e-8);
    ok(Math.abs(plateScale.value[2*i+1]*p.lengthM-.001)<1e-8);
  }
});

test('the cuticle hands over only its supported outer rows to the moving pad',t=>{
  const nails=hands(t,{seed:85,age:71});
  const response=nails.mesh.geometry.attributes.bedResponse;
  for(const p of nails.plates){
    let active=0;
    for(let i=p.start;i<p.stop;i++){
      const support=response.getW(i);
      ok(support>=0&&support<=1);
      if(i<p.fold||(i-p.fold)%p.rimCount<5)equal(support,0);
      else if(support>.5)active++;
    }
    ok(active>p.contour.length);
  }
});

test('matrix parameters are stable across reloads and vary with the phalanx',t=>{
  for(const seed of [0,31,43,751]){
    const a=hands(t,{seed,age:26}),b=hands(t,{seed,age:26}),old=hands(t,{seed,age:78});
    const optical=actor=>{
      const shader={uniforms:{},vertexShader:'',fragmentShader:''};
      actor.mesh.material.onBeforeCompile(shader);
      return shader.uniforms.matrixTraits.value;
    };
    const young=optical(a),mature=optical(old);
    deepEqual(young,optical(b));
    notDeepEqual(young.slice(0,4),young.slice(4,8));
    for(const [i,p] of a.plates.entries()){
      const {hydration,perfused,fluting,fan}=p.traits;
      deepEqual(young.slice(4*i,4*i+4),Float32Array.of(hydration,perfused,fluting,fan));
      ok(hydration>0&&hydration<1&&perfused>0&&fluting>0);
      ok(mature[4*i]<=young[4*i]&&mature[4*i+2]>=young[4*i+2]);
      for(const h of p.grid)ok(1+fan*h.y/p.lengthM>.75);
      for(const {radii} of p.lip)
        ok(radii.every((r,i)=>i===0||r>radii[i-1]));
    }
  }
});

test('the proximal arch, lateral walls and distal cut are fitted independently',t=>{
  const arches=new Set(),tips=new Set();
  for(const seed of [8,47,51,108,611,922]){
    const nails=hands(t,{seed,age:40});
    for(const {grid,lengthM,widthM,contour} of nails.plates){
      const at=(row,col)=>grid[row*13+col];
      const width=row=>at(row,12).x-at(row,0).x;
      // An ellipse with these axes loses 13.4% of its width at
      // quarter length. The lateral folds track a straighter plate.
      for(const row of [4,10])ok(width(row)>.91*widthM);
      const sag=row=>Math.abs(.5*(at(row,0).y+at(row,12).y)-at(row,6).y)/lengthM;
      const base=sag(0),tip=sag(14);
      ok(base>.086&&base<.25&&tip>.042&&tip<.21);
      arches.add(Math.round(base*1000));
      tips.add(Math.round(tip*1000));
      // Skin is sampled in projection. Neither a folded cell nor a
      // re-entrant corner is admissible, even on a tilted distal cut.
      const turn=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
      for(let y=0;y<14;y++)for(let x=0;x<12;x++){
        const a=at(y,x),b=at(y,x+1),c=at(y+1,x),d=at(y+1,x+1);
        ok(turn(a,b,c)>0&&turn(c,b,d)>0);
      }
      contour.forEach((v,i)=>ok(turn(contour.at(i-1),v,contour[(i+1)%contour.length])>0));
    }
  }
  ok(arches.size>=5&&tips.size>=5);
});

test('a rounded corner beyond the pad keeps a finite wall at both ends of a chord',t=>{
  for(const i of [29,91]){
    const nails=hands(t,{age:20+i%62,seed:4561*i,skin:.15+i%7*.1,fatMm:4+i%28},
      .006+(i%7)*.0004,.022*(i%19-9));
    const g=nails.mesh.geometry;
    for(const time of [0,.02]){
      nails.update(null,time);
      for(const attr of ['position','normal','plateDepth'])ok(g.attributes[attr].array.every(Number.isFinite),attr);
      ok(Number.isFinite(g.boundingSphere.radius));
      for(const {contour} of nails.plates)ok(contour.every(h=>h.clearance>0&&h.clearance<.002));
    }
  }
});

test('the proximal film follows the fitted surface beneath a distinct living roll',t=>{
  for(const [seed,radius,angle] of [[85,.006,-.13],[271,.009,.21]]){
    const nails=hands(t,{seed,age:56},radius,angle);
    const {position,bedResponse}=nails.mesh.geometry.attributes;
    const at=i=>new Vector3().fromBufferAttribute(position,i);
    const ray=new Ray(),hit=new Vector3();
    for(const {start,grid,contour,wallCount,fold,rimCount} of nails.plates){
      const triangles=[];
      for(let j=0;j<14;j++)for(let k=0;k<12;k++){
        const a=start+13*j+k,b=a+13;
        triangles.push([at(a),at(a+1),at(b)],[at(b),at(a+1),at(b+1)]);
      }
      let roots=0;
      for(const [i,p] of contour.entries()){
        if(p.t!==0||Math.abs(p.r)>.5)continue;
        roots++;
        const j=start+grid.length+i*wallCount,k=fold+i*rimCount;
        const wall=at(j),down=at(j+wallCount-1).sub(wall).normalize();
        // Intersect the actual draw triangles, independently of the
        // fit's cached support samples. The film thins towards its tip.
        const layer=row=>{
          const top=at(k+row);
          ray.set(top,down);
          ok(triangles.some(([a,b,c])=>ray.intersectTriangle(a,b,c,false,hit)));
          return 1000*top.distanceTo(hit);
        };
        const tip=layer(0),adhered=layer(3);
        ok(tip>.003&&tip<.015&&adhered>tip*2&&adhered<.07);
        const rise=row=>-1000*at(k+row).sub(wall).dot(down);
        const crown=Math.max(...Array.from({length:rimCount-5},(_,r)=>rise(5+r)));
        ok(crown>.12&&crown<.5,'proximal roll relative to the nail surface');
        ok(crown-rise(4)>.08&&crown-rise(rimCount-1)>.08,'roll has two slopes');
        equal(bedResponse.getW(k+rimCount-1),1,'outer lip rejoins supported skin');
      }
      ok(roots>8);
    }
  }
});

test('the dorsal support and both rolled flanks stay covered independently of the pulp',t=>{
  const nails=hands(t,{seed:517,age:40,skin:.82});
  const body=nails.mesh.parent,g=body.geometry;
  const {nailSource,skinIndex,position}=g.attributes;
  const guard=g.userData.nailGuard;
  equal(guard.length,position.count);
  for(const plate of nails.plates){
    const base=new Vector3().setFromMatrixPosition(body.skeleton.boneInverses[plate.id].clone().invert());
    let sides=0,pulp=0;
    for(let i=0;i<position.count;i++){
      if(skinIndex.getX(i)!==plate.id)continue;
      const p=new Vector3().fromBufferAttribute(position,i).sub(base);
      const t=p.dot(plate.axis)/plate.tipM;
      if(t<.36||t>.66)continue;
      const x=Math.abs(p.dot(plate.lateral)),z=p.dot(plate.up);
      if(z<-.001&&x>.61*plate.widthM){
        ok(nailSource.getZ(i)>.77,'retire the painted side of the plate');
        sides++;
      }
      if(z<-.004&&x<.14*plate.widthM){
        equal(guard[i],0);
        ok(nailSource.getZ(i)<.1,'keep the pad pigment');
        pulp++;
      }
    }
    for(const {a,b,c,u,w} of plate.grid){
      const coverage=guard[a]*(1-u-w)+guard[b]*u+guard[c]*w;
      ok(coverage>=.86-1e-6,'protect the nail bed including the corners of the free edge');
    }
    ok(sides>1&&pulp>1,'sample the side and central pad');
  }
});

test('a tilting pad turns the rigid plate without a discontinuity at engagement',t=>{
  const nails=hands(t,{seed:684,age:27});
  const {geometry,parent}=nails.mesh;
  const p=parent.geometry.attributes.position,rest=p.clone();
  const plate=nails.plates[0],edge=plate.start+plate.grid.length;
  const vertex=i=>new Vector3().fromBufferAttribute(geometry.attributes.position,i);
  const tilt=()=>vertex(edge).sub(vertex(edge+plate.wallCount-1)).normalize();
  let prev=tilt(),initial=prev;
  for(let i=1;i<=24;i++){
    for(let j=0;j<p.count;j++){
      const q=new Vector3().fromBufferAttribute(rest,j);
      q.addScaledVector(plate.up,i*.0005*q.dot(plate.axis));
      p.setXYZ(j,q.x,q.y,q.z);
    }
    nails.update(null,i/120);
    const now=tilt();
    ok(prev.angleTo(now)<.002,'no rigid tilt pop');
    prev=now;
  }
  ok(initial.angleTo(prev)>.007,'the plate follows the bed');
});

test('rim elevation eases between cage slopes without overshooting a support',t=>{
  const nails=hands(t,{seed:124,age:39});
  for(const {grid,contour,outline} of nails.plates){
    const cage=outline.map(i=>grid[i]);
    const height=h=>h.base+h.height;
    const steps=contour.length/cage.length;
    for(const [i,h] of contour.entries()){
      const j=Math.floor(i/steps),a=height(cage[j]),b=height(cage[(j+1)%cage.length]);
      ok(height(h)>=Math.min(a,b)-1e-8&&height(h)<=Math.max(a,b)+1e-8);
    }
    function rms(points){
      const theta=points.map((a,i)=>{
        const b=points[(i+1)%points.length];
        return Math.atan2(height(b)-height(a),Math.hypot(b.x-a.x,b.y-a.y));
      });
      return Math.sqrt(theta.reduce((sum,t,i)=>sum+(t-theta.at(i-1))**2,0)/theta.length);
    }
    ok(rms(contour)<.55*rms(cage),'reduce abrupt changes in edge slope');
  }
});
