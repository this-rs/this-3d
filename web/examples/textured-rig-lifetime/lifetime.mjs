import {AmbientLight,Color,Mesh,MeshPhysicalMaterial,OrthographicCamera,PlaneGeometry,Scene,WebGLRenderer} from 'three';
import {createAssetAnimator} from '../../src/asset-animation.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {buildSceneV2WithAssets} from '../../src/scene-v2.js';
import {makeBanner} from '../asset-witness/banner.mjs';
import {checker} from './checker.mjs';

const approval={
  'checker-rig':'ace999b35e7e2fbb619e0959c9506f5867d01aa7750b670bef09a5e163c77ef7',
  'broken-rig':'d228563036ec90a93e2979a45068d3c299fb8f032f76e94cf752dc632b9b35ee',
};
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const entry=(id,bytes)=>({id,sha256:approval[id],bytes,license:'CC0-1.0',provenance:'Original synthetic checker rig fixture'});

function observeDecode(){
  const create=URL.createObjectURL,revoke=URL.revokeObjectURL,decode=globalThis.createImageBitmap;
  const live=new Set(),images=[];
  let created=0,revoked=0,decodeRejected=0;
  URL.createObjectURL=function(value){
    const url=create.call(URL,value);live.add(url);created++;return url;
  };
  URL.revokeObjectURL=function(url){
    revoke.call(URL,url);
    if(live.delete(url))revoked++;
  };
  if(typeof decode==='function')globalThis.createImageBitmap=async function(...args){
    try{
      const image=await decode.apply(globalThis,args);
      images.push(image);
      return image;
    }catch(error){decodeRejected++;throw error;}
  };
  return {
    snapshot:()=>({created,revoked,live:live.size,decodeRejected}),
    // References are retained just long enough to observe explicit close(),
    // then released. This is not a garbage-collection or heap measurement.
    takeImages(expected){
      const recorded=images.splice(0,images.length);
      return {observed:recorded.length,closed:recorded.filter(image=>image.width===0&&image.height===0).length,
        status:recorded.length===expected?'observed':recorded.length?'incomplete':'not-observable'};
    },
    restore(){
      URL.createObjectURL=create;URL.revokeObjectURL=revoke;
      if(typeof decode==='function')globalThis.createImageBitmap=decode;
      for(const url of live)revoke.call(URL,url);
      live.clear();images.length=0;
    },
  };
}

function pixels(gl){
  const values=new Uint8Array(canvas.width*canvas.height*4);
  gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,values);
  let red=0,amber=0,weightedX=0;
  for(let i=0;i<values.length;i+=4){
    const r=values[i],g=values[i+1],b=values[i+2];
    if(r>160&&b<125&&r>g+15){
      if(g<110)red++;
      else amber++;
      weightedX+=(i/4)%canvas.width;
    }
  }
  return {red,amber,centroid:weightedX/(red+amber)};
}

async function run({rigs=12,cycles=8}={}){
  if(!Number.isInteger(rigs)||rigs<4||rigs>24||!Number.isInteger(cycles)||cycles<2||cycles>12)
    throw new TypeError('Expected 4–24 rigs and 2–12 cycles');
  const columns=Math.ceil(Math.sqrt(1.5*rigs)),rows=Math.ceil(rigs/columns),size=[640,420];
  const halfY=Math.max(2.15*rows,2.2*columns/(size[0]/size[1]))/2+1;
  const halfX=halfY*size[0]/size[1];
  const camera=new OrthographicCamera(-halfX,halfX,halfY,-halfY,.1,30);
  camera.position.set(0,0,7);camera.lookAt(0,0,0);
  const scene=new Scene();scene.background=new Color('#182638');
  // Warm Three's shared physical-material resources before measuring the
  // baseline (for example its renderer-owned BRDF lookup texture).
  const backdrop=new Mesh(new PlaneGeometry(halfX*2,halfY*2),new MeshPhysicalMaterial({color:'#293e57'}));
  backdrop.position.z=-.2;scene.add(backdrop,new AmbientLight(0xffffff,3));
  const observer=observeDecode();
  let renderer;
  try{
    renderer=new WebGLRenderer({canvas,antialias:false});renderer.setSize(...size,false);
    const gl=renderer.getContext();
    const debug=gl.getExtension('WEBGL_debug_renderer_info');
    const rendererName=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):null;
    const source={version:'2',lights:[],nodes:Array.from({length:rigs},(_,i)=>({
      id:'rig-'+i,asset:'checker-rig',position:[(i%columns-(columns-1)/2)*2.2,
        (Math.floor(i/columns)-(rows-1)/2)*2.15-.7,0],
    }))};
    const draw=()=>{
      renderer.render(scene,camera);
      const {geometries,textures}=renderer.info.memory,{calls,triangles}=renderer.info.render;
      return {geometries,textures,calls,triangles};
    };
    const catalogRig=entry('checker-rig',makeBanner({imageBytes:checker()}));
    const baseline=draw(),batches=[];
    const ticks=Array.from({length:31},(_,i)=>i*4);
    for(let i=0;i<cycles;i++){
      status.textContent=`Batch ${i+1}/${cycles}: admitting and animating ${rigs} rigs…`;
      const before=observer.snapshot();
      const assetCatalog=await createAssetCatalog([catalogRig]);
      const built=await buildSceneV2WithAssets(source,{assetCatalog});
      scene.add(built.scene);
      const batch={frames:[],poses:[],live:null,resourceCountDrift:0,assetNodes:built.assets.size,
        disposed:{geometry:0,material:0,map:0,boneTexture:0}};
      const bound=[];
      const count=(object,key)=>object.addEventListener('dispose',()=>batch.disposed[key]++);
      try{
        for(const [id,{root,clips}] of built.assets){
          const mesh=root.getObjectByName('Cloth'),tip=root.getObjectByName('Tip');
          if(!mesh?.isSkinnedMesh||!tip?.isBone||!mesh.skeleton.bones.includes(tip))throw new Error('Missing genuine rig');
          if(mesh.material.map?.image?.width!==128||mesh.material.map.image.height!==128)throw new Error('Checker was not decoded');
          const animator=createAssetAnimator(root,clips,{approvedNames:['wave']});
          // Give each instance its own clock and mutable skeleton. All come
          // to rest by tick 120; at tick 60 their sampled positions differ.
          const index=Number(id.slice(4));
          animator.play('wave',{atTick:0,speed:1+index/rigs});
          count(mesh.geometry,'geometry');count(mesh.material,'material');count(mesh.material.map,'map');
          mesh.frustumCulled=false;
          bound.push({mesh,tip,animator});
        }
        for(const tick of ticks){
          await nextFrame();
          for(const {animator} of bound)animator.sample(tick);
          const resources=draw();
          if(tick===0){
            batch.live=resources;
            for(const {mesh} of bound){
              if(!mesh.skeleton.boneTexture?.isTexture)throw new Error('Bone texture was not used for skinning');
              count(mesh.skeleton.boneTexture,'boneTexture');
            }
          }else if(Object.keys(resources).some(key=>resources[key]!==batch.live[key]))batch.resourceCountDrift++;
          if(tick%60===0){
            batch.poses.push(bound.map(({tip})=>tip.position.x));
            batch.frames.push(pixels(gl));
          }
        }
      }finally{
        for(const {animator} of bound)animator.stop();
        scene.remove(built.scene);
        built.dispose();built.dispose();
      }
      await nextFrame();
      batch.after=draw();
      batch.bitmaps=observer.takeImages(rigs);
      const urls=observer.snapshot();
      batch.blobs={created:urls.created-before.created,revoked:urls.revoked-before.revoked,live:urls.live};
      batches.push(batch);
    }

    // One valid asset decodes successfully before the next image fails.
    // The failed build never renders, but should still release its prior load.
    const rejectedBefore=observer.snapshot();
    const rejectedCatalog=await createAssetCatalog([catalogRig,entry('broken-rig',makeBanner({brokenImage:true}))]);
    let failure;
    try{
      const unexpected=await buildSceneV2WithAssets({version:'2',nodes:[
        {id:'ok',asset:'checker-rig'},{id:'fail',asset:'broken-rig'},
      ]},{assetCatalog:rejectedCatalog});
      unexpected.dispose();
      failure='unexpected success';
    }catch(error){failure=String(error.message);}
    const rejectedAfter=observer.snapshot();
    const rejected={failure,after:draw(),bitmaps:observer.takeImages(1),
      blobs:{created:rejectedAfter.created-rejectedBefore.created,
        revoked:rejectedAfter.revoked-rejectedBefore.revoked,live:rejectedAfter.live},
      decodeRejections:rejectedAfter.decodeRejected-rejectedBefore.decodeRejected,
    };
    const result={renderer:rendererName,rigs,cycles,animationFrames:ticks.length*cycles,
      baseline,batches,rejected,gpuBytes:null,jsHeapBytes:null};
    status.textContent=JSON.stringify(result,null,2);
    return result;
  }finally{
    backdrop.geometry.dispose();backdrop.material.dispose();renderer?.dispose();observer.restore();
  }
}

window.texturedRigLifetime={prepareModules:()=>import('../../src/asset-three.js'),run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
