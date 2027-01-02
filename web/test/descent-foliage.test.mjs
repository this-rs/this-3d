import {test} from 'node:test';
import {deepEqual,equal,notEqual,ok} from 'node:assert/strict';
import {LinearMipmapLinearFilter,NoColorSpace} from 'three';
import {bakeFoliage,foliageAtlas} from '../examples/descent/foliage.js';
import {twigAtlas} from '../examples/descent/twigs.js';
import {wood} from './support/grown-stand.mjs';

test('one foliage array per renderer, with deterministic worker and local bakes',t=>{
  const library={},pixels=bakeFoliage();
  const a=foliageAtlas(library,pixels),b=foliageAtlas({});
  t.after(()=>{a.dispose();b.dispose();});
  equal(a,foliageAtlas(library));
  notEqual(a,b);
  equal(a.image.data,b.image.data);
  deepEqual(a.image.data,pixels);
  deepEqual(bakeFoliage(),pixels);
  equal(a.minFilter,LinearMipmapLinearFilter);
  equal(a.generateMipmaps,true);
  equal(a.colorSpace,NoColorSpace);
});

test('mip averages preserve open gaps, normal variation and both ages of foliage per layer',t=>{
  const coverage=[];
  for(const [atlas,layers,least] of [[foliageAtlas({}),2,.18],[twigAtlas({},wood),3,.06]]){
  t.after(()=>atlas.dispose());
  const {data,width,height,depth}=atlas.image;
  equal(depth,layers);
  const area=width*height;
  for(let layer=0;layer<depth;layer++){
    let sum=0,partial=0,lignified=0,young=0,mature=0,nx=0,ny=0;
    for(let i=layer*area*4;i<(layer+1)*area*4;i+=4){
      const a=data[i+3];
      // RGB <= A for every texel also guarantees this for any
      // positive-weight mip filter, including along a serrated rim.
      if(Math.max(data[i],data[i+1],data[i+2])>a)throw Error('unassociated sample '+i);
      sum+=a/255;
      if(a>0&&a<245)partial++;
      if(a<245)continue;
      nx+=Math.abs(data[i]-.5*a);
      ny+=Math.abs(data[i+1]-.5*a);
      const tissue=data[i+2]/a;
      if(tissue<.11)lignified++;
      if(tissue>.68)young++;
      if(tissue>.32&&tissue<.68)mature++;
    }
    coverage.push(sum/area);
    ok(sum>least*area&&sum<.45*area);
    // The year's needles of a conifer are only a little paler, but for
    // the few weeks in spring that these pictures are not of.
    const needled=depth===3&&layer!==1;
    ok(lignified>(needled?.0005:.003)*area&&(needled||young>.006*area)&&mature>(layer===2?.012:.06)*area,[layer,lignified/area,young/area,mature/area].join(' '));
    // A pine's twig is one straight shoot: round, but to its sides only.
    ok(nx>area&&(ny>area||layer===2));
    ok(partial>.005*area);
  }
  }
  const [broad,willow,spruce,beech,pine]=coverage;
  ok(broad>willow&&spruce>pine&&beech>pine,coverage.join(' '));
  // Distant stems must retain enough needles after filtering the atlas.
  // The picture of a spruce has two views in it, that of a pine only one:
  // these are shares of the whole width.
  ok(spruce>.28&&pine>.06);
});
