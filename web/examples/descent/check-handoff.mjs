// Count WebGL work across real site changes on one canvas. Exercise both
// sides of the date line, the southern hemisphere and the original chart.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

await inBrowser(async(page,gpu)=>{
  console.log(gpu);
  const rows=await page.evaluate(async()=>{
    const {gl,worldFrame}=window.fixture;
    let view=window.fixture.view;
    let links=0,uploads=0;
    for(const method of ['linkProgram','texStorage3D']){
      const original=gl[method];
      gl[method]=function(...args){
        if(method==='linkProgram')links++;
        else uploads++;
        return original.apply(this,args);
      };
    }
    const rows=[];
    for(const [lat,lon] of [[0,0],[12,179.91],[-49,-20.5],[12,-179.91],[0,0]]){
      if(rows.length){
        const next=await view.travel(worldFrame(lat,lon));
        view.dispose();
        window.fixture.view=view=next;
      }
      links=uploads=0;
      view.resize(384,216);
      let ticks=0;
      for(const progress of [0,.19,.405,.5485]){
        while(view.waiting(progress)){
          if(gl.isContextLost()||++ticks>900)throw Error('Stalled at '+progress);
          await new Promise(requestAnimationFrame);
        }
        view.draw(progress);
      }
      const pixels=new Uint8Array(384*216*4);
      gl.readPixels(0,0,384,216,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.getError()||gl.isContextLost()||!pixels[3])throw Error('Missing draw');
      const signature=pixels.reduce((h,v)=>Math.imul(h^v,16777619)>>>0,2166136261);
      rows.push({lat,lon,links,uploads,ticks,signature,programs:view.gpuState().programs});
    }
    return rows;
  });
  console.table(rows);
  assert.equal(rows[0].signature,rows.at(-1).signature);
  assert.ok(new Set(rows.map(r=>r.signature)).size>=3);
  for(const row of rows.slice(1)){
    assert.equal(row.links,0,'Linked a resident terrain or forest shader again');
    assert.ok(row.uploads<rows[0].uploads,'Uploaded global volumes again');
    assert.ok(row.programs<=2*rows[0].programs,'Unbounded program retention across destinations');
  }
},{orbitalStart:true});
