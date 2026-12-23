import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {MeshBasicMaterial,Scene} from 'three';
import {validateSceneV2} from '@this-rs/3d/scene-schema';
import {createWorld} from '@this-rs/3d/world';
import {createLatticeWorld,rigidPiece} from '@this-rs/3d/lattice-world';
import {createLatticeSkin,latticeNode} from '@this-rs/3d/lattice-skin';
import {createLatticeView} from '@this-rs/3d/lattice-three';
import {createSpringLattice,ropeLattice,sheetFaces,sheetLattice} from '@this-rs/3d/spring-lattice';

const near=(value,wanted,by,what='')=>ok(Math.abs(value-wanted)<=by,what+' '+value+' is not within '+by+' of '+wanted);
const minus=(a,b)=>a.map((v,k)=>v-b[k]), dot=(a,b)=>a.reduce((sum,v,k)=>sum+v*b[k],0), cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const point=(list,i)=>[list[3*i],list[3*i+1],list[3*i+2]], places=spec=>spec.nodes.flatMap(({position})=>position);
const triangles=({positions,indices})=>Array.from({length:indices.length/3},(_,t)=>[0,1,2].map(k=>point(positions,indices[3*t+k])));
const random=seed=>()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};

// Nothing below knows how a skin is made. A surface is closed when each side of a triangle is that of another, taken the
// other way; and how many times it goes round a point is told by the solid angle it fills from there.
function openSides(surface){
  const seen=new Map();
  for(const corners of triangles(surface)){const names=corners.map(String);for(let k=0;k<3;k++)if(names[k]!==names[(k+1)%3]){const side=names[k]+'|'+names[(k+1)%3];seen.set(side,(seen.get(side)??0)+1);}}
  return [...seen].filter(([side,times])=>seen.get(side.split('|').reverse().join('|'))!==times).length;
}
const around=(surface,at)=>triangles(surface).reduce((sum,corners)=>{
  const [a,b,c]=corners.map(corner=>minus(corner,at)), [la,lb,lc]=[a,b,c].map(v=>Math.hypot(...v));
  return sum+2*Math.atan2(dot(a,cross(b,c)),la*lb*lc+dot(a,b)*lc+dot(b,c)*la+dot(a,c)*lb);
},0)/(4*Math.PI);
const volumeOf=surface=>triangles(surface).reduce((sum,[a,b,c])=>sum+dot(a,cross(b,c))/6,0);
const sheet=(more={})=>sheetLattice({dt:1/480,columns:9,rows:7,origin:[0,2,0],along:[0,-1,0],spacing:.1,mass:.01,stiffness:40,...more});

test('a sheet is as thick as it is said, closed all round, and a picture is laid over it once',()=>{
  const spec=sheet({air:{density:1.2}}), skin=createLatticeSkin(spec,{thickness:.02});
  equal(skin.vertices,0);equal(skin.update(places(spec)),true);equal(skin.update(places(spec)),false,'the triangles are the same');
  equal(openSides(skin),0);
  near(volumeOf(skin),.8*.6*.02,1e-9,'what it holds: out is out');
  // One side looks to where its faces do, the other away, the rim across.
  for(let v=0;v<skin.vertices;v++)near(Math.hypot(...point(skin.normals,v)),1,1e-6);
  const facing=new Set(triangles(skin).flatMap((corners,t)=>[0,1,2].map(k=>{const n=cross(minus(corners[1],corners[0]),minus(corners[2],corners[0]));return dot(n,point(skin.normals,skin.indices[3*t+k]))/Math.hypot(...n);})).map(value=>value.toFixed(3)));
  deepEqual([...facing].sort(),['0.707','1.000'],'each is turned as its triangle is, but for the four corners, half way between two sides of the rim');
  // Three nodes of the sheet, by their place on the picture and in space.
  for(const [node,u,v] of [[0,0,1],[8,1,1],[62,1,0],[31,.5,.5]]){
    const at=Array.from({length:skin.vertices},(_,i)=>i).filter(i=>Math.hypot(...minus(point(skin.positions,i),spec.nodes[node].position))<.0101);
    equal(at.length,4);for(const i of at){near(skin.uvs[2*i],u,1e-6);near(skin.uvs[2*i+1],v,1e-6);}
  }
  for(const [k,low,high] of [[0,0,.8],[1,1.4,2],[2,-.01,.01]]){near(skin.low[k],low,1e-6);near(skin.high[k],high,1e-6);}
  // What goes under its faces from corner to corner is in it, and is not drawn over it.
  const skew=sheet({air:{density:1.2},shear:20}), crossed=createLatticeSkin(skew,{thickness:.02});crossed.update(places(skew));
  deepEqual([crossed.positions,crossed.indices],[skin.positions,skin.indices]);
  // A sheet that feels no air has no faces of its own, and is drawn with those one gives.
  const still=sheet(), drawn=createLatticeSkin(still,{thickness:.02,faces:sheetFaces(9,7)});drawn.update(places(still));
  deepEqual([drawn.positions,drawn.indices],[skin.positions,skin.indices]);
});

test('a cord is round along every link, however it turns, and rounded at its ends',()=>{
  const draw=random(7);
  for(const sides of [4,8,16,32])for(let turn=0;turn<12;turn++){
    // A line that wanders: from one link to the next it turns by a sixth of a turn at most.
    const segments=9, radius=.02, spec=ropeLattice({dt:1/480,segments,spacing:.2,mass:.01,stiffness:40}), at=[[0,0,0]];
    for(let way=[0,1,0],i=0;i<segments;i++){
      const side=cross(way,[draw()-.5,draw()-.5,draw()-.5]), long=Math.hypot(...side), angle=draw()*Math.PI/3;
      if(turn)way=way.map((v,k)=>v*Math.cos(angle)+side[k]/long*Math.sin(angle));
      at.push(at[i].map((v,k)=>v+.2*way[k]));
    }
    const skin=createLatticeSkin(spec,{radius,sides});skin.update(at.flat());
    equal(openSides(skin),0);equal(skin.indices.length/3,sides*(2*(segments+2)+2));
    // Every vertex but those of the two ends is a radius away from the lines of the links that it is between.
    const away=(p,j)=>{const d=minus(at[j+1],at[j]), u=d.map(v=>v/Math.hypot(...d));return Math.hypot(...cross(minus(p,at[j]),u));};
    for(let j=0;j<=segments;j++)for(let s=0;s<=sides;s++){
      const p=point(skin.positions,(j+1)*(sides+1)+s);
      for(const link of [j-1,j])if(link>=0&&link<segments)near(away(p,link),radius,3e-7,'link '+link+' at node '+j);
    }
    // And those of the ends, from the node there.
    for(const [node,rows] of [[0,[0]],[segments,[segments+2]]])for(const row of rows)for(let s=0;s<=sides;s++)near(Math.hypot(...minus(point(skin.positions,row*(sides+1)+s),at[node])),radius,3e-7);
    for(const [node,v] of [[0,skin.vertices-2],[segments,skin.vertices-1]])near(Math.hypot(...minus(point(skin.positions,v),at[node])),radius,3e-7);
    // As long as the rope, a prism of so many sides fills less than the cylinder, and its ends less than a ball.
    const prism=sides/2*Math.sin(2*Math.PI/sides)*radius**2*.2*segments, ball=4/3*Math.PI*radius**3;
    ok(volumeOf(skin)>prism&&volumeOf(skin)<prism+ball,'it holds '+volumeOf(skin));
    // A square of picture is square on it: once round is once along.
    if(!turn)near(skin.uvs[2*(2*(sides+1))+1]-skin.uvs[2*(sides+1)+1],.2/(2*Math.PI*radius),1e-6);
  }
  // Folded flat on itself, as long as nothing or along the axis it starts from, it is still made of numbers.
  for(const at of [[0,0,0,0,1,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,1,0,0,2,0,0],[0,0,0,0,0,1,0,1,1]]){
    const spec=ropeLattice({dt:1/480,segments:2,spacing:1,mass:.01,stiffness:40}), skin=createLatticeSkin(spec,{radius:.1});
    skin.update(at);ok([...skin.positions,...skin.normals].every(Number.isFinite));ok(skin.positions.every(v=>Math.abs(v)<2.2));
  }
});

test('all that holds is drawn, as cloth or as thread, and nothing that is broken',()=>{
  const draw=random(3);let threads=0, torn=0;
  for(let round=0;round<20;round++){
    const spec=sheet({...(round%2?{shear:20}:{})}), columns=9, share=round%3===0?.03:draw();
    // Any links broken, and the sheet bent into a wave: what is drawn must follow from that alone.
    const intact=spec.links.map(()=>draw()>share), wave=draw()*.15, at=spec.nodes.flatMap(({position:[x,y,z]})=>[x+.02*Math.sin(7*y),y,z+wave*Math.sin(5*x+2*y)]);
    const faces=sheetFaces(9,7), skin=createLatticeSkin(spec,{thickness:.012,radius:.004,faces});
    skin.update(at,{intact});
    equal(openSides(skin),0);
    const linkOf=new Map(spec.links.map(({a,b},l)=>[a<b?a+':'+b:b+':'+a,l])), whole=(a,b)=>intact[linkOf.get(a<b?a+':'+b:b+':'+a)]??true;
    const standing=faces.filter(([a,b,c])=>whole(a,b)&&whole(b,c)&&whole(a,c)), sides=new Map(standing.flatMap(([a,b,c])=>[[a,b,c],[b,c,a],[c,a,b]].map(([p,q,r])=>[p<q?p+':'+q:q+':'+p,r])));
    spec.links.forEach(({a,b},l)=>{
      // A third of the way along, where the two diagonals of a square do not cross, and a little within the face, if any.
      const inside=sides.has(a<b?a+':'+b:b+':'+a), c=sides.get(a<b?a+':'+b:b+':'+a)??a, p=[0,1,2].map(k=>.69*at[3*a+k]+.29*at[3*b+k]+.02*at[3*c+k]), times=Math.abs(Math.round(around(skin,p)));
      // The other diagonal of a square goes under the face at this end of it, if that one stands.
      const square=Math.abs(b-a)===columns+1||Math.abs(b-a)===columns-1, low=Math.min(a,b)-(Math.abs(b-a)===columns-1?1:0), under=square&&standing.some(face=>face.includes(a)&&face.every(i=>[low,low+1,low+columns,low+columns+1].includes(i)));
      if(intact[l]||under)ok(times>=1,'link '+l+' holds and is not drawn');else{equal(times,0,'link '+l+' is broken and is drawn');torn++;}
      if(intact[l]&&!inside&&!under)threads++;
    });
  }
  ok(threads>100&&torn>400,'both were seen: '+threads+' threads, '+torn+' broken links');
});

test('what is drawn depends on how the lattice stands, not on how it came there',()=>{
  const spec=sheet({gravity:[0,-9.81,0],shear:20,damping:.02,breakStrain:.12,pinned:[0,3,8],air:{density:1.2},contact:{radius:.02}}), lattice=createSpringLattice(spec), followed=createLatticeSkin(spec,{thickness:.01});
  let changes=0, last=0;
  for(let tick=0;tick<700;tick++){
    const {broken}=lattice.step({wind:[0,0,9+7*Math.sin(tick/50)]});
    if(tick===400)lattice.step({retire:lattice.components().flatMap((piece,i,all)=>piece===Math.max(...all)?[i]:[])});
    last+=broken.length;
    if(tick%7===0){const saved=lattice.checkpoint(), other=followed.update(saved.positions,saved);if(other)changes++;else equal(last,0,'nothing broke');last=0;}
  }
  const saved=lattice.checkpoint(), fresh=createLatticeSkin(spec,{thickness:.01});
  followed.update(saved.positions,saved);fresh.update(saved.positions,saved);
  ok(changes>20&&saved.gone.length>0);
  for(const name of ['positions','normals'])deepEqual(followed[name].subarray(0,3*followed.vertices),fresh[name].subarray(0,3*fresh.vertices),name);
  deepEqual([followed.indices,followed.uvs,followed.low,followed.high],[fresh.indices,fresh.uvs,fresh.low,fresh.high]);
  // Who has left is drawn by whoever took it.
  for(const i of saved.gone)ok(!Array.from({length:fresh.vertices},(_,v)=>point(fresh.positions,v)).some(p=>Math.hypot(...minus(p,point(saved.positions,i)))<.006));
});

test('a piece is drawn where it was when the World takes it over, and goes where its body goes',async()=>{
  const turned=([x,y,z,w],[a,b,c])=>{const p=2*(y*c-z*b), q=2*(z*a-x*c), r=2*(x*b-y*a);return [a+w*p+y*r-z*q,b+w*q+z*p-x*r,c+w*r+x*q-y*p];};
  const world=await createWorld({format:'this.world/1',scene:{version:'2',nodes:[{id:'chip',position:[30,1,0],primitive:{kind:'box',width:.1,height:.1,depth:.1}}]},simulation:{bodies:[{id:'chip',mode:'dynamic',activation:'host',shape:{kind:'box',halfExtents:[.05,.05,.05]}}]}});
  // A sheet that hangs askew from two corners, its last two rows held by links that give at once.
  const spec=sheetLattice({dt:1/480,gravity:[0,-9.81,0],columns:7,rows:8,origin:[0,3,0],across:[.96,0,.28],along:[.28,-.96*.8,-.96*.6].map(v=>v/Math.hypot(.28,.96)),spacing:.1,mass:.004,stiffness:60,shear:30,damping:.03,pinned:[0,6],air:{density:1.2}});
  for(const link of spec.links)if(Math.floor(link.a/7)===5&&Math.floor(link.b/7)===6)link.breakStrain=1e-5;
  const host=createLatticeWorld(world,{steps:8,lattices:[{id:'sheet',spec,radius:.02}]}), view=createLatticeView(spec,{material:new MeshBasicMaterial(),thickness:.01});
  let broken=0;for(let t=0;t<25;t++)broken+=host.step([],{},{sheet:{wind:[0,0,2]}}).lattices.sheet.broken.length;
  equal(broken,19);
  view.tell(host.peek('sheet'));view.show();
  const piece=JSON.parse(JSON.stringify(host.piece('sheet',1))), {nodes,links,places:held,spawn}=piece, whole=view.skin, {object}=view.part(piece);
  equal(nodes.length,14);ok(links.length>20);
  // Where the body would be had it not moved for a step: every vertex of the part is one of those that were drawn.
  const beads=nodes.map(i=>({mass:spec.nodes[i].mass,position:Array.from(host.peek('sheet').positions.slice(3*i,3*i+3)),velocity:Array.from(host.peek('sheet').velocities.slice(3*i,3*i+3))})), {position,rotation,places:again}=rigidPiece(beads,{radius:.02});
  deepEqual(held,again,'it is told again by who knows the beads');
  const had=Array.from({length:whole.vertices},(_,v)=>[...point(whole.positions,v),...point(whole.normals,v)]), geometry=object.geometry, count=geometry.getAttribute('position').count;
  for(let v=0;v<count;v++){
    const p=turned(rotation,point(geometry.getAttribute('position').array,v)).map((x,k)=>x+position[k]), n=turned(rotation,point(geometry.getAttribute('normal').array,v));
    ok(had.some(row=>Math.hypot(...minus(row.slice(0,3),p))<1e-6&&dot(row.slice(3),n)>1-1e-6),'vertex '+v+' was there');
  }
  equal(openSides({positions:geometry.getAttribute('position').array,indices:geometry.index.array}),0);
  // One step later the sheet no longer has it, and the body carries it where its beads were going.
  host.step([],{spawns:[{body:'strip',like:'chip',...spawn}]},{sheet:{retire:nodes}});
  view.tell(host.peek('sheet'));view.show();
  ok(whole.vertices<had.length);equal(whole.vertices,4*42);
  const pose=world.pose('strip');
  nodes.forEach((i,at)=>{
    const p=turned(pose.rotation,held[at]).map((x,k)=>x+pose.position[k]), gone=beads[at].position.map((x,k)=>x+beads[at].velocity[k]/60);
    ok(Math.hypot(...minus(p,gone))<6e-3,'bead '+i+' is '+Math.hypot(...minus(p,gone))+' m from where it was going');
  });
  world.dispose();
});

test('in a scene one mesh follows the lattice, between two ticks too, and gives back what it held',()=>{
  const spec=sheet({gravity:[0,-9.81,0],pinned:[0,8],air:{density:1.2}}), lattice=createSpringLattice(spec), scene=new Scene(), material=new MeshBasicMaterial(), view=createLatticeView(spec,{material,thickness:.01,castShadow:true});
  scene.add(view.object);
  throws(()=>view.show(),/nothing was told/);
  const {geometry}=view.object, freed=[];geometry.addEventListener('dispose',()=>freed.push('sheet'));
  const drawn=()=>Array.from(geometry.getAttribute('position').array.subarray(0,3*view.skin.vertices)), only=saved=>{const skin=createLatticeSkin(spec,{thickness:.01});skin.update(saved.positions,saved);return Array.from(skin.positions);};
  const first=lattice.checkpoint();view.tell(first);view.show(.3);deepEqual(drawn(),only(first),'with one tick told there is nothing between');
  for(let t=0;t<30;t++)lattice.step();
  const second=lattice.checkpoint();view.tell(second);
  const version=geometry.getAttribute('position').version;
  for(const alpha of [0,.25,1]){view.show(alpha);deepEqual(drawn(),only({...second,positions:first.positions.map((v,k)=>v+(second.positions[k]-v)*alpha)}));}
  equal(geometry.getAttribute('position').version,version+3,'sent again each time');equal(freed.length,1,'and nothing else than numbers');
  // The box is where the sheet is: it is culled and picked by what it holds.
  const {boundingBox:box,boundingSphere:ball}=geometry;
  for(let v=0;v<view.skin.vertices;v++){const p=point(view.skin.positions,v);ok(p.every((x,k)=>x>=box.min.toArray()[k]-1e-6&&x<=box.max.toArray()[k]+1e-6));ok(Math.hypot(...minus(p,ball.center.toArray()))<=ball.radius+1e-6);}
  // The zero of the World moves: what is between two ticks is told from the new one.
  const by=[100,-3,7];
  view.tell({...second,positions:second.positions.map((v,k)=>v-by[k%3])},{by});view.show(.5);
  drawn().forEach((v,k)=>near(v,only(second)[k]-by[k%3],2e-5));
  // Something breaks: other triangles, and what the former took is given back.
  const count=geometry.index.count;
  view.tell({...second,intact:second.intact.map((_,l)=>l!==20)});view.show();
  ok(geometry.index.count!==count);equal(freed.length,2);
  const part=view.part({nodes:[0,1,9],links:[0,1],places:[[0,0,0],[.1,0,0],[0,-.1,0]]}), other=view.part({nodes:[0,1],links:[0],places:[[0,0,0],[.1,0,0]]});
  for(const [i,{object}] of [part,other].entries()){scene.add(object);object.geometry.addEventListener('dispose',()=>freed.push(i));ok(object.castShadow&&object.material===material);}
  part.dispose();part.dispose();equal(scene.children.length,2);view.dispose();
  equal(scene.children.length,0);deepEqual(freed.slice(2),[0,0,1,'sheet'].slice(-3));
});

test('a skin is a node of a scene that Rust and Three both read, and refuses what it cannot draw',()=>{
  const spec=sheet({air:{density:1.2}}), skin=createLatticeSkin(spec,{thickness:.01});skin.update(places(spec),{intact:spec.links.map((_,l)=>l%11>0)});
  const document={version:'2',materials:[{id:'cloth',baseColor:'#d8412f'}],nodes:[latticeNode('flag',skin,{material:'cloth',castsShadow:true}),latticeNode('shred',skin.part({nodes:[0,1,9],links:[0,1],places:[[0,0,0],[.1,0,0],[0,-.1,0]]}),{position:[1,2,3],uv:true})]};
  validateSceneV2(document);
  equal(document.nodes[0].mesh.positions.length,3*skin.vertices);equal(document.nodes[1].mesh.uvs.length/2,document.nodes[1].mesh.positions.length/3);
  deepEqual(JSON.parse(JSON.stringify(document)).nodes[0].mesh.positions.map(Math.fround),Array.from(skin.positions.subarray(0,3*skin.vertices)));
  const rope=ropeLattice({dt:1/480,segments:3,spacing:.1,mass:.01,stiffness:40});
  for(const [bad,why] of [
    [()=>createLatticeSkin(spec),/thickness/],[()=>createLatticeSkin(rope),/radius/],[()=>createLatticeSkin(rope,{radius:.01,sides:6}),/sides/],[()=>createLatticeSkin(rope,{radius:.01,colour:1}),/unknown option colour/],
    [()=>createLatticeSkin(spec,{thickness:.01,faces:[[0,1,10],[0,1,11]]}),/faces\[1\] is turned another way than faces\[0\]/],[()=>createLatticeSkin(spec,{thickness:.01,faces:[[0,1,99]]}),/three distinct nodes/],
    [()=>createLatticeSkin(spec,{thickness:.01,uvs:[0,1]}),/uvs/],[()=>createLatticeSkin(null),/what a lattice is made from/],[()=>skin.update([0,0,0]),/three numbers/],[()=>skin.update(places(spec),{intact:[true]}),/whole/],
    [()=>skin.part({nodes:[0],links:[],places:[]}),/as many places/],[()=>skin.part({nodes:[99],links:[],places:[[0,0,0]]}),/expected nodes/],[()=>createLatticeView(spec,{thickness:.01}),/material/],
  ])throws(bad,why);
  // The radius of its beads is what a rope is drawn with, when it has one.
  equal(createLatticeSkin({...rope,contact:{radius:.03}}).update(places(rope)),true);
});
