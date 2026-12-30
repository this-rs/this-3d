// Sweep the sun around the same shoot, holding view, exposure and coverage
// fixed. This is a material test, independent of terrain and camera paths.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';

const gpu=process.argv.includes('--gpu');
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--disable-dev-shm-usage',...gpu?['--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader']]});
try{
  const page=await browser.newPage({offline:true});
  const errors=[];
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const bundle=buildSync({stdin:{resolveDir:import.meta.dirname,contents:`
    import * as THREE from 'three';
    import {foliageGLSL,foliageAtlas} from './foliage.js';
    import {twigAtlas} from './twigs.js';
    import {loadWood} from './wood.js';
    window.fixture=loadWood().then(wood=>
      ({THREE,foliageGLSL,atlases:{thickets:foliageAtlas({}),trees:twigAtlas({},wood)}}));`},write:false,bundle:true,
    define:{__NADIR_WOOD__:JSON.stringify(readFileSync(new URL('./materials/wood.bin',import.meta.url),'base64'))}});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.evaluate(async()=>{window.fixture=await window.fixture;});
  const measure=name=>page.evaluate(name=>{
    const {THREE:T,foliageGLSL,atlases}=window.fixture,atlas=atlases[name];
    const renderer=new T.WebGLRenderer({alpha:true,premultipliedAlpha:false});
    const {width:w,height:h,data,depth}=atlas.image;
    renderer.setSize(w,h);
    const gl=renderer.getContext();
    const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
    camera.position.z=3;
    const sun=new T.Vector3(),layer={value:0};
    const material=new T.ShaderMaterial({
      uniforms:{foliar:{value:atlas},sun:{value:sun},layer},
      vertexShader:`
        varying vec3 shootRay;
        varying vec2 st;
        void main(){
          st=uv;shootRay=position-cameraPosition;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:foliageGLSL+`
        varying vec2 st;
        uniform vec3 sun;
        uniform float layer;
        void main(){
          vec4 f=texture(foliar,vec3(st,layer));
          float broad=${name==='thickets'?'1.':'layer==1.?1.:0.'};
          gl_FragColor=vec4(leafLight(f,st,vec3(.11,.18,.07),sun,.84,broad,f.a),f.a);
        }`,
    });
    const mesh=new T.Mesh(new T.PlaneGeometry(2,2),material);
    function draw(z){
      sun.set(0,.15,z).normalize();
      renderer.render(mesh,camera);
      const rgba=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      if(gl.getError()||gl.isContextLost())throw Error('Foliage readback failed');
      return rgba;
    }
    const result=[];
    for(let i=0;i<depth;i++){
      layer.value=i;
      const front=draw(1),back=draw(-1);
      const green=[0,0,0,0],count=[0,0,0,0];
      let delta=0;
      for(let j=0;j<front.length;j+=4){
        if(front[j+3]!==back[j+3])throw Error('Lighting changed coverage');
        if(back[j+3]<245)continue;
        const tissue=data[i*front.length+j+2]/255;
        const part=tissue<.11?0:tissue<.3?1:tissue<.68?2:3;
        count[part]++;
        green[part]+=back[j+1];
        delta+=Math.abs(front[j+1]-back[j+1]);
      }
      result.push({count,green:green.map((v,k)=>v/count[k]),delta:delta/(w*h)});
    }
    return result;
  },name);
  // Broadleaf, willow, spruce, beech and pine.
  const measurements=[...await measure('thickets'),...await measure('trees')];
  assert.deepEqual(errors,[]);
  for(const {count,green,delta} of measurements){
    assert.ok(count[0]>250&&count[2]>250);
    // By covered texel: a pine leaves most of its picture empty.
    assert.ok(delta*448*768>8*count.reduce((a,b)=>a+b));
    // From wood over the veins and the blade to what is young. The needles
    // of a conifer are nearly of one age, and the veins of a beech are as
    // pale as its blade.
    const seen=green.filter((_,k)=>count[k]>500);
    assert.ok(seen.every((g,k)=>!k||g>seen[k-1]),seen.join(' '));
  }
  assert.ok(measurements[3].green[2]>measurements[4].green[2]);
  console.table(measurements.map(({green,delta})=>({green:green.map(Math.round).join(' / '),delta})));
}finally{await browser.close();}
