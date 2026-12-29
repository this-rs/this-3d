import test from 'node:test';
import {equal,deepEqual,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {worldFrame} from '../examples/descent/world.js';
import {createPlacement} from '../examples/descent/placement.js';
import {radius} from '../examples/descent/site.js';
import {channel,halfWidth,occupied,paved,lane} from '../examples/descent/basin.js';
import {createWaterfront,waterfrontLots} from '../examples/descent/waterfront.js';
import {lettering,display} from '../examples/descent/waterfront-material.js';
import {createWalker} from '../examples/descent/walk.js';
import {shadeBanks} from '../examples/descent/roof-shade.js';
import {siteHabitat} from '../examples/descent/forest.js';
import {plantPatches} from '../examples/descent/habitat.js';

const sun=new Vector3(.748,.36,-.567).normalize();
const home=worldFrame(),u=-555,v=355;
const {lat,lon}=home.location(u,radius-(u*u+v*v)/(4*radius),v);
const town=worldFrame(lat,lon);

test('the bridge approach stays clear of grass and roof shadows follow the light',()=>{
  const {project}=createPlacement(town);
  const {x,z}=project(channel(370)+25,370);
  const habitat=siteHabitat(town.seed,town);
  ok(habitat.streets(x,z));
  ok(!habitat.streets(x,z+7));
  const buildings=[{corners:[[-2,-2],[2,-2],[2,2],[-2,2]],height:6}];
  for(const sign of [-1,1]){
    const data=new Uint8Array(24*24).fill(255);
    const shadow={width:24,height:24,data};
    shadeBanks(shadow,buildings,new Vector3(sign,-1,0));
    ok(data.every(x=>x===255));
    shadeBanks(shadow,buildings,new Vector3(sign,1,0));
    equal(data[12*24+12+5*sign],255);
    ok(data[12*24+12-5*sign]<100);
  }
});

// The circumscribed circles of adjoining homes overlap. Measure the
// separation on each edge normal of the actual footprint polygons.
function separation(a,b){
  const axes=[a,b].flatMap(corners=>corners.slice(0,2).map(([x,z],i)=>{
    const [u,v]=corners[i+1],length=Math.hypot(u-x,v-z);
    return [(v-z)/length,(x-u)/length];
  }));
  return Math.max(...axes.map(([dx,dz])=>{
    const dot=([x,z])=>x*dx+z*dz;
    const left=a.map(dot),right=b.map(dot);
    return Math.max(Math.min(...left)-Math.max(...right),Math.min(...right)-Math.max(...left));
  }));
}

test('terraced homes share walls but never overlap and leave the channel open',()=>{
  const lots=waterfrontLots();
  deepEqual(waterfrontLots().map(p=>p.corners),lots.map(p=>p.corners));
  for(const side of [-1,1])ok(lots.filter(p=>p.side===side).length>=10);
  equal(waterfrontLots(()=>0).length,0);
  equal(waterfrontLots(x=>1000+x).length,0);
  ok(lots.filter(p=>p.annex).length>=6);
  equal(new Set(lots.map(p=>p.longitudinal)).size,2);
  const groups=new Set();
  for(const lot of lots){
    for(const [x,z] of lot.corners){
      ok(occupied(x,z,1));
      ok((x-channel(z))*lot.side>halfWidth(z)+2);
      ok(home.height(x,z)>1);
    }
    for(const other of lots)if(other!==lot){
      const gap=separation(lot.corners,other.corners);
      ok(gap>=-1e-6);
      if(gap<1e-6){
        equal(lot.group,other.group);
        groups.add(lot.group);
      }
    }
  }
  ok(groups.size>=4);
});

test('both landing charts share one town with solid houses and a clear viewpoint',t=>{
  equal(createWaterfront(worldFrame(-48,-140),()=>{throw Error('distant probe');},sun),null);
  for(const frame of [home,town]){
    const layer=createWaterfront(frame,frame.height,sun);
    t.after(()=>layer.dispose());
    const {mesh,obstacles}=layer,{project}=createPlacement(frame);
    equal(mesh.geometry.groups.length,0);
    ok(mesh.geometry.index.count<60000); // 20k triangles, including small outbuildings
    equal(layer.buildings.length,waterfrontLots().length);
    for(const {corners,height,base} of layer.buildings){
      ok(height>3&&height<10&&base>1);
      ok(corners.length===4&&corners.flat().every(Number.isFinite));
    }
    for(const attribute of Object.values(mesh.geometry.attributes))ok(attribute.array.every(Number.isFinite));
    const blocked=({x,z})=>obstacles.some(p=>Math.hypot(p.x-x,p.z-z)<p.radius+.25);
    for(const lot of waterfrontLots())ok(blocked(project(lot.u,lot.v)));
    ok(!blocked(project(u,v)));
  }
});

test('the walker crosses the arched deck in either direction without stepping into the river',t=>{
  const layer=createWaterfront(town,town.height,sun);
  t.after(()=>layer.dispose());
  const {x,z}=createPlacement(town).project(channel(370),370);
  const height=(x,z)=>layer.deck(x,z)??town.height(x,z);
  const normal=new Float32Array(3);
  ok(town.height(x,z)<0&&layer.deck(x,z,normal)>3);
  ok(normal[1]>.95);
  equal(layer.deck(x,z+3),undefined);
  const walk=createWalker(height,layer.obstacles);
  for(const sign of [-1,1]){
    const pose={x:x-26*sign,z,yaw:-sign*Math.PI/2};
    for(let i=0;i<650;i++)walk(pose,{forward:1},.05);
    ok((pose.x-x)*sign>25,JSON.stringify(pose));
  }
});

test('material coordinates stay attached across landings, including sloping planks and gables',t=>{
  const [a,b]=[home,town].map(frame=>{
    const layer=createWaterfront(frame,frame.height,sun);
    t.after(()=>layer.dispose());
    return layer.mesh.geometry;
  });
  const {uv,pigment}=a.attributes;
  const finishes=new Set();
  equal(uv.count,b.attributes.uv.count);
  for(let i=0;i<uv.array.length;i++)ok(Math.abs(uv.array[i]-b.attributes.uv.array[i])<1e-5);
  for(let i=0;i<a.index.count;i+=3){
    const [p,q,r]=a.index.array.subarray(i,i+3);
    const kind=pigment.getW(p);
    finishes.add(kind);
    equal(pigment.getW(q),kind);
    equal(pigment.getW(r),kind);
    const area=(uv.getX(q)-uv.getX(p))*(uv.getY(r)-uv.getY(p))
              -(uv.getX(r)-uv.getX(p))*(uv.getY(q)-uv.getY(p));
    ok(Math.abs(area)>1e-7,'collapsed texture coordinates on triangle '+i/3);
  }
  deepEqual(finishes,new Set([0,1,2,3,4,5,6,lettering,display]));
});

test('each opaque finish has a filtered relief with no persistent tilt in the far mip',async t=>{
  const {waterfrontMaterial,timber,deck}=await import('../examples/descent/waterfront-material.js');
  const {LinearMipmapLinearFilter,RepeatWrapping}=await import('three');
  const texture=waterfrontMaterial();
  t.after(()=>texture.dispose());
  equal(texture.minFilter,LinearMipmapLinearFilter);
  equal(texture.generateMipmaps,true);
  equal(texture.wrapS,RepeatWrapping);
  equal(texture.wrapT,RepeatWrapping);
  ok(texture.anisotropy>=4);
  const {data,width,height,depth}=texture.image,n=width*height;
  equal(depth,6);
  for(let layer=0;layer<depth;layer++){
    let sx=0,sy=0,energy=0,sum=0,square=0;
    for(let i=0;i<n;i++){
      const k=(layer*n+i)*4,x=data[k]-128,y=data[k+1]-128,value=data[k+2];
      sx+=x;sy+=y;energy+=x*x+y*y;
      sum+=value;square+=value*value;
      ok(data[k+3]>100);
    }
    ok(Math.hypot(sx,sy)/n<1);
    ok(energy/n>16&&square/n-(sum/n)**2>36);
  }
  // Twenty centimetres per board, eight planks across the repeat.
  // Continuous beams must not inherit the dark seams of the walking deck.
  for(let y=0;y<height;y+=height/8){
    let gap=0;
    for(let x=0;x<width;x++){
      const i=4*(y*width+x)+2;
      gap+=data[i+4*n*timber]-data[i+4*n*deck];
    }
    ok(gap/width>45);
  }
});

test('both landings retain the same shop identities, signs and unobstructed approach',t=>{
  const lots=waterfrontLots();
  const ids=lots.map(l=>l.id);
  equal(new Set(ids).size,lots.length);
  const shops=lots.filter(l=>l.frontage);
  for(const bank of [-1,1])equal(shops.filter(l=>l.side===bank).length,3);
  deepEqual(shops.flatMap(l=>l.frontage.openings.filter(o=>o.name).map(o=>o.name)),
    ['MAISON ROZE','BISTROT  DU  PARC','ATELIER  N° 7','C A V E','CAFÉ DU PASSAGE','GALERIE']);
  for(const lot of shops){
    ok(!lot.annex);
    equal(lot.w*2,lot.frontage.width);
  }
  for(const frame of [town,home]){
    const layer=createWaterfront(frame,frame.height,sun);
    t.after(()=>layer.dispose());
    deepEqual(layer.buildings.map(b=>b.id),ids);
    deepEqual(layer.buildings.map(b=>b.frontage),lots.map(l=>l.frontage));
    const {pigment,uv}=layer.mesh.geometry.attributes;
    let signs=0;
    for(let i=0;i<uv.count;i++){
      const finish=pigment.getW(i);
      if(finish!==lettering&&finish!==display)continue;
      ok(uv.getX(i)>0&&uv.getX(i)<1&&uv.getY(i)>0&&uv.getY(i)<1);
      if(finish===lettering)signs++;
    }
    equal(signs,4*shops.length);
    const {project}=createPlacement(frame);
    for(const lot of shops){
      for(const shop of lot.frontage.openings){
        const door=shop.bays?.find(bay=>bay.door)?.x??(shop.type===8?shop.x:null);
        if(door===null)continue;
        const [a,b]=lot.point(lot.face*door,-lot.d-.4);
        ok(paved(a,b));
        const step=project(a,b),road=project(lane(b,lot.side),b);
        const clear=({x,z})=>layer.obstacles.every(p=>Math.hypot(p.x-x,p.z-z)>p.radius+.25);
        ok(!clear(step));
        ok(clear(road));
      }
    }
    const {x,z}=project(u-52.5,v+2.5);
    ok(layer.obstacles.every(p=>Math.hypot(p.x-x,p.z-z)>p.radius+1));
  }
});

test('individual flowering shoots stay off the market pavements on both banks',()=>{
  for(const bank of [-1,1]){
    let probes=0;
    const patches=plantPatches(home,(u,v)=>{
      ok(!paved(u,v));
      probes++;
      return home.height(u,v);
    },lane(350,bank),350);
    ok(patches.size>0&&probes>0);
  }
});
