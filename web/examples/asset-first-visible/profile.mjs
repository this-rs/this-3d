import {AmbientLight,Color,DirectionalLight,OrthographicCamera,Scene,WebGLRenderer} from 'three';
import {buildSceneV2WithAssets} from '../../src/scene-v2.js';
import {admitFixture,profileCeilings,sampleFixture} from './fixture.mjs';

const width=720,height=400;
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const ms=value=>Number(value.toFixed(3));

// The region is inside cloth-0, above the static rows and below the small
// banners. It is measured in framebuffer pixels, not browser screenshots.
const probe={x:97,y:213,width:35,height:84};
function checkerPixels(gl){
  const values=new Uint8Array(probe.width*probe.height*4);
  gl.readPixels(probe.x,probe.y,probe.width,probe.height,gl.RGBA,gl.UNSIGNED_BYTE,values);
  let red=0,amber=0;
  for(let i=0;i<values.length;i+=4){
    const r=values[i],g=values[i+1],b=values[i+2];
    if(r>160&&b<125){
      if(g<110)red++;
      else if(g>150&&r>=g-10)amber++;
    }
  }
  return {red,amber};
}
function sceneResources(built){
  const buffers=new Set();
  let skinnedMeshes=0,staticMeshes=0;
  built.scene.traverse(mesh=>{
    if(!mesh.isMesh)return;
    if(mesh.isSkinnedMesh)skinnedMeshes++;
    else staticMeshes++;
    for(const a of [mesh.geometry.index,...Object.values(mesh.geometry.attributes)])if(a)
      buffers.add((a.array??a.data.array).buffer);
  });
  const rig=built.assets.get('cloth-0').root.getObjectByName('Cloth');
  return {skinnedMeshes,staticMeshes,geometryBuffers:buffers.size,
    cpuGeometryBytes:[...buffers].reduce((n,b)=>n+b.byteLength,0),
    controlGeometryId:rig.geometry.uuid,controlTextureId:rig.material.map.uuid};
}
async function run(observe=()=>null){
  const fixtureStart=performance.now();
  const fixture=sampleFixture();
  const fixtureMs=ms(performance.now()-fixtureStart);
  const admitStart=performance.now();
  const {assetCatalog,workload}=await admitFixture(fixture);
  const admissionMs=ms(performance.now()-admitStart);
  const renderer=new WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});
  const gl=renderer.getContext();
  const target=new Scene();target.background=new Color('#121e2c');
  const camera=new OrthographicCamera(-11,11,4,-4,.1,30);
  camera.position.set(0,0,10);camera.lookAt(0,0,0);
  target.add(new AmbientLight(0xffffff,2.1));
  const key=new DirectionalLight(0xffffff,2.2);key.position.set(3,8,7);target.add(key);
  renderer.setSize(width,height,false);
  const debug=gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
  const draw=()=>{
    renderer.render(target,camera);
    const {geometries,textures}=renderer.info.memory,{calls,triangles}=renderer.info.render;
    return {geometries,textures,calls,triangles};
  };
  try{
    const passes=[];
    for(const kind of ['cold','reload']){
      status.textContent=`Profiling ${kind} load…`;
      const baseline=draw(),blank=checkerPixels(gl);
      const before=observe();
      const start=performance.now();
      const built=await buildSceneV2WithAssets(fixture.source,{assetCatalog});
      const builtAt=performance.now();
      target.add(built.scene);
      let visible;
      try{
        for(let attempt=1;attempt<=4;attempt++){
          await nextFrame();
          const frameStart=performance.now(),render=draw();
          const submitted=performance.now(),pixels=checkerPixels(gl);
          const confirmed=performance.now();
          if(pixels.red>50&&pixels.amber>50){
            visible={attempt,render,pixels,decodeAndBuildMs:ms(builtAt-start),
              waitFromBuildMs:ms(frameStart-builtAt),drawSubmissionMs:ms(submitted-frameStart),
              pixelReadbackMs:ms(confirmed-submitted),firstVisibleMs:ms(confirmed-start)};
            break;
          }
        }
        if(!visible)throw new Error('No checker pixels in the first four render attempts');
        const resources=sceneResources(built);
        if(resources.cpuGeometryBytes>profileCeilings.cpuGeometryBytes)
          throw new RangeError('Fixture CPU geometry array ceiling exceeded');
        const rig=built.assets.get('cloth-0').root;
        rig.visible=false;draw();
        const withoutProbeCloth=checkerPixels(gl);
        rig.visible=true;
        passes.push({kind,...visible,resources,blank,withoutProbeCloth,baseline,before,afterVisible:observe()});
      }finally{target.remove(built.scene);built.dispose();}
      const pass=passes.at(-1);
      pass.after=draw();pass.afterBlank=checkerPixels(gl);pass.afterDispose=observe();
    }
    const result={renderer:rendererName,width,height,probe,ceiling:profileCeilings,workload,fixtureMs,admissionMs,passes};
    status.textContent=JSON.stringify(result,null,2);
    return result;
  }finally{renderer.dispose();}
}
window.assetFirstVisible={prepareModules:()=>import('../../src/asset-three.js'),run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
