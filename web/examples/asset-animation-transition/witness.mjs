import {createAssetAnimator} from '../../src/asset-animation.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {mountSceneV2WithAssets} from '../../src/scene-v2.js';
import {makeBanner} from '../asset-witness/banner.mjs';

const width=480,height=300;
const canvas=document.querySelector('canvas'),status=document.querySelector('[role=status]');
const source={version:'2',
  camera:{kind:'orthographic',position:[0,0,5],target:[0,0,0],
    left:-3.2,right:3.2,bottom:-2,top:2},
  lights:[{kind:'ambient',intensity:3}],
  nodes:[{id:'blend',asset:'two-clips',position:[-1.6,-.6,0]},
    {id:'cut',asset:'two-clips',position:[1.6,-.6,0]}],
};
function failure(fn){
  try{fn();return null;}catch(error){return error.message;}
}
async function run(audit=()=>null){
  const assetCatalog=await createAssetCatalog([{id:'two-clips',bytes:makeBanner({multiClip:true}),
    sha256:'c559525c5c5d7ecf922e0e024234cfb13575ddf9ff8585dcadd663c84a49e579',
    license:'CC0-1.0',provenance:'Original synthetic two-clip banner'}]);
  const view=await mountSceneV2WithAssets(canvas,source,{assetCatalog});
  try{
    view.resize(width,height);
    const gl=canvas.getContext('webgl2');
    const attach=id=>{
      const {root,clips}=view.assets.get(id);
      const animator=createAssetAnimator(root,clips,{approvedNames:['wave','settle']});
      const tip=root.getObjectByName('Tip'),mesh=root.getObjectByName('Cloth');
      mesh.frustumCulled=false;
      return {id,root,clips,animator,tip,mesh};
    };
    const blend=attach('blend'),cut=attach('cut');
    const frame=()=>{
      view.render();
      const values=new Uint8Array(width*height*4);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,values);
      return [0,1].map(side=>{
        let red=0,amber=0,weighted=0;
        for(let y=0;y<height;y++)for(let x=side*width/2;x<(side+1)*width/2;x++){
          const i=(y*width+x)*4,r=values[i],g=values[i+1],b=values[i+2];
          if(r>160&&b<125&&r>g+15){if(g<110)red++;else amber++;weighted+=x;}
        }
        return {red,amber,centroid:weighted/(red+amber)};
      });
    };
    const poses=()=>[blend,cut].map(x=>x.tip.position.x);
    const authority=()=>[blend,cut].map(x=>view.objects.get(x.id).position.toArray());
    const heldAuthority=authority();
    const skinsIndependent=blend.mesh.skeleton!==cut.mesh.skeleton&&blend.tip!==cut.tip&&
      blend.mesh.material!==cut.mesh.material&&blend.mesh.material.map.image===cut.mesh.material.map.image;
    for(const side of [blend,cut]){side.animator.play('wave',{atTick:0});side.animator.sample(60);}
    const before={poses:poses(),frame:frame()};
    const blendAvailable=typeof blend.animator.crossfade==='function';
    if(blendAvailable)blend.animator.crossfade('settle',{atTick:60,fadeTicks:30});
    else blend.animator.play('settle',{atTick:60}); // baseline: reproduces the unblended jump on both sides
    cut.animator.play('settle',{atTick:60});cut.animator.sample(60);
    const capture=tick=>({sample:blend.animator.sample(tick),poses:poses(),frame:frame()});
    const start=capture(60),middle=capture(75),done=capture(90),scrub=capture(75);
    const denied=blendAvailable?[
      failure(()=>blend.animator.crossfade('unapproved',{atTick:100,fadeTicks:30})),
      failure(()=>blend.animator.crossfade('wave',{atTick:66,fadeTicks:8})),
      failure(()=>blend.animator.crossfade('wave',{atTick:90,fadeTicks:0})),
    ]:[];
    const afterDenied=capture(75),authorityAfter=authority();
    blend.animator.stop();cut.animator.stop();
    const rested=poses();
    view.dispose();const released=audit();
    const result={blendAvailable,skinsIndependent,before,start,middle,done,scrub,denied,afterDenied,rested,
      heldAuthority,authorityAfter,released,clips:[...assetCatalog.metadata('two-clips').clips]};
    status.textContent=JSON.stringify(result,null,2);return result;
  }finally{view.dispose();}
}
window.assetAnimationTransition={run};
if(!new URLSearchParams(location.search).has('manual'))run().catch(error=>{status.textContent=String(error);});
