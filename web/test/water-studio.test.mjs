import test from 'node:test';
import assert from 'node:assert/strict';
import {tank, capture} from '../examples/water-studio/simulation.mjs';
import {floorFocus} from '../examples/water-studio/caustics.mjs';
import {studioScene} from '../examples/water-studio/scene.mjs';

for (const kind of ['drop','dam']) test('water studio: '+kind+' moves, keeps volume and replays after rejected steps', () => {
  const n=10, water=tank(kind,n);
  const initial=capture(water);
  assert.equal(initial.length,n**3);
  assert.ok(initial.includes(255) && initial.includes(0));
  const saved=water.checkpoint();
  const advance=()=>{
    for (let i=0;i<5;i++) {
      const before=water.checkpoint();
      assert.throws(()=>water.advance(1e6),/too many steps/);
      assert.deepEqual(water.checkpoint(),before);
      assert.ok(Math.abs(water.advance(.01).residual)<1e-14);
    }
    return water.checkpoint();
  };
  const expected=advance();
  assert.notDeepEqual(capture(water),initial);
  water.restore(saved);
  assert.deepEqual(advance(),expected);
  water.dispose();
});

test('lighting of a flat pool is uniform and recovers after a wave without writing the volume', () => {
  const n=12, size=48, focus=floorFocus(n,size);
  const flat=Uint8Array.from({length:n**3},(_,i)=>Math.floor(i/n)%n<4?255:0);
  const baseline=focus(flat).slice();
  for(let k=2;k<size-2;k++) for(let i=2;i<size-2;i++) assert.equal(baseline[i+k*size],36);
  const wave=flat.slice();
  for(let k=0;k<n;k++) wave[5+n*(4+n*k)]=255;
  const before=wave.slice();
  assert.ok(focus(wave).some(e=>e>60));
  assert.deepEqual(wave,before);
  assert.deepEqual(focus(flat),baseline);
});

test('the SceneV2 export fits the native limit and closes diagonal contacts', () => {
  const n=40, frame=new Uint8Array(n**3);
  for (let k=0;k<n;k++) for (let j=0;j<n;j++) for (let i=0;i<n;i++) {
    if (j<11 || (j===18 && i===15) || (j===19 && i===16)) frame[i+n*(j+n*k)]=255;
  }
  const before=frame.slice();
  const scene=studioScene(n,frame,{eye:[1,1,2],target:[0,.3,0],span:1.4});
  assert.deepEqual(frame,before);
  assert.ok(Buffer.byteLength(JSON.stringify(scene))<=524288);
  const {positions:p,indices:faces}=scene.nodes.find(node=>node.id==='water').mesh;
  assert.ok(faces.length>0);
  // Like the native tracer, weld the split normals of wall vertices by position.
  const key=i=>p.slice(3*i,3*i+3).join(',');
  const edges=new Set();
  for(let f=0;f<faces.length;f+=3) for(let j=0;j<3;j++) {
    const a=key(faces[f+j]), b=key(faces[f+(j+1)%3]);
    assert.notEqual(a,b);
    edges.add(a+'|'+b);
  }
  assert.equal(edges.size,faces.length);
  for(const edge of edges) assert.ok(edges.has(edge.split('|').reverse().join('|')));
});
