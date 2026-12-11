import {AmbientLight,Color,DirectionalLight,OrthographicCamera,Scene,WebGLRenderer} from 'three';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {createAssetLod} from '../../src/asset-lod.js';
import {buildSceneV2WithAssets} from '../../src/scene-v2.js';
import {families,marker} from './models.mjs';
import {collectGpuPass,elapsedTimer} from './gpu-timer.mjs';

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
  return {samples:values.length,p50:at(.5),p95:at(.95)};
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

async function run({instances=96,warmFrames=8,frames=24,gpuTiming=false}={}){
  int(instances,32,192);int(warmFrames,2,24);int(frames,4,96);
  if(instances%4)throw new TypeError('Use a multiple of four instances for equal representation');
  const originals=[],models=new Map(),assets=[],entries=[];
  const startingHeap=heap(),loadingStarted=performance.now();
  let renderer;
  try{
    for(const family of families)for(const level of ['detail','lite']){
      const id=family.id+'-'+level;
      const {bytes,draws,triangles}=marker(family,level);
      originals.push({id,bytes,sha256:digests[id],license:'CC0-1.0',provenance:'Original synthetic profile asset'});
      models.set(id,{draws,triangles});
    }
    const assetCatalog=await createAssetCatalog(originals);
    const columns=Math.ceil(Math.sqrt(instances*1.5)),rows=Math.ceil(instances/columns);
    const halfHeight=Math.max(columns*spacing/(width/height),rows*spacing)/2+2;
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
    const loadMs=Number((performance.now()-loadingStarted).toFixed(3));
    renderer=new WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});
    renderer.setPixelRatio(1);renderer.setSize(width,height,false);
    const gl=renderer.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
    const residentGeometry=countGeometryBuffers(entries.flatMap(e=>Object.values(e.roots)));
    // Keep the all-detail and mixed views resident for both passes. Only
    // visibility changes, so no claimed memory savings from hiding a model.
    const profiles={};
    const order=['all-detail','mixed','mixed','all-detail'];
    function select(mode){
      const mixed=mode==='mixed',visible=[];
      let expectedCalls=0,expectedTriangles=0,liteInstances=0;
      for(const {lod,node,roots} of entries){
        const id=lod.sample(mixed?camera.position.distanceTo(node.position):0).id;
        const {draws,triangles}=models.get(id);
        expectedCalls+=draws;expectedTriangles+=triangles;
        liteInstances+=Number(id.endsWith('-lite'));visible.push(roots[id]);
      }
      return {visible,expected:{calls:expectedCalls,triangles:expectedTriangles},liteInstances};
    }
    const draw=()=>renderer.render(scene,camera);
    async function warm(){
      for(let i=0;i<warmFrames;i++){await nextFrame();draw();}
    }
    for(const mode of order){
      const {expected,liteInstances,visible}=select(mode);
      const current=profiles[mode]??={expected,liteInstances,
        activeGeometry:countGeometryBuffers(visible),renderCounts:[],cpu:[],raf:[],gpu:[],
      };
      status.textContent=`Profiling ${mode} (${instances} models)…`;
      await warm();
      let previous;
      for(let i=0;i<frames;i++){
        const frameTime=await nextFrame();
        if(previous!==undefined)current.raf.push(frameTime-previous);
        previous=frameTime;
        const start=performance.now();
        renderer.render(scene,camera);
        current.cpu.push(performance.now()-start);
        const {calls,triangles}=renderer.info.render;
        current.renderCounts.push({calls,triangles});
      }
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
        const {nanoseconds,...report}=await collectGpuPass(gl,timer.ext,draw,nextFrame,{frames});
        profiles[mode].gpu.push(...nanoseconds.map(ns=>ns/1e6));
        gpuReport.passes.push({mode,...report,samples:nanoseconds.length});
      }
      gpuReport.status=gpuReport.passes.every(p=>p.status==='measured')?'measured':
        gpuReport.passes.some(p=>p.samples>0)?'partial':'unavailable';
    }
    const result={
      workload:{instances,variants:models.size,families:families.map(f=>f.id),decodedInstances:2*instances,
        shards:assets.length,width,height,pixelRatio:1,antialias:false,shadows:false,textures:false,skinning:false,
        warmFrames,framesPerPass:frames,order,threshold,hysteresis},
      memory:{catalogGlbBytes:originals.reduce((n,r)=>n+r.bytes.byteLength,0),residentGeometry,
        jsHeapBefore:startingHeap,jsHeapAfter:heap(),gpuBytes:null},
      loadMs,renderer:rendererName,gpuTiming:gpuReport,
      profiles:Object.fromEntries(Object.entries(profiles).map(([name,{cpu,raf,gpu,...data}])=>[name,
        {...data,observed:data.renderCounts[0],cpuSubmissionMs:summarize(cpu),rafIntervalMs:summarize(raf),
          gpuElapsedMs:gpu.length?summarize(gpu):null}])),
    };
    status.textContent=JSON.stringify(result,(name,value)=>name==='renderCounts'?undefined:value,2);
    return result;
  }finally{
    for(const entry of entries)entry.lod.dispose();
    for(const built of assets)built.dispose();
    renderer?.dispose();
  }
}

window.loadedGlbProfile={prepareModules:()=>import('../../src/asset-three.js'),run};
const pageOptions=new URLSearchParams(location.search);
if(!pageOptions.has('manual'))run({gpuTiming:pageOptions.get('gpu')==='1'}).catch(error=>{status.textContent=String(error);});
