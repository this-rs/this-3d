import test from 'node:test';
import {deepEqual, equal} from 'node:assert/strict';
import {watchWebGL} from './fixtures/webgl-ledger.mjs';
import {judge} from '../examples/load-budget/measure.mjs';
const ARRAY=0x8892,ELEMENT=0x8893;
function fixture(run){
  class Context {
    constructor(){this.objects=new Map();this.bound=new Map();this.elements=new Map();this.vao=null;this.calls=0;}
    create(kind){const o={};this.objects.set(o,{kind,bytes:0});return o;}
    remove(kind,o){this.calls++;if(this.objects.get(o)?.kind===kind)this.objects.delete(o);}
    createBuffer(){return this.create('buffers');} deleteBuffer(o){this.remove('buffers',o);}
    createTexture(){return this.create('textures');} deleteTexture(o){this.remove('textures',o);}
    createProgram(){return this.create('programs');} deleteProgram(o){this.remove('programs',o);}
    createVertexArray(){return this.create('vertexArrays');} deleteVertexArray(o){this.remove('vertexArrays',o);if(this.vao===o)this.vao=null;}
    bindBuffer(t,o){
      if(o&&this.objects.get(o)?.kind!=='buffers')return;
      if(t===ELEMENT)this.elements.set(this.vao,o);else this.bound.set(t,o);
    }
    bindVertexArray(o){if(!o||this.objects.get(o)?.kind==='vertexArrays')this.vao=o;}
    bufferData(t,source,usage,offset=0,length=0){
      this.calls++;const o=t===ELEMENT?this.elements.get(this.vao):this.bound.get(t), row=this.objects.get(o);
      if(!row)return 'unbound';
      const unit=source.BYTES_PER_ELEMENT??1, available=source.byteLength/unit;
      row.bytes=typeof source==='number'?source:(length||available-offset)*unit;
      return 'written';
    }
    get bytes(){return [...this.objects.values()].reduce((s,r)=>s+r.bytes,0);}
  }
  const old=globalThis.WebGL2RenderingContext;globalThis.WebGL2RenderingContext=Context;
  try{return run(watchWebGL(),()=>new Context());}finally{
    if(old===undefined)delete globalThis.WebGL2RenderingContext;else globalThis.WebGL2RenderingContext=old;
  }
}
test('duplicate or foreign deletes cannot compensate for a retained object',()=>fixture((ledger,context)=>{
  const gl=context(),other=context();
  for(const [kind,create,del] of [['buffers','createBuffer','deleteBuffer'],['textures','createTexture','deleteTexture'],['programs','createProgram','deleteProgram'],['vertexArrays','createVertexArray','deleteVertexArray']]){
    const a=gl[create](), b=gl[create]();
    gl[del](a);gl[del](a);other[del](b);
    equal(ledger.live()[kind],1);equal(gl.objects.size,1);
    const profile={name:'visual',hardware:'abstract test fixture',fixedAt:'2026-12-24',budget:{cycles:{worlds:0,left:{[kind]:0}}}};
    equal(judge({cycles:{worlds:0,left:ledger.live()}},profile).verdict,'fail');
    gl[del](b);equal(ledger.live()[kind],0);equal(gl.objects.size,0);
  }
  equal(gl.calls,12);equal(other.calls,4);
}));
test('separate contexts and VAOs keep the correct bindings and byte counts',()=>fixture((ledger,context)=>{
  const a=context(),b=context(),u=a.createBuffer(),v=b.createBuffer();
  a.bindBuffer(ARRAY,u);equal(a.bufferData(ARRAY,10,0),'written');
  b.bindBuffer(ARRAY,v);b.bufferData(ARRAY,20,0);
  a.bufferData(ARRAY,30,0);equal(ledger.live().bufferBytes,a.bytes+b.bytes);equal(ledger.live().bufferBytes,50);
  a.bindBuffer(ARRAY,v);a.bufferData(ARRAY,40,0);equal(ledger.live().bufferBytes,60);
  const x=a.createVertexArray(), y=a.createVertexArray(), e=a.createBuffer(),f=a.createBuffer(),g=a.createBuffer();
  a.bindVertexArray(x);a.bindBuffer(ELEMENT,e);a.bufferData(ELEMENT,11,0);
  a.bindVertexArray(y);a.bindBuffer(ELEMENT,f);a.bufferData(ELEMENT,22,0);
  a.bindVertexArray(null);a.bindBuffer(ELEMENT,g);a.bufferData(ELEMENT,33,0);
  a.bindVertexArray(x);a.bufferData(ELEMENT,44,0);
  a.bindVertexArray(y);a.bufferData(ELEMENT,new Uint16Array(10),0,2,3);
  equal(ledger.live().bufferBytes,a.bytes+b.bytes);equal(ledger.live().bufferBytes,143);
  const peak=ledger.peakBytes();a.deleteBuffer(e);a.deleteBuffer(e);equal(ledger.live().bufferBytes,a.bytes+b.bytes);
  equal(ledger.peakBytes(),peak);
  for(const o of [u,f,g])a.deleteBuffer(o);
  b.deleteBuffer(v);for(const q of [x,y])a.deleteVertexArray(q);
  deepEqual(ledger.live(),{buffers:0,textures:0,programs:0,vertexArrays:0,bufferBytes:0});
  a.bindBuffer(ARRAY,null);equal(a.bufferData(ARRAY,10,0),'unbound');
  equal(ledger.live().bufferBytes,0);
}));
