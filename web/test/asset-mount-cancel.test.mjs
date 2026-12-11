import test from 'node:test';
import {rejects} from 'node:assert/strict';
import {buildSceneV2WithAssets,mountSceneV2WithAssets} from '@this-rs/3d/scene-v2';

test('a pre-aborted asset build/mount rejects with the request reason before touching its inputs',async()=>{
  const controller=new AbortController(),reason=new Error('Requester canceled');
  controller.abort(reason);
  const options={signal:controller.signal};
  await rejects(buildSceneV2WithAssets(null,options),error=>error===reason);
  await rejects(mountSceneV2WithAssets(null,null,options),error=>error===reason);
});

test('abort before asynchronous build handoff also rejects an inline scene',async()=>{
  const controller=new AbortController(),reason=new Error('Requester canceled');
  const pending=buildSceneV2WithAssets({version:'2',nodes:[{id:'one',primitive:{kind:'box'}}]},
    {signal:controller.signal});
  controller.abort(reason);
  await rejects(pending,error=>error===reason);
});

test('after build fulfillment, abort does not dispose the handed-off scene',async()=>{
  const controller=new AbortController();
  const built=await buildSceneV2WithAssets({version:'2',nodes:[{id:'one',primitive:{kind:'box'}}]},
    {signal:controller.signal});
  try{
    controller.abort();
    if(!built.objects.get('one')?.isMesh)throw new Error('fulfilled scene was disposed');
  }finally{built.dispose();}
});
