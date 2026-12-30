import {test} from 'node:test';
import {equal,ok,throws} from 'node:assert/strict';
import {Vector3} from 'three';
import {buildTrunk,rim} from '../examples/descent/trunk.js';
import {long,places} from '../examples/descent/tree-mesh.js';
import {girth,tile} from '../examples/descent/wood.js';
import {bakeFloor,side} from '../examples/descent/forest-floor.js';
import {mineralLayers} from '../examples/descent/material-array.js';
import {trees,wood} from './support/grown-stand.mjs';

function points({attributes:{position,local}},tree){
  return Array.from({length:position.count},(_,i)=>new Vector3(
    (position.getX(i)-.5)*tree.size+long*local.getX(i),(position.getY(i)-1/32)*tree.size+long*local.getY(i),(position.getZ(i)-.5)*tree.size+long*local.getZ(i)));
}

test('bark fits every stem and every root: nowhere is a picture of it drawn out',t=>{
  let worst=0;
  for(const [form,tree] of trees.entries())for(const dense of [true,false]){
    const g=buildTrunk(tree,dense),at=points(g,tree),{sheet,second}=g.attributes,index=g.index.array;
    let whole=0,wrong=0;
    const u=new Vector3(),v=new Vector3();
    for(let t=0;t<index.length;t+=3){
      const [a,b,c]=[index[t],index[t+1],index[t+2]];
      if(Math.max(at[a].y,at[b].y,at[c].y)<0)continue;
      u.subVectors(at[b],at[a]);v.subVectors(at[c],at[a]);
      const uu=u.dot(u),uv=u.dot(v),vv=v.dot(v),area=.5*Math.sqrt(Math.max(0,uu*vv-uv*uv));
      if(area<1e-9)continue;
      whole+=area;
      // The picture that has more to say there, in metres of bark.
      const of=second.getX(a)+second.getX(b)+second.getX(c)>1.5?2:0;
      const place=i=>[sheet.getComponent(i,of)*tile[0],sheet.getComponent(i,of+1)*tile[1]];
      const [p,q,r]=[a,b,c].map(place),du=[q[0]-p[0],q[1]-p[1]],dv=[r[0]-p[0],r[1]-p[1]];
      // How much longer the longest and the shortest way are on the picture.
      const l=1/(uu*vv-uv*uv),e=du[0]**2+du[1]**2,f=du[0]*dv[0]+du[1]*dv[1],h=dv[0]**2+dv[1]**2;
      const sum=(e*vv-2*f*uv+h*uu)*l,product=(e*h-f*f)*l,root=Math.sqrt(Math.max(0,sum*sum/4-product));
      const most=Math.sqrt(sum/2+root),least=Math.sqrt(Math.max(0,sum/2-root));
      // Drawn out one way, or larger than it was solved. What is thinner than
      // one picture has the whole of it around, as fine as that asks for.
      if(most>2.1*least||least<.45)wrong+=area;
    }
    worst=Math.max(worst,wrong/whole);
    ok(wrong<(dense?.05:.12)*whole,'form '+form+(dense?', near: ':', far: ')+(100*wrong/whole).toFixed(1)+' %');
  }
  t.diagnostic('at most '+(100*worst).toFixed(1)+' % of a stem');
});

test('a stem is one skin from its roots to its top: each side of a triangle has another one beside it',()=>{
  for(const [form,tree] of trees.entries())for(const dense of [true,false]){
    const {index:{array:index},attributes:{position,local,sheet,second}}=buildTrunk(tree,dense),names=new Map();
    // A place, to the last bit of what is packed. Where one picture of the
    // bark follows another there are two points in it, that are raised alike.
    const one=Uint32Array.from({length:position.count},(_,i)=>{
      const k=[0,1,2].map(c=>position.array[4*i+c]+':'+local.array[4*i+c]).join();
      if(!names.has(k))names.set(k,i);
      return names.get(k);
    });
    const y=i=>(position.getY(i)-1/32)*tree.size+long*local.getY(i),sides=new Map(),n=position.count;
    let top=0;
    for(let i=0;i<n;i++)top=Math.max(top,y(i));
    for(let k=0;k<index.length;k++){
      const a=one[index[k]],b=one[index[k%3===2?k-2:k+1]];
      if(a!==b)sides.set(a*n+b,(sides.get(a*n+b)??0)+1);
    }
    for(const [k,many] of sides){
      const a=Math.floor(k/n),b=k%n;
      if(Math.min(y(a),y(b))<-.05||Math.max(y(a),y(b))>top-.35)continue;
      equal(sides.get(b*n+a),many,'form '+form+(dense?', near: ':', far: ')+'the skin is open at '+y(a));
    }
    // Which picture of its two each point shows most, and where on it: the
    // same from the last points of the foot on.
    const shown=i=>{const o=second.getX(i)>.5?2:0;return [sheet.getComponent(i,o),sheet.getComponent(i,o+1)];};
    const apart=(a,b)=>Math.abs(a-b-Math.round(a-b));
    const skin=tree.foot.skins[dense?0:1],end=rim(skin,tree.foot.top).map(side=>skin.place[1][skin.index[side]]*skin.size/32767);
    ok(end.length>12,'form '+form+': its foot has no end');
    let worst=0;
    for(let i=0;i<n;i++)if(one[i]!==i&&y(i)>Math.min(...end)-.002){
      const [u,v]=shown(i),[s,t]=shown(one[i]);
      worst=Math.max(worst,apart(u,s),apart(v,t));
    }
    ok(worst<4e-3,'form '+form+': two pictures of the bark meet '+worst+' of one apart');
  }
});

test('a foot that is open in two places is refused, and so is one that is not open',()=>{
  const {top,skins:[skin]}=trees[4].foot,end=rim(skin,top),drop=side=>{
    const at=side-side%3;
    return {...skin,index:[...skin.index].filter((_,i)=>i<at||i>=at+3)};
  };
  // A triangle on the middle of the upper half, far from its end.
  const high=t=>Math.min(...[0,1,2].map(k=>skin.place[1][skin.index[t+k]]))*skin.size/32767,near=new Set(end.map(side=>side-side%3));
  let hole=0;
  while(near.has(hole)||high(hole)<.5*top||high(hole)>.7*top)hole+=3;
  throws(()=>rim(drop(hole),top),/no single end/);
  throws(()=>rim({...skin,index:[]},top),/no single end/);
});

test('light and shape take a bark from the same heights, and so they do on the ground',()=>{
  const {data,rise,wide,tall,layers,deep,mean}=wood.bark,area=wide*tall;
  equal(rise.length,layers*area);
  equal(deep.length,layers);
  // The slope that a height map has there is the one that its light sees.
  const check=(name,wide,tall,deep,metre,normal,height)=>{
    let far=0;
    for(let k=0;k<4000;k++){
      const i=k*7919%wide,j=k*104729%tall,by=deep/(2*metre);
      const x=(height((i+1)%wide,j)-height((i+wide-1)%wide,j))*by,y=(height(i,(j+1)%tall)-height(i,(j+tall-1)%tall))*by,l=1/Math.hypot(1,x,y);
      const [nx,ny]=normal(i,j);
      far=Math.max(far,Math.abs(nx+x*l),Math.abs(ny+y*l));
    }
    ok(far<.02,name+': '+far);
  };
  for(let layer=0;layer<layers;layer++){
    const o=layer*area;
    ok(deep[layer]>.002&&deep[layer]<.08&&mean[layer]>.1&&mean[layer]<.9,'layer '+layer+': '+deep[layer]+', '+mean[layer]);
    if(layer<3)check('bark '+layer,wide,tall,deep[layer]/255,tile[0]/wide,(i,j)=>[0,1].map(c=>data[4*(o+j*wide+i)+c]/127.5-1),(i,j)=>rise[o+j*wide+i]);
  }
  for(const [kind,floor] of wood.floors.entries())
    check('floor '+kind,floor.wide,floor.wide,floor.deep/255,floor.across/floor.wide,(i,j)=>[0,1].map(c=>floor.data[4*(j*floor.wide+i)+c]/127.5-1),(i,j)=>floor.data[4*(j*floor.wide+i)+2]);
  // All of them fit in the array that the ground reads.
  const n=wood.floors[0].wide,chart=new Uint8Array(4*n*n),texture=mineralLayers({image:{width:n,height:n,data:chart}},{colour:chart,normal:chart,anisotropy:1},wood.floors);
  equal(texture.image.depth,3+wood.floors.length);
});

test('no stem is round: it has the flutes of its roots, and they get flatter further up',()=>{
  for(const [form,tree] of trees.entries()){
    const rough=y=>{
      const all=Array.from({length:96},(_,k)=>girth(tree,2*Math.PI*k/96,y)),mean=all.reduce((a,b)=>a+b)/96;
      return Math.sqrt(all.reduce((s,v)=>s+(v-mean)**2,0)/96);
    };
    const low=rough(2.2*tree.foot.thick),high=rough(.4*tree.height);
    ok(low>.012&&low<.2,'form '+form+' at its foot: '+low);
    ok(high>.004&&high<low,'form '+form+' further up: '+high+' and '+low);
    ok(places(tree).point[3]>0);
  }
});

test('leaves lie under beeches, needles under the others, and nothing where there are none',()=>{
  const tree=(x,family)=>[x,0,0,18,1,0,1,1,1,0,0,2*family,1,1,1,0],floor=bakeFloor(Float32Array.from([...tree(-60,1),...tree(60,0)]),undefined,Float32Array.from(tree(0,2)));
  const at=(x,z)=>[...floor.subarray(2*((z+side/2)*side+x+side/2),2*((z+side/2)*side+x+side/2)+2)];
  ok(at(-60,1)[0]>150&&at(-60,1)[1]===0);
  for(const x of [60,0])ok(at(x,1)[1]>110&&at(x,1)[0]===0);
  // Less and less, and none any more far from it.
  ok(at(-60,1)[0]>at(-54,1)[0]&&at(-54,1)[0]>at(-52,1)[0]);
  equal(at(-30,0)[0]+at(-30,0)[1]+at(200,200)[0],0);
});
