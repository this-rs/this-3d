// Exercise first use at the reported portrait viewport. A seek can cross
// multiple material boundaries at once. Count real GL calls inside each
// draw separately from the work staged on intervening animation frames.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

await inBrowser(async(page,gpu)=>{
  console.log(gpu);
  assert.ok(gpu.hdr&&gpu.samples>=4);
  const rows=await page.evaluate(async()=>{
    const {view,gl}=window.fixture;
    view.resize(1067,1252);
    if(gl.drawingBufferWidth!==1067||gl.drawingBufferHeight!==1252||!gl.getContextAttributes().stencil)
      throw Error('Wrong drawing buffer or missing stencil');
    const rows=[];
    let links=0,allocations=0,staged=0;
    for(const method of ['linkProgram','texStorage2D','texStorage3D']){
      const original=gl[method];
      gl[method]=function(...args){
        if(method==='linkProgram')links++;
        else allocations++;
        return original.apply(this,args);
      };
    }
    // On ANGLE/Metal the last confirmed view was 54.85% and the
    // first missing one was 54.92%. Inspect programs actually submitted,
    // including the sky, even when Three has prelinked them all.
    const programs=new Map(),types=new Set([gl.SAMPLER_2D,gl.SAMPLER_3D,gl.SAMPLER_2D_ARRAY,gl.SAMPLER_CUBE]);
    let program,indices=0,draws=[],samplers=0;
    const use=gl.useProgram,upload=gl.bufferSubData;
    gl.useProgram=function(p){program=p;return use.apply(this,arguments);};
    gl.bufferSubData=function(target,offset,data,start=0,length){
      if(target===gl.ELEMENT_ARRAY_BUFFER)indices+=(length||data.length-start)*data.BYTES_PER_ELEMENT;
      return upload.apply(this,arguments);
    };
    for(const method of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']){
      const original=gl[method];
      gl[method]=function(...args){
        if(!programs.has(program)){
          const count=gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);
          let textures=0;
          for(let i=0;i<count;i++){
            const u=gl.getActiveUniform(program,i);
            if(types.has(u.type))textures+=u.size;
          }
          programs.set(program,{id:programs.size,textures});
        }
        const {id,textures}=programs.get(program);
        draws.push(id);
        samplers=Math.max(samplers,textures);
        return original.apply(this,args);
      };
    }
    const pixel=new Uint8Array(4);
    for(const t of [0,.176,.19,.3,.405,.535,.5485,.5492,.5485,.5492,.55,.586,.62]){
      const until=performance.now()+90000;
      let waiting;
      do{
        waiting=view.waiting(t);
        if(performance.now()>until)throw Error('Stalled at '+t+' on '+view.gpuState().preparing);
        if(!waiting)break;
        await new Promise(requestAnimationFrame);
        if(links+allocations>1)throw Error('Multiple resources on one tick at '+t);
        staged+=links+allocations;
        links=allocations=0;
      }while(waiting);
      view.draw(t,{time:t*22,weatherTime:t*22});
      // Force completion only in this test, never in the interactive player.
      gl.readPixels(533,625,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
      if(gl.isContextLost()||gl.getError()||!pixel[3])throw Error('Invalid frame at '+t);
      const {clearance,pass}=view.gpuState();
      rows.push({t,clearance,pass,draws:draws.join('/'),samplers,indices,links,allocations,staged});
      draws=[];
      staged=links=allocations=indices=samplers=0;
    }
    return rows;
  });
  console.table(rows);
  for(const row of rows){
    assert.equal(row.links,0,'Unexpected first-use shader link at '+row.t);
    assert.equal(row.allocations,0,'Unexpected first-use texture allocation at '+row.t);
  }
  const crossing=rows.filter(r=>r.t===.5485||r.t===.5492);
  assert.equal(crossing.length,4);
  assert.ok(crossing[0].clearance>2000&&crossing[1].clearance<2000);
  for(const row of crossing){
    assert.equal(row.pass,'approche');
    assert.equal(row.draws,crossing[0].draws,'First use or shader switch at 2 km');
    assert.ok(row.samplers<=12,'Contact-only samplers activated in flight');
  }
  for(const row of crossing.slice(1))
    assert.ok(row.indices<100000,'Unexpected terrain reindexing at 2 km');
  assert.ok(rows.reduce((sum,row)=>sum+row.staged,0)>=11,'The probe missed the ground textures');
},{orbitalStart:true});
