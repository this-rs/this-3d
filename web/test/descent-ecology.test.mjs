import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {createPlacement} from '../examples/descent/placement.js';
import {worldFrame} from '../examples/descent/world.js';
import {coverField,niche} from '../examples/descent/ecology.js';
import {lakeWind} from '../examples/descent/lake-wind.js';
import {radius} from '../examples/descent/site.js';

test('exposure and relief change moisture, cover and leaf habit without moving the observer',()=>{
  const point=createPlacement().project(0,.52*radius);
  const site={trees:1,grass:1,y:170,wet:.72};
  const sample=(down,slope=.38,local=site)=>niche(point,local,{slope,down});
  const exposed=sample(-Math.PI/2),lee=sample(Math.PI/2);
  ok(lee.damp>exposed.damp+.1);
  ok(lee.cover>=exposed.cover&&exposed.pine>lee.pine);
  const frost=sample(Math.PI/2,.38,{...site,y:1200});
  ok(frost.warmth<lee.warmth&&frost.leaf<lee.leaf);
  equal(sample(0,1.3).cover,0);
  equal(sample(0,.16,{...site,trees:0}).cover,0);
});

test('each wind region preserves the climate channels sampled by the planting worker',()=>{
  const before=coverField().slice();
  for(const seed of [0,71821]){
    const map=lakeWind(seed);
    const data=map.mipmaps[0].data;
    for(let i=2;i<data.length;i+=4){
      equal(data[i],before[i]);
      equal(data[i+1],before[i+1]);
    }
    map.dispose();
  }
  deepEqual(coverField(),before);
});

test('root candidates avoid overlaps without leaving rows at the planting frequency',()=>{
  for(const frame of [worldFrame(),worldFrame(10,20),worldFrame(-48,-140)]){
    const map=createPlacement(frame),step=5.6,seen=new Map();
    const axes=[[1,0],[0,1],[1,1],[1,-1],[2,0],[0,2]].map(([a,b])=>({a,b,x:0,y:0}));
    map.woods(step,380,84188,({u,v})=>{
      const i=Math.floor(u/step),j=Math.floor(v/step);
      for(let x=i-1;x<=i+1;x++)for(let y=j-1;y<=j+1;y++){
        const other=seen.get(x+','+y);
        if(other)ok(Math.hypot(u-other.u,v-other.v)>=.19*step);
      }
      seen.set(i+','+j,{u,v});
      for(const axis of axes){
        const angle=(axis.a*u+axis.b*v)*2*Math.PI/step;
        axis.x+=Math.cos(angle);
        axis.y+=Math.sin(angle);
      }
    });
    ok(seen.size>12000);
    for(const {a,b,x,y} of axes){
      const harmonic=Math.hypot(x,y)/seen.size;
      ok(harmonic<.035,'planting harmonic '+a+','+b+' measured '+harmonic);
    }
  }
});
