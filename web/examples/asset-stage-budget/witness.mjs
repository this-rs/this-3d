import {AmbientLight,Color,DirectionalLight,OrthographicCamera,Scene,WebGLRenderer} from 'three';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {buildSceneV2WithAssets} from '../../src/scene-v2.js';
import {sampleFixture} from '../asset-first-visible/fixture.mjs';
import {makeBanner} from '../asset-witness/banner.mjs';
import {createStaging} from './staging.mjs';

const width=720,height=400;
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const ceiling={decodedBytes:2_650_000,cpuGeometryBytes:2_650_000};
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const sourceOf=nodes=>({version:'2',lights:[],nodes});

function meshBytes(views){
  const buffers=new Set();
  for(const view of views)view.scene.traverse(mesh=>{
    if(!mesh.isMesh)return;
    for(const a of [mesh.geometry.index,...Object.values(mesh.geometry.attributes)])if(a)
      buffers.add((a.array??a.data.array).buffer);
  });
  return [...buffers].reduce((n,b)=>n+b.byteLength,0);
}

async function run(observe=()=>null){
  const fixture=sampleFixture();
  const fault={id:'fault-banner',bytes:makeBanner({brokenImage:true}),
    sha256:'d228563036ec90a93e2979a45068d3c299fb8f032f76e94cf752dc632b9b35ee',
    license:'CC0-1.0',provenance:'Original synthetic banner with an invalid PNG payload'};
  const assetCatalog=await createAssetCatalog([...fixture.records,fault]);
  const normal=fixture.source.nodes;
  const candidate=normal.map(node=>node.id==='cloth-0'?{...node,position:[9.25,0,0]}:node);
  const excessive=[...candidate,{id:'extra-cloth',asset:'wave-cloth',position:[-9,0,0]}];
  const malformed=[...candidate,{id:'bad-image',asset:fault.id,position:[5,0,0]}];
  const estimate=nodes=>nodes.reduce((sum,node)=>sum+assetCatalog.metadata(node.asset).decodedBytes,0);
  const renderer=new WebGLRenderer({canvas,antialias:false});renderer.setSize(width,height,false);
  const gl=renderer.getContext();
  const debug=gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
  const scene=new Scene();scene.background=new Color('#121e2c');
  const camera=new OrthographicCamera(-11,11,4,-4,.1,30);
  camera.position.set(0,0,10);camera.lookAt(0,0,0);
  scene.add(new AmbientLight(0xffffff,2.1));
  const key=new DirectionalLight(0xffffff,2.2);key.position.set(3,8,7);scene.add(key);
  function warmPixels(x){
    const values=new Uint8Array(35*84*4);
    gl.readPixels(x,213,35,84,gl.RGBA,gl.UNSIGNED_BYTE,values);
    let warm=0;
    for(let i=0;i<values.length;i+=4)if(values[i]>160&&values[i+2]<125&&
      (values[i+1]<110||(values[i+1]>150&&values[i]>=values[i+1]-10)))warm++;
    return warm;
  }
  function frame(){
    renderer.render(scene,camera);
    const {calls,triangles}=renderer.info.render,{geometries,textures}=renderer.info.memory;
    return {calls,triangles,geometries,textures,pixels:{old:warmPixels(97),candidate:warmPixels(646)}};
  }
  let stager,current,commitFrame;
  try{
    current=await buildSceneV2WithAssets(sourceOf(normal),{assetCatalog});scene.add(current.scene);
    const attempts=[];
    stager=createStaging({
      initial:{view:current,declaredBytes:estimate(normal)},ceiling,estimate,measure:meshBytes,
      async load(nodes){
        // Draw the same old scene with the reservation held, before the
        // detached target starts decoding; it never receives the renderer.
        attempts.push({state:stager.read(),frame:frame()});
        return buildSceneV2WithAssets(sourceOf(nodes),{assetCatalog});
      },
      replace(old,next){
        scene.remove(old.scene);scene.add(next.scene);
        try{
          const visible=frame();
          if(visible.pixels.candidate<=100||visible.pixels.old!==0)
            throw new Error('Candidate checker not visible during handover');
          commitFrame=visible;current=next;
        }catch(error){scene.remove(next.scene);scene.add(old.scene);frame();throw error;}
      },
    });
    const objectId=()=>current.assets.get('cloth-0').root.uuid;
    function snapshot(){
      return {state:stager.read(),frame:frame(),object:objectId(),images:observe(),cpuGeometryBytes:meshBytes([current])};
    }
    await nextFrame();
    const before=snapshot();
    async function denied(nodes){
      try{await stager.prepare(nodes);}
      catch(error){return {error:String(error.message),attempts:attempts.length,...snapshot()};}
      throw new Error('Unexpected successful admission');
    }
    const over=await denied(excessive);
    const failed=await denied(malformed);
    const staged=await stager.prepare(candidate);
    await nextFrame();
    const detached=snapshot(); // Reads real old pixels while both graphs are resident.
    const committed=stager.commit();
    await nextFrame();
    const after=snapshot();
    scene.remove(current.scene);
    stager.close();
    const end={state:stager.read(),frame:frame(),images:observe()};
    const result={renderer:rendererName,ceiling,charges:{normal:estimate(normal),candidate:estimate(candidate),
      excessive:estimate(excessive),malformed:estimate(malformed)},attempts,before,over,failed,staged,detached,committed,commitFrame,after,end};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{try{stager?.close();}finally{renderer.dispose();}}
}

window.assetStageBudget={prepareModules:()=>import('../../src/asset-three.js'),run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
