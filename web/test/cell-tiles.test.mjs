// The file of a tile, and what a view draws of it.
import test from 'node:test';
import {deepEqual, equal, notEqual, ok, throws} from 'node:assert/strict';
import {colliderBytes,decodeTile,encodeTile,skirtOf,tileIndex,tileMesh} from '@this-rs/3d/cell-tiles';
import {createWorld} from '@this-rs/3d/world';
import {seeded} from '../support/random.mjs';
import {CELLS,SIZE,STEPS,documentOf,groundOf,heightAt,tileFile} from '../support/country-fixture.mjs';

const kinds={hills:(i,j)=>8*Math.sin(i/7)*Math.cos(j/9),flat:()=>12.5,cliffs:(i,j)=>(i+j)%5?-900:2400,noise:(()=>{const random=seeded(3);return ()=>random()*3000-1500;})(),slope:(i,j)=>.3*i-.7*j,needle:(i,j)=>i===3&&j===4?9000:0};

test('a tile comes back as whole quanta, from any ground, in fewer bytes than its numbers take',t=>{
  const seen={};
  for(const [name,height] of Object.entries(kinds))for(const [cells,apron,quantum] of [[[16,16],0,1/128],[[1,1],0,1/4],[[7,30],2,1/1024],[[64,64],1,1/128],[[5,3],8,.01]]){
    const heights=[];
    for(let i=0;i<=cells[0]+2*apron;i++)for(let j=0;j<=cells[1]+2*apron;j++)heights.push(height(i,j));
    const size=[cells[0]*1.5,cells[1]*2.25], bytes=encodeTile({cells,size,apron,heights,quantum,skirt:.75}), back=decodeTile(bytes);
    deepEqual([back.cells,back.size,back.apron,back.skirt,back.quantum],[cells,size,apron,.75,Math.fround(quantum)]);
    heights.forEach((value,n)=>equal(back.heights[n],Math.fround(Math.round(value/Math.fround(quantum))*Math.fround(quantum))+0,name+' '+n));
    if(cells[0]===64)seen[name]=bytes.length;
  }
  ok(seen.hills<.17*4*67*67&&seen.flat<900&&seen.noise<4*67*67,JSON.stringify(seen));
  t.diagnostic('64 by 64 cells with an apron, '+4*67*67+' bytes of floats: '+JSON.stringify(seen));
  for(const bad of [{cells:[0,4]},{cells:[257,4]},{size:[1,0]},{apron:9},{heights:[1,2]},{heights:Array(25).fill(NaN)},{heights:Array(25).fill(1e9)},{quantum:0},{skirt:-1}])
    throws(()=>encodeTile({cells:[4,4],size:[4,4],heights:Array(25).fill(0),...bad}),/cell tile/,JSON.stringify(bad));
});

test('two tiles that share a border say the same numbers there, apron and all, and light does not break',()=>{
  const at=(cell,level)=>decodeTile(tileFile(cell,level));
  for(const level of STEPS.keys())for(const cell of [[0,0],[-7,12],[151,-90]]){
    const a=at(cell,level), n=a.cells[0], row=n+3, step=[at([cell[0]+1,cell[1]],level),at([cell[0],cell[1]+1],level)];
    // The last three rows of one are the first three of the next, along each axis.
    for(let k=0;k<3;k++)for(let m=0;m<row;m++){equal(a.heights[(n+k)*row+m],step[0].heights[k*row+m]);equal(a.heights[m*row+n+k],step[1].heights[m*row+k]);}
    const [mine,east,south]=[a,...step].map(tile=>tileMesh(tile)), vertex=({positions,normals},i,j)=>[positions[3*(i*(n+1)+j)+1],...normals.subarray(4*(i*(n+1)+j),4*(i*(n+1)+j)+3)];
    for(let m=0;m<=n;m++){deepEqual(vertex(mine,n,m),vertex(east,0,m));deepEqual(vertex(mine,m,n),vertex(south,m,0));}
  }
});

test('a file cut short, changed on its way or of another kind is refused, byte by byte',()=>{
  const bytes=tileFile([3,4],2);
  ok(decodeTile(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length)).cells[0]===8,'an ArrayBuffer will do');
  for(let n=0;n<bytes.length;n++){
    throws(()=>decodeTile(bytes.subarray(0,n)),/cell tile/,'cut at '+n);
    for(const bit of [1,64]){const changed=bytes.slice();changed[n]^=bit;throws(()=>decodeTile(changed),/cell tile/,'byte '+n);}
  }
  throws(()=>decodeTile(new Uint8Array(200)),/no tile/);throws(()=>decodeTile(new Uint8Array([...bytes,0])),/bytes long/);
});

test('what is seen of the finest level is what the world collides with',async t=>{
  const world=await createWorld(documentOf());t.after(()=>world.dispose());
  const cell=[2,-3], tile=decodeTile(tileFile(cell,0)), {positions,normals,low,high}=tileMesh(tile), index=tileIndex(tile.cells), random=seeded(8);
  world.step([],{spawns:[{...groundOf(cell,tile),atTick:0}]});
  const corner=n=>[...positions.subarray(3*n,3*n+3)].map((v,k)=>v+[cell[0]*SIZE,0,cell[1]*SIZE][k]);
  let checked=0;
  // A place drawn on each triangle: a ray from above meets the world there, on the same side.
  for(let k=0;k<index.length;k+=3){
    const [a,b,c]=[0,1,2].map(m=>corner(index[k+m])), [u,v]=[random(),random()].sort(), w=[u,v-u,1-v].map(s=>.02+s*.94), p=[0,1,2].map(m=>w[0]*a[m]+w[1]*b[m]+w[2]*c[m]);
    const cross=[(b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]),(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]),(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])], long=Math.hypot(...cross);
    const hit=world.raycast({origin:[p[0],p[1]+20,p[2]],direction:[0,-1,0],maxDistance:40});
    ok(Math.abs(hit.distance-20)<2e-5,'triangle '+k/3+': '+(hit.distance-20));hit.normal.forEach((value,m)=>ok(Math.abs(value-cross[m]/long)<1e-4));
    checked++;
  }
  equal(checked,2*CELLS*CELLS);
  equal(low,Math.min(...tile.heights.filter((_,n)=>{const i=Math.floor(n/(CELLS+3)), j=n%(CELLS+3);return i>0&&j>0&&i<CELLS+2&&j<CELLS+2;}))-tile.skirt);ok(high>low);
  // Every normal is that of the country, within the size of a cell.
  for(let n=0;n<(CELLS+1)**2;n+=7){const [x,,z]=corner(n), d=.05, gx=(heightAt(x+d,z)-heightAt(x-d,z))/(2*d), gz=(heightAt(x,z+d)-heightAt(x,z-d))/(2*d), long=Math.hypot(gx,1,gz);
    const dot=(-gx*normals[4*n]+normals[4*n+1]-gz*normals[4*n+2])/long/32767;ok(dot>.998,'normal '+n+': '+dot);}
  equal(colliderBytes(tile),4*35*35+34*34);
});

test('a skirt closes what two levels leave open between them, and is no longer than that',()=>{
  let widest=0;
  for(const cell of [[0,0],[5,-2],[40,9]]){
    const meshes=STEPS.map((_,level)=>tileMesh(decodeTile(tileFile(cell,level)))), cells=STEPS.map(step=>CELLS/step), skirt=decodeTile(tileFile(cell,0)).skirt;
    ok(skirt>.05&&skirt<3);
    let most=0;
    // Along each border, at places that are no vertex of either: the border of each level as it is drawn, and the lower edge of its skirt.
    for(const side of [0,1])for(const edge of [0,1])for(let k=0;k<500;k++){
      const s=(k+.5)/500, tops=meshes.map(({positions},level)=>{
        const n=cells[level], at=s*n, from=Math.floor(at), y=m=>positions[3*(side?m*(n+1)+edge*n:edge*n*(n+1)+m)+1];return y(from)+(y(from+1)-y(from))*(at-from);});
      most=Math.max(most,Math.max(...tops)-Math.min(...tops));
    }
    ok(most<=skirt+2/128,most+' for a skirt of '+skirt);ok(most>.9*skirt);widest=Math.max(widest,skirt);
    for(const [level,{positions}] of meshes.entries()){
      const n=cells[level], count=(n+1)**2, index=tileIndex([n,n],{skirt:true});
      equal(positions.length,3*(count+4*n));equal(index.length,6*(n*n+4*n));equal(Math.max(...index),count+4*n-1);
      // Hung from the border, once round, and facing out.
      for(let k=6*n*n;k<index.length;k+=3){
        const [a,b,c]=[0,1,2].map(m=>[...positions.subarray(3*index[k+m],3*index[k+m]+3)]), u=b.map((v,m)=>v-a[m]), v=c.map((v,m)=>v-a[m]), normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
        const out=[a[0]+b[0]+c[0],a[2]+b[2]+c[2]], along=Math.abs(out[0])>Math.abs(out[1])?0:2;
        ok(normal[along]*(along?out[1]:out[0])>0&&Math.abs(normal[1])<1e-9,'triangle '+k/3);
      }
    }
  }
  notEqual(widest,0);
  const plane={cells:[8,8],heights:Array.from({length:81},(_,n)=>.5*Math.floor(n/9)-.25*(n%9))};
  equal(skirtOf(plane,[1,2,4,8]),0);
  for(const steps of [[],[3],[0],'1'])throws(()=>skirtOf(plane,steps),/steps/);
  // One list of triangles for all; beyond 65,535 vertices its numbers are longer.
  ok(tileIndex([254,254]) instanceof Uint16Array);ok(tileIndex([256,256]) instanceof Uint32Array);throws(()=>tileIndex([0,1]),/cells/);
});
