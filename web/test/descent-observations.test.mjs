import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {observerFrame,lunarSky} from '@this-rs/3d/lunar-sky';
import {worldFrame} from '../examples/descent/world.js';
import {seaChoices,seaKey,observingList,sightline} from '../examples/descent/observations.js';
import {openOcean} from '../src/ocean.js';

test('site coordinates and at-sea bookmarks agree with the sky and ocean',()=>{
  for(const [lat,lon] of [[-50,-75],[-45,105]]){
    const site=worldFrame(lat,lon);
    deepEqual(site.basis,observerFrame(lat,lon));
    ok(openOcean(site));
  }
  equal(openOcean(worldFrame(0,0)),false);
  for(const [key,state] of Object.entries(seaChoices))equal(seaKey(state),key);
  equal(seaKey('lake'),'auto');
});

test('the telescope uses unique identifiers and local above/below-horizon directions',()=>{
  const basis=observerFrame(-50,-75),sky=lunarSky(16,5.25,basis);
  const list=observingList(16,5.25,basis);
  equal(new Set(list.map(body=>body.id)).size,list.length);
  equal(list.filter(body=>body.radius).length,7);
  const target=name=>sightline(name,16,5.25,basis,sky);
  deepEqual(target('lune'),sky.moon);
  ok(target('Sirius')[1]>.79);
  ok(target('polaris')[1]<0);
  deepEqual(target('vénus'),target('venus'));
  equal(target('unknown'),null);
});
