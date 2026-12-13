// Compare an authored quad with an equivalent explicit plane in the real WebGL shader.
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {strict as assert} from 'node:assert';
import {fileURLToPath} from 'node:url';
const {outputFiles}=await build({stdin:{resolveDir:fileURLToPath(new URL('..',import.meta.url)),contents:`
import {mountGpuOptics} from './src/optics-gpu.js';
import {buildSceneV2} from './src/scene-v2.js';
import {captureOpticsScene} from './src/optics-three-scene.js';
import {Quaternion,Vector3} from 'three';
window.compare=()=>{
 const q=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),.43);
 const explicit=q.clone().multiply(new Quaternion(Math.SQRT1_2,0,0,Math.SQRT1_2));
 const source={version:'2',camera:{position:[0,0,5],target:[0,0,0]},
    lights:[{kind:'ambient',intensity:3}], materials:[{id:'m',emissive:'#ff4400',emissiveIntensity:2}],
    nodes:[{id:'panel',primitive:{kind:'quad',width:1.6,height:2.4},material:'m',
    quaternion:q.toArray(),scale:[1.6,.6,3]}]};
 const plane=structuredClone(source);
 Object.assign(plane.nodes[0],{primitive:{kind:'plane',width:1.6,depth:2.4},quaternion:explicit.toArray(),scale:[1.6,3,.6]});
 const canvas=document.createElement('canvas'), gpu=mountGpuOptics(canvas);
 const built=buildSceneV2(source);
 try {
 const view=captureOpticsScene(built,source);
 const draw=doc=>{gpu.render(doc,160,120);return gpu.readPixels();};
 const a=draw(view), b=draw(plane);
 const wrong=structuredClone(plane);wrong.nodes[0].scale=source.nodes[0].scale;
 const c=draw(wrong);
 const diff=(a,b)=>a.reduce((n,k,i)=>n+(k!==b[i]),0);
 return {same:diff(a,b),wrong:diff(a,c),foreground:a.filter((v,i)=>i%4===0&&v>150).length};
 }finally{built.dispose();gpu.dispose();}
};`},write:false,bundle:true,platform:'browser',format:'iife'});
const b=await chromium.launch({...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
 const p=await b.newPage();
 await p.addScriptTag({content:outputFiles[0].text});
 const r=await p.evaluate(()=>window.compare());
 assert.equal(r.same,0); assert.ok(r.wrong>1000); assert.ok(r.foreground>500&&r.foreground<8000);
 console.log(b.version(),r);
}finally{await b.close();}
