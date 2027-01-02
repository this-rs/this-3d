import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createExplorer,planetCell,panLanding} from '@this-rs/3d/explorer';
import {worldFrame} from '../examples/descent/world.js';
import {createPlacement} from '../examples/descent/placement.js';

test('geographic addresses have a unique owner and nest on the actual planting charts',()=>{
  for(const lat of [-90,-72,0,45,90]){
    deepEqual(planetCell({lat,lon:180},25),planetCell({lat,lon:-180},25));
    if(Math.abs(lat)===90)deepEqual(planetCell({lat,lon:13},25),planetCell({lat,lon:175},25));
    for(const lon of [-166,-90,0,90,122]){
      const position={lat,lon},fine=planetCell(position,25);
      if(Math.abs(lon)===90)equal(fine.chart,'front');
      const chart=createPlacement(worldFrame(lat,lon));
      const {x,z}=chart.project(fine.column-2**24+.5,fine.row-2**24+.5,fine.chart==='front'?1:-1);
      ok(Math.hypot(x,z)<.71);
      for(const level of [0,6,12,18,24]){
        const cell=planetCell(position,level);
        equal(cell.column,fine.column>>(25-level));
        equal(cell.row,fine.row>>(25-level));
        equal(cell.chart,fine.chart);
      }
    }
  }
  equal(planetCell({lat:0,lon:0},15).key,'nadir/1/front/15/16384/16384');
  for(const level of [NaN,26,-1,1.5])throws(()=>planetCell({lat:0,lon:0},level),RangeError);
  throws(()=>planetCell({lat:0,lon:190},10),RangeError);
});

function fixture(){
  const children=new Set(),loads=[],moves=[];
  const ownerDocument={
    baseURI:'https://demo.example/maps/site.html',
    createElement(tag){
      equal(tag,'iframe');
      return Object.assign(new EventTarget(),{style:{},
        contentWindow:{location:{replace:url=>moves.push(url)}},
        remove(){children.delete(this);}});
    },
  };
  const host={ownerDocument,appendChild(frame){children.add(frame);loads.push(frame.src);}};
  return {host,children,loads,moves};
}

test('one frame owns the complete player across orbit and ground routes',()=>{
  const {host,children,loads,moves}=fixture();
  const world=createExplorer(host,{lat:46.5,lon:7.9});
  ok(world.frame.title.length>0);
  const player=new URL('../examples/descent/index.html',import.meta.url).href;
  deepEqual(loads,[player+'#monde=46.5000000,7.9000000']);
  world.frame.dispatchEvent(new Event('load'));
  world.navigate({view:'ground'});
  world.navigate({view:'orbit',lat:-90,lon:-1e-7});
  deepEqual(moves,[player+'#sol=46.5000000,7.9000000',player+'#monde=-90.0000000,-0.0000001']);
  equal(loads.length,1);
  equal(children.size,1);
});

test('standalone URL preserves query parameters and coalesces requests during loading',()=>{
  const {host,loads,moves,children}=fixture();
  const world=createExplorer(host,{url:'../nadir.html?v=3#unused',title:'Relief',view:'ground'});
  equal(world.frame.title,'Relief');
  deepEqual(loads,['https://demo.example/nadir.html?v=3#sol=0.0000000,0.0000000']);
  world.navigate({lat:-15});
  world.navigate({lon:180,view:'orbit'});
  equal(moves.length,0);
  world.frame.dispatchEvent(new Event('load'));
  deepEqual(moves,['https://demo.example/nadir.html?v=3#monde=-15.0000000,180.0000000']);
  const other=createExplorer(host);
  other.navigate({view:'ground'});
  other.destroy();
  other.destroy();
  other.frame.dispatchEvent(new Event('load'));
  equal(moves.length,1);
  ok(children.has(world.frame)&&!children.has(other.frame));
  throws(()=>other.navigate({}),/destroyed/);
});

test('invalid inputs never mount or corrupt the last valid destination',()=>{
  const {host,loads,moves}=fixture();
  for(const options of [{lat:Infinity},{lon:-181},{lat:NaN},{title:' '},{view:'invalid'},{url:'javascript:void(0)'}])
    throws(()=>createExplorer(host,options));
  equal(loads.length,0);
  const world=createExplorer(host,{lat:-34});
  world.frame.dispatchEvent(new Event('load'));
  throws(()=>world.navigate({lat:100}),RangeError);
  world.navigate({lon:0});
  ok(moves[0].endsWith('#monde=-34.0000000,0.0000000'));
});

test('flight destinations keep the lens position when only coordinates change',()=>{
  const {host,loads,moves}=fixture();
  const world=createExplorer(host,{view:'flight',progress:.42,lat:12,lon:24});
  world.frame.dispatchEvent(new Event('load'));
  world.navigate({lat:13});
  equal(loads.length,1);
  ok(loads[0].endsWith('#vol=12.0000000,24.0000000,0.42000000'));
  ok(moves[0].endsWith('#vol=13.0000000,24.0000000,0.42000000'));
  for(const progress of [1,0,1e-10,NaN,'0.5'])throws(()=>world.navigate({progress}),RangeError);
  equal(moves.length,1);
});

test('landing pan follows yaw and lens scale without drift during a zoom or resize',()=>{
  const lens={height:800,focal:2,clearance:800,radius:6371000,dx:20,dy:40};
  const first=panLanding({},lens);
  equal(first.x,-20);
  equal(first.z,-40);
  deepEqual(panLanding(first,{...lens,height:400,clearance:10,dx:0,dy:0}),first);
  deepEqual(panLanding(first,{...lens,dx:-40,dy:-80,clearance:400}),{x:0,z:0,up:lens.radius});
  const quarter=panLanding({},{...lens,yaw:Math.PI/2});
  ok(Math.hypot(quarter.x+40,quarter.z-20)<1e-10);
  const target=worldFrame(0,-179.99999).location(first.x,first.up,first.z);
  ok(target.lon>179.99&&target.lon<180&&target.lat>0);
  for(const height of [-1,0,Infinity,NaN])throws(()=>panLanding({},{...lens,height}),RangeError);
});
