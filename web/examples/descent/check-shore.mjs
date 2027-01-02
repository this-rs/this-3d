// Replay the last confirmed and first missing frames on ANGLE/Metal.
// Follow the same programs to ground level so moving a handoff lower
// without reducing the sampler pressure cannot fix the regression.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

await inBrowser(async(page,gpu)=>{
  console.log(gpu);
  assert.ok(gpu.hdr&&gpu.samples>=4);
  const rows=await page.evaluate(async()=>{
    const {view,gl,crossing}=window.fixture;
    view.resize(1920,1012);
    if(gl.drawingBufferWidth!==1920||gl.drawingBufferHeight!==1012||!gl.getContextAttributes().stencil)
      throw Error('Wrong drawing buffer or missing stencil');
    const programs=new Map(),used=new Set(),use=gl.useProgram;
    let active=gl.getParameter(gl.CURRENT_PROGRAM);
    gl.useProgram=function(p){active=p;return use.apply(this,arguments);};
    for(const method of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']){
      const draw=gl[method];
      gl[method]=function(){
        used.add(active);
        return draw.apply(this,arguments);
      };
    }
    // Inspect only programs submitted for a draw, after readback. A
    // prelinked program need not have run on the reported frame.
    const types=new Set([gl.SAMPLER_2D,gl.SAMPLER_3D,gl.SAMPLER_2D_ARRAY,gl.SAMPLER_CUBE]);
    function inspect(program){
      const shader=gl.getAttachedShaders(program).find(s=>gl.getShaderParameter(s,gl.SHADER_TYPE)===gl.FRAGMENT_SHADER);
      const kind=gl.getShaderSource(shader).match(/^#define (LITTORAL|LAKE)\b/m)?.[1];
      if(!kind)return;
      const count=gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);
      let samplers=0;
      for(let i=0;i<count;i++){
        const u=gl.getActiveUniform(program,i);
        if(types.has(u.type))samplers+=u.size;
      }
      if(!programs.has(program))programs.set(program,programs.size);
      const layer=gl.getUniformLocation(program,'traceSwimmer');
      return {kind,samplers,id:programs.get(program),refracts:!!(layer&&gl.getUniform(program,layer))};
    }
    let links=0;
    const link=gl.linkProgram;
    gl.linkProgram=function(...args){links++;return link.apply(this,args);};
    const pixel=new Uint8Array(4),rows=[];
    for(const t of [.8561,.8568,.93,1,'swim','wade']){
      const swim=t==='swim',wade=t==='wade';
      if(swim||wade)view.resize(640,360);
      const progress=swim||wade?1:t;
      // The #vol route enters third person before landing.
      // On this steep bank the radial elevation exceeds tangent height
      // by 93 cm. At waist depth the dry edge still needs its receiver.
      // The former 128 m chord placed the shore over deep water at
      // x=1475.15. Keep that regression probe as well as the waist test
      // on the refined shore, on the same transect and with the same view.
      if(wade&&!(view.groundAt(1475.15,-3120)<-30))throw Error('Coarse shore chord returned');
      const look=wade?{x:1492.8065,z:-3120,yaw:-1.354,pitch:-.42,thirdPerson:true,moving:true,distance:1.75}:
        swim?crossing(12.5).look:{...view.spawn,time:t*22,weatherTime:t*22,thirdPerson:true,footContact:t===1};
      const until=performance.now()+90000;
      while(view.waiting(progress,progress,look)){
        if(gl.isContextLost()||performance.now()>until)throw Error('Preparation failed at '+t);
        links=0;
        await new Promise(requestAnimationFrame);
        if(links>1)throw Error('Multiple simultaneous links at '+t);
      }
      used.clear();
      links=0;
      const {calls,triangles,swimming,wet,depth}=view.draw(progress,look);
      if(swim&&!swimming)throw Error('Missing swimmer');
      if(wade&&(!wet||swimming||depth<.90||depth>1.05))throw Error('Missing wading contact at depth '+depth);
      if(wade){
        // Just left of the waist, the old dry receiver covered the
        // water with dark soil. Sample the water, not the avatar.
        const patch=new Uint8Array(30*22*4);
        gl.readPixels(240,150,30,22,gl.RGBA,gl.UNSIGNED_BYTE,patch);
        let blue=0;
        for(let i=0;i<patch.length;i+=4)blue+=patch[i+2]-patch[i];
        if(blue/(30*22)<11)throw Error('Dry bank covers the wading surface');
      }
      gl.readPixels(gl.drawingBufferWidth/2,gl.drawingBufferHeight/2,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
      if(gl.isContextLost()||gl.getError()||!pixel[3]||!calls||!triangles)throw Error('Invalid frame at '+t);
      const {clearance,height,pass,mirror,effects,firstDraw}=view.gpuState();
      const water=[...used].map(inspect).filter(Boolean);
      rows.push({t,clearance,height,pass,mirror,effects,calls,water,links,firstDraw});
    }
    return rows;
  });
  console.table(rows.map(({water,...row})=>({...row,water:water.map(p=>p.kind+' '+p.samplers).join(', ')})));
  assert.ok(rows[0].clearance>8&&rows[1].clearance<8);
  assert.ok(Math.abs(rows[0].height-7.56)<.01&&Math.abs(rows[1].height-7.46)<.01);
  assert.deepEqual(rows[1].water,rows[0].water,'Shore programs changed at the camera handoff');
  assert.ok(rows[0].mirror&&rows[1].mirror);
  assert.ok(rows[0].firstDraw?.includes('miroir'));
  assert.equal(rows[1].firstDraw,undefined,'Unexpected new pipeline at the 8 m handoff');
  for(const row of rows)assert.equal(row.links,0,'Unexpected first-use link at '+row.t);
  for(const row of rows){
    const active=row.t==='swim'||row.t==='wade';
    assert.equal(row.effects,active,'Unexpected contact state at '+row.t);
    assert.equal(row.water.some(p=>p.refracts),active,'Unexpected refraction state at '+row.t);
    assert.ok(row.water.some(p=>p.kind==='LITTORAL'&&p.samplers>0),'Missing shoreline draw at '+row.t);
    // One of them is what the trees look like from the sun.
    for(const p of row.water)
      assert.ok(p.samplers<=(active?15:11),p.kind+' exceeded the sampler budget at '+row.t);
  }
},{orbitalStart:true});
