import {deepEqual,equal} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {inspectLocalGlb} from '@this-rs/3d/assets';
import {makeProfileRig,rigProfile} from '../examples/loaded-glb-profile/rig.mjs';
test('the original textured cloth stays pinned and within the approved GLB profile',()=>{
  const bytes=makeProfileRig(),stats=inspectLocalGlb(bytes);
  equal(createHash('sha256').update(bytes).digest('hex'),'0a53c33a03b845f325b05e84e63ac31bc858d47001d3bed793820f2c842a74ea');
  equal(stats.vertices,3185);equal(stats.triangles,6144);equal(stats.texturePixels,16384);
  deepEqual(stats.clips,[rigProfile.clip]);
});
