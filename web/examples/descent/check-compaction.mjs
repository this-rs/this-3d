// Follow a real mixed-phase shower across two site handoffs. Terrain
// contact and the post-storm refill use the same path as live play.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

await inBrowser(async(page,gpu)=>{
  const report=await page.evaluate(async()=>{
    const fixture=window.fixture;
    const {snowWalk,beach,worldFrame}=fixture;
    let view=fixture.view;
    const start=463950;
    view.resize(480,270);
    const untouched=view.draw(1,{weatherTime:start,fallTime:1.5,footContact:false});
    if(untouched.footprints||!untouched.compactedCells)throw Error('Expected only hail before the walk');
    const p=snowWalk(view,beach);
    const frame=dt=>{
      const {footprints,compactedCells,cover,hail,snow}=view.draw(1,{...p,yaw:Math.PI,pitch:-.93,
        weatherTime:start+dt,fallTime:2.6+dt});
      return {footprints,compactedCells,cover,hail,snow};
    };
    const first=frame(0),saved=view.tracks.snapshot();
    // The first volley landed at spawn, before the walker took five
    // metres of steps. Probe a new pit inside the moving contact chart,
    // separated laterally from both soles.
    let x,z,before=0;
    for(let i=0;i<saved.hail.length;i+=3){
      const u=(saved.hail[i]+.5)*12/1024,v=(saved.hail[i+1]+.5)*12/1024;
      if(Math.abs(u-p.x)<.65||Math.hypot(u-p.x,v-p.z)>3)continue;
      const d=view.walkHeight(u,v)-view.groundAt(u,v);
      if(d>before){before=d;x=u;z=v;}
    }
    if(!before)throw Error('Missing local impact relief');
    for(const site of [worldFrame(0,0),worldFrame(-49,-20.5)]){
      const next=await view.travel(site);
      view.dispose();
      fixture.view=view=next;
      view.resize(480,270);
      if(site.home&&(view.tracks.count||view.tracks.compactedCells))throw Error('Contaminated another site');
    }
    // A site swap starts a new contact stream. Read the stored state
    // before allowing another hailstone to reach the receiver.
    view.tracks.update(p.x,p.z);
    const restored=view.walkHeight(x,z)-view.groundAt(x,z);
    const same=view.tracks.count===first.footprints&&view.tracks.compactedCells===first.compactedCells;
    return {first,before,restored,same,second:frame(120),later:frame(600),last:frame(1800)};
  });
  const {first,before,restored,same,second,later,last}=report;
  console.log(gpu.driver,report);
  assert.ok(first.footprints>=8&&first.compactedCells>0&&first.hail>0&&first.snow>0);
  assert.ok(before>0&&same);
  assert.equal(restored,before);
  assert.ok(second.compactedCells<first.compactedCells&&second.snow>0&&second.hail===0);
  assert.ok(second.cover>0&&later.cover>second.cover&&last.cover>later.cover);
  assert.equal(later.compactedCells,0);
  assert.ok(later.footprints>0&&last.footprints<first.footprints);
},{lat:-49,lon:-20.5,solarHour:12.8,solarDay:355});
