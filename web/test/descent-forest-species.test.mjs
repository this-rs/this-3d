import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {bakeForest,createForest} from '../examples/descent/forest.js';
import {worldFrame} from '../examples/descent/world.js';
import {elevation,radius} from '../examples/descent/site.js';

const sun=new Vector3(.748,.36,-.567).normalize();

test('the climate chart keeps the subjects of the forest close-ups',()=>{
  // The cameras look at particular trees, including their lower branches.
  // A viable forest of another species would still break these presets.
  for(const [name,lat,lon,x,z,family,height] of [
    ['aiguilles',-63,-174,20.6364,-41.4928,2,6.234],
    ['epicea',-48,-140,-30.635,-33.552,0,10.250],
    ['racines',4,122,4.1578,3.6835,1,11.052],
    ['nervures',0,0,-12.867,81.1051,1,4.540],
  ]){
    const frame=worldFrame(lat,lon);
    const {packed}=bakeForest(frame.height,sun,frame);
    let matches=0;
    for(let i=0;i<packed.length;i+=16){
      if(Math.hypot(packed[i]-x,packed[i+2]-z)>.01)continue;
      equal(Math.round(.5*packed[i+11]),family,name);
      ok(Math.abs(packed[i+3]/height-1)<.01,name+' stature');
      matches++;
    }
    equal(matches,1,name+' root');
  }
});

test('a shifted landing preserves the family, stature and vigour of every shared stem',()=>{
  const first=worldFrame(10,20),dx=9,dz=4;
  const {lat,lon}=first.location(dx,radius-(dx*dx+dz*dz)/(4*radius),dz);
  const second=worldFrame(lat,lon);
  function stems(frame){
    const {packed,obstacles}=bakeForest(()=>72,sun,frame);
    equal(packed.length,16*obstacles.length/3);
    const stems=new Map();
    for(let i=0;i<packed.length;i+=16){
      const [x,,z,h,,,gain,,width,,,code,,,,age]=packed.subarray(i,i+16);
      const family=Math.round(.5*code);
      ok(family>=0&&family<=2&&Math.abs(code-2*family)<=.75);
      ok(width>0&&width<=1.25);
      // Height and tint are independent continuous traits, unlike the
      // local x,z coordinates that move with the tangent chart.
      stems.set(h+','+code,{x,z,h,gain,width,age,family});
    }
    return stems;
  }
  const original=stems(first),moved=stems(second),counts=[0,0,0];
  for(const [id,p] of original){
    if(Math.hypot(p.x,p.z)>380)continue;
    const q=moved.get(id);
    ok(q);
    for(const key of ['h','gain','width','age','family'])equal(p[key],q[key]);
    ok(Math.abs(q.x+dx-p.x)<.001&&Math.abs(q.z+dz-p.z)<.001);
    counts[p.family]++;
  }
  ok(counts.every(count=>count>20));
});

test('the authored clearing keeps its own roots and traits when the regional atlas is enabled',()=>{
  const local=bakeForest(elevation,sun),planet=bakeForest(elevation,sun,worldFrame());
  function lake({packed}){
    const records=[];
    for(let k=0;k<packed.length;k+=16){
      if(Math.abs(packed[k])>=448||packed[k+2]<=-181||packed[k+2]>=361)continue;
      // Neighbouring crowns may shade the tree after streaming.
      records.push([...packed.subarray(k,k+12),packed[k+15]]);
    }
    return records;
  }
  const roots=lake(local);
  deepEqual(lake(planet),roots);
  equal(new Set(roots.map(row=>Math.floor(.5*row[11]+.5))).size,3);
});

test('fir, broadleaf and pine retain distinct branch and crown envelopes in two draws',t=>{
  const forest=createForest(()=>-Infinity,sun);
  t.after(()=>forest.dispose());
  equal(forest.mesh.children.length,2);
  const [stand,branches]=forest.mesh.children;
  const {position,broadleaf,pine}=branches.geometry.attributes;
  function spread(a){
    equal(a.count,position.count);
    const bins=[0,0,0,0];
    for(let i=0;i<a.count;i++){
      const y=a.getY(i),r=Math.hypot(a.getX(i),a.getZ(i));
      ok(r<=.28&&y>=-.17&&y<=1.01,'crown must fit its culling bounds');
      if(y>=0&&y<1)bins[Math.floor(4*y)]+=r;
    }
    return bins;
  }
  const fir=spread(position),leaf=spread(broadleaf),open=spread(pine);
  ok(fir[0]>leaf[0]&&fir[0]>open[0]);
  ok(leaf[3]>open[3]&&open[3]>fir[3]);
  const sprays=forest.atlas.image.data,coverage=[0,0,0];
  for(let i=0;i<sprays.length;i+=4)for(let k=0;k<3;k++)coverage[k]+=sprays[i+k]>64;
  ok(coverage[1]>coverage[2]&&coverage[2]>coverage[0]&&coverage[0]>0);
  equal(stand.material.uniforms.atlas.value,forest.silhouettes);
  const {width,height,depth,data}=forest.silhouettes.image;
  equal(depth,3*6*2);
  const area=width*height,bands=Array.from({length:3},()=>[0,0,0,0]);
  for(let layer=0;layer<depth;layer++){
    const band=bands[Math.floor(layer/12)];
    for(let i=0;i<area;i++)if(data[layer*area+i]>64)band[Math.floor(4*i/area)]++;
  }
  const [spruce,round,sparse]=bands;
  ok(spruce[0]>round[0]&&spruce[1]>sparse[1]);
  ok(round[3]>spruce[3]&&round[3]>sparse[3]);
  ok(sparse[2]<spruce[2]&&spruce[2]<round[2]);
  // At an 8:1 minification the inner crown must still have openings,
  // shaded branches and separate sunlit patches. Single-texel noise
  // or a solid oval would collapse to the same mid-tone throughout.
  for(let layer=12;layer<24;layer++){
    let openings=0,shade=0,lit=0;
    for(let y=272;y<432;y+=8)for(let x=72;x<184;x+=8){
      let sum=0;
      for(let j=0;j<8;j++)for(let i=0;i<8;i++)
        sum+=data[layer*area+(y+j)*width+x+i];
      const mean=sum/64;
      openings+=mean<25;
      shade+=mean>65&&mean<116;
      lit+=mean>=155;
    }
    ok(openings>=5&&shade>=10&&lit>=5);
  }

  // Outer sprays determine the silhouette. Project their actual quad
  // centres into both orthographic views at each of the six stem heights.
  // A separately seeded round envelope can have the same coverage yet
  // grow entirely different branches as it approaches the viewer.
  const {pattern}=branches.geometry.attributes;
  const shapes=[
    [position,.152,[134,167,205,104,231,153]],
    [broadleaf,.245,[192,211,239,159,241,197]],
    [pine,.37,[239,290,269,217,289,252]],
  ];
  for(let layer=0;layer<depth;layer++){
    const family=Math.floor(layer/12),axis=(layer%2)*2;
    const [branch,start,bases]=shapes[family],base=bases[Math.floor(layer%12/2)];
    let tips=0,matched=0;
    for(let i=0;i<branch.count;i++){
      if(pattern.getZ(i)!==2||pattern.getX(i)!==0||pattern.getY(i)!==0)continue;
      let x=0,y=0;
      for(let j=i;j<i+4;j++){
        x+=branch.array[3*j+axis]*.25;
        y+=branch.getY(j)*.25;
      }
      if(Math.abs(x)<.098)continue;
      const u=Math.floor(width*(.5+x/.56));
      const v=Math.floor(base+(height-base)*(y-start)/(1-start));
      let peak=0;
      for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)
        peak=Math.max(peak,data[layer*area+(v+dy)*width+u+dx]);
      tips++;
      matched+=peak>64;
    }
    ok(tips>[25,70,65][family]&&matched/tips>.93,`layer ${layer} has ${matched}/${tips} registered sprays`);
  }
});
