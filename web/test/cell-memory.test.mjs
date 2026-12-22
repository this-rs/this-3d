// Memory in bytes: what the streams say of it is what the process takes, and
// it does not grow with the way that was gone.
import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(new URL('../support/cell-memory.mjs',import.meta.url));

for(const cells of [16,32,64])test('what 441 tiles of ground and 841 of a view take is what they say, '+cells+' cells across',t=>{
  const {visits,left}=JSON.parse(execFileSync(process.execPath,['--expose-gc',script,JSON.stringify({cells})],{encoding:'utf8',timeout:120_000}));
  const known=4*441*((cells+1)**2+(cells+3)**2);
  for(const {tiles,told,taken,grown} of visits){
    deepEqual(tiles,[441,841]);
    // The arrays, to a hundredth: the heights as the world keeps them, the vertices as Three does, and a few lists of triangles.
    const arrays=taken.arrays-known-told.gpu;
    ok(arrays>=0&&arrays<.02*taken.arrays+40000,'arrays: '+arrays+' more than told');
    // Everything, with the objects around them and the engine's memory: told within a tenth or so, whatever the garbage collector did last.
    const whole=taken.arrays+taken.heap+taken.engine, share=(told.ground+told.view)/whole;
    ok(share>.85&&share<1.17,'told '+(told.ground+told.view)+' of '+whole);
    // Ten countries later the engine has not asked for more than a few pages.
    ok(grown<=.1*taken.engine+3*65536,'the engine grew by '+grown);
  }
  equal(new Set(visits.map(({told})=>JSON.stringify(told))).size,1);
  equal(Math.max(...visits.map(({taken})=>taken.arrays)),Math.min(...visits.map(({taken})=>taken.arrays)),'arrays do not pile up');
  ok(Math.abs(left.arrays)<65536,'left behind: '+left.arrays);
  t.diagnostic(JSON.stringify(visits.at(-1)));
});
