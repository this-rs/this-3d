import {AmbientLight,Color,DirectionalLight,OrthographicCamera,Scene,WebGLRenderer} from 'three';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {createAssetAnimator} from '../../src/asset-animation.js';
import {createAssetLod} from '../../src/asset-lod.js';
import {buildSceneV2WithAssets} from '../../src/scene-v2.js';
import {families,marker} from './models.mjs';
import {collectGpuPass,elapsedTimer} from './gpu-timer.mjs';
import {makeProfileRig,rigProfile} from './rig.mjs';

const digests={
  'capsule-detail':'7388279e27ce4c607628de9c37db500e2fef9835ca8efad78303315ed91d0231',
  'capsule-lite':'f33886fa45d23d9aed65f25ebc74428b47dfd3b1f8c2b33e67fe288d770ca36a',
  'spire-detail':'28767de767f9edddcb5dd19418dbc238be6ebe55f7d642e5f633d0d7e6936951',
  'spire-lite':'42086a7787e272666be2e819bdfa02da2c00ef9d68f00a99bc951fadea87af00',
  'reactor-detail':'389647ace6af9fb631ab5720521fa67fa3690fc9f0a4ca8d8185709402ad85d6',
  'reactor-lite':'33663c3b67f655ed0966833610b94743c35d5e4f184e76f21b7e4c8850ccce20',
  'stone-detail':'f5aff9e4de1ec9cc19be72ef24f5f59dfddb6eda3c5d5a9d9e60d2b43b23b6a7',
  'stone-lite':'fb32e7e12f6004dda12417d21e9910fbb3d0b97474094f73541b90b53f0a2a3d',
};
const rigDigest='0a53c33a03b845f325b05e84e63ac31bc858d47001d3bed793820f2c842a74ea';
const width=960,height=640,spacing=2.8,threshold=27,hysteresis=.5;
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const heap=()=>{
  const value=performance.memory?.usedJSHeapSize;
  return Number.isFinite(value)&&value>0?value:null;
};
const summarize=values=>{
  const sorted=[...values].sort((a,b)=>a-b);
  const at=p=>Number(sorted[Math.max(0,Math.ceil(p*sorted.length)-1)].toFixed(3));
  return {samples:values.length,p50:at(.5),p95:at(.95),p99:at(.99),max:at(1)};
};
function countGeometryBuffers(roots){
  const buffers=new Set();
  for(const root of roots)root.traverse(o=>{
    if(!o.isMesh)return;
    const {index,attributes}=o.geometry;
    if(index)buffers.add(index.array.buffer);
    for(const a of Object.values(attributes))buffers.add((a.array??a.data.array).buffer);
  });
  return {buffers:buffers.size,bytes:[...buffers].reduce((n,b)=>n+b.byteLength,0)};
}
function int(value,low,high){
  if(!Number.isInteger(value)||value<low||value>high)throw new TypeError('Profile parameter out of bounds');
  return value;
}

// Capture an untimed visual receipt: compare the red/amber texture mask
// with all static content fixed and only the rig joints changing.
function verifyRigPixels(gl,prepare,draw){
  function capture(tick){
    prepare(tick);draw();
    const pixels=new Uint8Array(width*height*4),kinds=new Uint8Array(width*height);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    let red=0,amber=0;
    for(let i=0;i<kinds.length;i++){
      const r=pixels[i*4],g=pixels[i*4+1],b=pixels[i*4+2];
      if(r<=160||b>=125||r<=g+15)continue;
      if(g<110){kinds[i]=1;red++;}
      else{kinds[i]=2;amber++;}
    }
    return {kinds,red,amber};
  }
  const {kinds:rest,...restPixels}=capture(0),{kinds:wave,...wavePixels}=capture(30);
  let changed=0;
  for(let i=0;i<rest.length;i++)changed+=Number(rest[i]!==wave[i]);
  return {rest:restPixels,wave:wavePixels,changed};
}

async function run({instances=96,rigs=0,warmFrames=8,frames=24,gpuTiming=false,pixelProbe=false}={}){
  int(instances,32,192);int(warmFrames,2,24);int(frames,4,96);
  if(rigs!==0)int(rigs,4,24);
  if(instances%4)throw new TypeError('Use a multiple of four instances for equal representation');
  const originals=[],models=new Map(),assets=[],entries=[],rigEntries=[];
  const startingHeap=heap(),loadingStarted=performance.now();
  let renderer;
  try{
    for(const family of families)for(const level of ['detail','lite']){
      const id=family.id+'-'+level;
      const {bytes,draws,triangles}=marker(family,level);
      originals.push({id,bytes,sha256:digests[id],license:'CC0-1.0',provenance:'Original synthetic profile asset'});
      models.set(id,{draws,triangles});
    }
    if(rigs)originals.push({id:rigProfile.id,bytes:makeProfileRig(),sha256:rigDigest,license:'CC0-1.0',
      provenance:'Original synthetic weighted cloth and checker image'});
    const assetCatalog=await createAssetCatalog(originals);
    const columns=Math.ceil(Math.sqrt(instances*1.5)),rows=Math.ceil(instances/columns);
    const rigColumns=Math.min(12,rigs),rigRows=rigs?Math.ceil(rigs/rigColumns):0;
    const halfHeight=Math.max(columns*spacing/(width/height),(rows+rigRows)*spacing,
      rigColumns*2/(width/height))/2+2;
    const camera=new OrthographicCamera(-halfHeight*width/height,halfHeight*width/height,halfHeight,-halfHeight,.1,120);
    camera.position.set(0,20,20);camera.lookAt(0,0,0);
    const scene=new Scene();scene.background=new Color('#17202c');
    scene.add(new AmbientLight(0xffffff,1.3));
    const key=new DirectionalLight(0xffffff,2.4);key.position.set(7,12,4);scene.add(key);
    // Keep each public SceneV2 build within its 32-asset instance budget.
    // The host composes each shard into a single view, not a higher scene limit.
    for(let start=0;start<instances;start+=16){
      const declarations=[];
      for(let i=start;i<Math.min(start+16,instances);i++){
        const family=families[i%families.length].id,x=(i%columns-(columns-1)/2)*spacing;
        const z=(Math.floor(i/columns)-(rows-1)/2)*spacing;
        declarations.push({id:'m-'+i,asset:family+'-detail',position:[x,0,z]},{id:'a-'+i,asset:family+'-lite'});
      }
      const built=await buildSceneV2WithAssets({version:'2',nodes:declarations},{assetCatalog});
      assets.push(built);
      for(let i=start;i<Math.min(start+16,instances);i++){
        const family=families[i%families.length].id,node=built.objects.get('m-'+i);
        const detail=built.assets.get('m-'+i).root,lite=built.assets.get('a-'+i).root;
        scene.add(node);node.add(lite);
        const lod=createAssetLod(node,[{id:family+'-detail',node:detail,from:0},{id:family+'-lite',node:lite,from:threshold}],
          {hysteresis});
        entries.push({lod,node,roots:{[family+'-detail']:detail,[family+'-lite']:lite}});
      }
    }
    const staticShards=assets.length;
    if(rigs){
      const built=await buildSceneV2WithAssets({version:'2',nodes:Array.from({length:rigs},(_,i)=>({
        id:'rig-'+i,asset:rigProfile.id,
        position:[(i%rigColumns-(rigColumns-1)/2)*2,0,(rows+1)*spacing/2+Math.floor(i/rigColumns)*2],
      }))},{assetCatalog});
      assets.push(built);
      for(const [id,{root,clips}] of built.assets){
        const mesh=root.getObjectByName('Cloth');
        if(!mesh?.isSkinnedMesh||mesh.skeleton.bones.length!==rigProfile.joints||
           mesh.geometry.attributes.position.count!==rigProfile.vertices||
           mesh.geometry.index?.count!==rigProfile.triangles*3||
           mesh.material.map?.image?.width!==rigProfile.textureSide||
           mesh.material.map.image.height!==rigProfile.textureSide)
          throw new Error('Decoded textured rig profile differs from approved shape');
        // Animated cloth can leave its bind-position bounds during a wave.
        mesh.frustumCulled=false;
        const animator=createAssetAnimator(root,clips,{approvedNames:[rigProfile.clip]});
        animator.play(rigProfile.clip,{atTick:0,loop:true,speed:1+Number(id.slice(4))/rigs*.3});
        scene.add(built.objects.get(id));
        rigEntries.push({root,animator});
      }
    }
    const loadMs=Number((performance.now()-loadingStarted).toFixed(3));
    renderer=new WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});
    renderer.setPixelRatio(1);renderer.setSize(width,height,false);
    const gl=renderer.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
    const rigRoots=rigEntries.map(r=>r.root);
    const residentGeometry=countGeometryBuffers([...entries.flatMap(e=>Object.values(e.roots)),...rigRoots]);
    // Keep the all-detail and mixed views resident for both passes. Only
    // visibility changes, so no claimed memory savings from hiding a model.
    const profiles={};
    const order=['all-detail','mixed','mixed','all-detail'];
    function select(mode){
      const mixed=mode==='mixed',visible=[...rigRoots];
      let expectedCalls=rigs,expectedTriangles=rigs*rigProfile.triangles,liteInstances=0;
      for(const {lod,node,roots} of entries){
        const id=lod.sample(mixed?camera.position.distanceTo(node.position):0).id;
        const {draws,triangles}=models.get(id);
        expectedCalls+=draws;expectedTriangles+=triangles;
        liteInstances+=Number(id.endsWith('-lite'));visible.push(roots[id]);
      }
      return {visible,expected:{calls:expectedCalls,triangles:expectedTriangles},liteInstances};
    }
    const draw=()=>renderer.render(scene,camera);
    const prepare=tick=>{for(const {animator} of rigEntries)animator.sample(tick);};
    select('all-detail');
    const rigPixels=rigs?verifyRigPixels(gl,prepare,draw):null;
    async function warm(){
      for(let i=0;i<warmFrames;i++){await nextFrame();prepare(i*4);draw();}
    }
    const timings=()=>({renderCounts:[],cpu:[],rigCpu:[],raf:[],gpu:[]});
    async function measure(current){
      await warm();
      let previous;
      for(let i=0;i<frames;i++){
        const frameTime=await nextFrame();
        if(previous!==undefined)current.raf.push(frameTime-previous);
        previous=frameTime;
        if(rigs){
          const poseStart=performance.now();
          prepare((warmFrames+i)*4);
          current.rigCpu.push(performance.now()-poseStart);
        }
        const start=performance.now();
        draw();
        current.cpu.push(performance.now()-start);
        const {calls,triangles}=renderer.info.render;
        current.renderCounts.push({calls,triangles});
      }
    }
    for(const mode of order){
      const {expected,liteInstances,visible}=select(mode);
      const current=profiles[mode]??={expected,liteInstances,activeGeometry:countGeometryBuffers(visible),...timings()};
      status.textContent=`Profiling ${mode} (${instances} models)…`;
      await measure(current);
    }
    const timer=gpuTiming?elapsedTimer(gl):{ext:null,counterBits:null};
    const gpuReport={status:gpuTiming?'unsupported':'not-requested',counterBits:timer.counterBits,
      method:timer.ext?'EXT_disjoint_timer_query_webgl2/TIME_ELAPSED_EXT':null,passes:[]};
    if(timer.ext){
      // Measure a separate ABBA series. Enabling timer queries can affect
      // command submission, so GPU passes never enter the CPU/rAF summaries.
      for(const mode of order){
        select(mode);
        status.textContent=`Reading WebGL timer: ${mode} (${instances} models)…`;
        await warm();
        const {nanoseconds,...report}=await collectGpuPass(gl,timer.ext,draw,nextFrame,{frames,prepare:i=>prepare((warmFrames+i)*4)});
        profiles[mode].gpu.push(...nanoseconds.map(ns=>ns/1e6));
        gpuReport.passes.push({mode,...report,samples:nanoseconds.length});
      }
      gpuReport.status=gpuReport.passes.every(p=>p.status==='measured')?'measured':
        gpuReport.passes.some(p=>p.samples>0)?'partial':'unavailable';
    }
    const reportTimings=({cpu,rigCpu,raf,gpu,...data})=>({...data,observed:data.renderCounts[0],
      cpuSubmissionMs:summarize(cpu),rafIntervalMs:summarize(raf),rigSamplingMs:rigCpu.length?summarize(rigCpu):null,
      gpuElapsedMs:gpu.length?summarize(gpu):null});
    let pixelDensity=null;
    if(pixelProbe){
      const {expected}=select('all-detail');
      const ratioOrder=[1,2,2,1],series={},gpuPasses=[];
      // Only backing-buffer density changes; viewport, camera, selected meshes,
      // material programs and rig tick sequence are identical in both arms.
      function setRatio(ratio){
        renderer.setPixelRatio(ratio);
        const dimensions={width:gl.drawingBufferWidth,height:gl.drawingBufferHeight};
        return {ratio,...dimensions,pixels:dimensions.width*dimensions.height};
      }
      for(const ratio of ratioOrder){
        const buffer=setRatio(ratio);
        const current=series[ratio]??={buffer,...timings()};
        status.textContent=`Profiling backing buffer ×${ratio}…`;
        await measure(current);
      }
      if(timer.ext){
        for(const ratio of ratioOrder){
          setRatio(ratio);
          await warm();
          const {nanoseconds,...report}=await collectGpuPass(gl,timer.ext,draw,nextFrame,{frames,prepare:i=>prepare((warmFrames+i)*4)});
          series[ratio].gpu.push(...nanoseconds.map(ns=>ns/1e6));
          gpuPasses.push({ratio,...report,samples:nanoseconds.length});
        }
      }
      const gpuStatus=!timer.ext?gpuReport.status:
        gpuPasses.every(p=>p.status==='measured')?'measured':
        gpuPasses.some(p=>p.samples>0)?'partial':'unavailable';
      pixelDensity={expected,order:ratioOrder,gpuStatus,gpuPasses,series:Object.fromEntries(
        Object.entries(series).map(([ratio,data])=>[ratio,reportTimings(data)]))};
    }
    const result={
      workload:{instances,rigs,variants:models.size+Number(rigs>0),families:families.map(f=>f.id),decodedInstances:2*instances+rigs,
        staticShards,rigShards:Number(rigs>0),shards:assets.length,width,height,pixelRatio:1,antialias:false,
        shadows:false,textures:rigs>0,skinning:rigs>0,rigProfile:rigs?rigProfile:null,
        warmFrames,framesPerPass:frames,order,threshold,hysteresis},
      memory:{catalogGlbBytes:originals.reduce((n,r)=>n+r.bytes.byteLength,0),residentGeometry,
        rigGeometry:countGeometryBuffers(rigRoots),decodedRigTexturePixels:rigs*rigProfile.textureSide**2,
        jsHeapBefore:startingHeap,jsHeapAfter:heap(),gpuBytes:null},
      loadMs,renderer:rendererName,gpuTiming:gpuReport,rigPixels,pixelDensity,
      profiles:Object.fromEntries(Object.entries(profiles).map(([name,data])=>[name,reportTimings(data)])),
    };
    status.textContent=JSON.stringify(result,(name,value)=>name==='renderCounts'?undefined:value,2);
    return result;
  }finally{
    for(const entry of entries)entry.lod.dispose();
    for(const {animator} of rigEntries)animator.stop();
    for(const built of assets)built.dispose();
    renderer?.dispose();
  }
}

window.loadedGlbProfile={prepareModules:()=>import('../../src/asset-three.js'),run};
const pageOptions=new URLSearchParams(location.search);
if(!pageOptions.has('manual'))run({gpuTiming:pageOptions.get('gpu')==='1',pixelProbe:pageOptions.get('pixels')==='1',rigs:Number(pageOptions.get('rigs')??0)}).catch(error=>{status.textContent=String(error);});
