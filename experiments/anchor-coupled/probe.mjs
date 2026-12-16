import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createCoupledWorld} from '../../web/src/coupled-world.js';

const asset = name => readFile(new URL('../../web/build/'+name,import.meta.url));
const kernel = (await WebAssembly.instantiate(await asset('anchor-coupled-fixture.wasm'))).instance.exports;
const field = await asset('field.wasm');
const format = 'this.coupled/1';
const source = {format, world:{format:'this.world/1',
  scene:{version:'2',nodes:[{id:'ball',position:[.5,.5,.5],primitive:{kind:'sphere',radius:.1}}]},
  simulation:{gravity:[0,0,0], bodies:[{id:'ball',mode:'dynamic',shape:{kind:'sphere',radius:.1}}]}},
  field:{size:[2,1,1],origin:[0,0,0],spacing:1,diffusion:[0,0],rates:[0,0],sources:[{id:'ball',perSecond:[60,120]}]}};

async function paired() {
  const w = await createCoupledWorld(source,{wasm:field});
  let locked = false;
  const snapshot = (left,right) => Object.freeze({
    tick:w.tick, balances:Object.freeze([left,right]), field:Object.freeze([...w.values()]),
    position:Object.freeze(w.pose('ball').position),
  });
  let committed = snapshot(80,20);
  return {
    read:()=>committed,
    step(input) {
      if(locked) throw Error('paired step in progress');
      locked=true;
      try {
        const {observedAt,amount,wrench} = input;
        if(!Number.isInteger(observedAt) || observedAt !== committed.tick ||
           !Number.isInteger(amount) || Math.abs(amount)>100) throw Error('invalid or stale transfer');
        const pack = BigInt.asUintN(64,kernel.stage_two(committed.tick,observedAt,...committed.balances,amount));
        if(pack===(1n<<64n)-1n) throw Error('transfer ledger refused');
        const next = [Number(pack>>32n),Number(pack&0xffffffffn)];
        const receipt = w.step([], {wrenches:wrench===undefined ? [] : [wrench]});
        committed = snapshot(...next);
        return receipt;
      } finally {locked=false;}
    },
    debug:()=>w.checkpoint(),
    dispose:()=>w.dispose(),
  };
}

test('real Rust WASM and Rapier: snapshots only publish matching accepted epochs', async t=>{
  const c=await paired(); t.after(()=>c.dispose());
  const before=c.read(), debug0=c.debug();
  let inside;
  throws(()=>c.step({observedAt:0,amount:30,get wrench(){
    inside=c.read();
    throws(()=>c.step({observedAt:0,amount:1}),/in progress/);
    return {body:'ball',atTick:1,force:[10,0,0]};
  }}),/stale body wrench/);
  equal(inside,before); equal(c.read(),before);
  deepEqual(c.debug(),debug0);
  throws(()=>c.step({observedAt:1,amount:30}),/stale transfer/);
  throws(()=>c.step({observedAt:0,amount:81}),/ledger refused/);
  deepEqual(c.debug(),debug0);
  const out=c.step({observedAt:0,amount:30,get wrench(){
    equal(c.read(),before);
    return {body:'ball',atTick:0,force:[10,0,0]};
  }});
  equal(out.tick,1); equal(out.wrenches.length,1);
  const after=c.read();
  deepEqual(after.balances,[50,50]);
  deepEqual(after.field,[1,0,2,0]);
  equal(after.tick,1);
  ok(after.position[0]>before.position[0]);
  deepEqual(before.balances,[80,20]); equal(before.tick,0);
  throws(()=>c.step({observedAt:0,amount:30}),/stale transfer/);
  equal(c.read(),after); equal(c.debug().world.physics.tick,1);
  const reverse=c.step({observedAt:1,amount:-30});
  equal(reverse.tick,2); deepEqual(c.read().balances,[80,20]);
});
