import {createOpticsRenderer} from '../../src/optics.js';

let renderer;
self.onmessage=async({data:{wasm,scene,width,height,options,guides}})=>{
  try {
    renderer??=await createOpticsRenderer(wasm);
    const rgba=renderer.render(scene,width,height,options);
    const out={rgba};
    if(guides){
      const {color,depth,motion,ids}=renderer.guides();
      Object.assign(out,{color,depth,motion,ids});
    }
    self.postMessage(out,Object.values(out).map(v=>v.buffer));
  } catch(error) {
    self.postMessage({error:error.message});
  }
};
