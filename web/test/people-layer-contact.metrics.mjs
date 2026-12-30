// node test/people-layer-contact.metrics.mjs /path/to/exports > interactions.csv
// Read the actual skinned meshes and live cloth corrections, without rasterisation.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {PerspectiveCamera} from 'three';
import {createPeopleLead} from '../presentation/people-lead.js';
import {createPasserby} from '../presentation/people-scene.js';

Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
const camera=new PerspectiveCamera(35,1,.05,30);
camera.position.set(-.35,1.66,1);
const read=name=>readFileSync(join(process.argv[2],name));
const wasm=new WebAssembly.Module(read('people-live.wasm'));
const mm=x=>+(1000*x).toFixed(6);
console.log('fiche;geste;piece_A;piece_B;matiere_A;matiere_B;marge_mm;avant;apres;max_avant_mm;max_apres_mm;somme_avant_mm;somme_apres_mm;sommets;tests');
for(const file of ['lead','scene','variante/scene','extra/muscle/scene','extra/age/scene','extra/forte/scene']){
  const bytes=read(file+'.glb'),anatomy={wasm,data:read(file+'.anatomy.bin'),contacts:true};
  const actor=file==='lead'?await createPeopleLead(bytes,{anatomy}):
    await createPasserby(bytes,createHash('sha256').update(bytes).digest('hex'),{anatomy});
  try{
    const layers=actor.contacts,pairs=layers.pairs;
    assert.ok(layers.length>=2);
    assert.equal(pairs.length,layers.length*(layers.length-1)/2);
    for(const [pose,options] of Object.entries({
      repos:{},poing:{elbow:.6,fingers:1,squeeze:1},bras:{reach:1,elbow:.75},
      flexion:{squat:1,twist:.5},retour:{}
    })){
      actor.update(camera,800,0,undefined,false,options);
      for(const pair of pairs){
        const {a,b,materialA,materialB,gapM,before,after,maxBeforeM,maxAfterM,sumBeforeM,sumAfterM,vertices,tests}=pair;
        assert.equal(layers[a].material,materialA);
        assert.equal(layers[b].material,materialB);
        assert.ok([gapM,maxBeforeM,maxAfterM,sumBeforeM,sumAfterM].every(x=>Number.isFinite(x)&&x>=0));
        console.log([file,pose,a,b,materialA,materialB,mm(gapM),before,after,mm(maxBeforeM),mm(maxAfterM),
          mm(sumBeforeM),mm(sumAfterM),vertices,tests].join(';'));
      }
    }
  }finally{actor.dispose();}
}
