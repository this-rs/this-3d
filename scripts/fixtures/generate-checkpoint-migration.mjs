// Usage: node scripts/fixtures/generate-checkpoint-migration.mjs <825e5d9> <c1ac415> <5fa44e1> <44fee1c>
// Arguments are clean historical checkout directories, with web npm ci run.
// The script verifies their exact revisions and fingerprints before use.
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
const dirs=process.argv.slice(2).map(dir=>resolve(dir));
if(dirs.length!==4)throw new Error('Provide four historical checkout directories');
const load=(dir,path)=>import(pathToFileURL(resolve(dir,path)).href);
const source={format:'this.world/1',scene:{version:'2',nodes:[
{id:'plate',position:[0,5,0],primitive:{kind:'box',width:.02,height:4,depth:4}},
{id:'shot',position:[-1.5,5,0],primitive:{kind:'sphere',radius:.05}},
{id:'pilot',position:[2,0,2],primitive:{kind:'capsule',radius:.35,halfHeight:.22}}
]},simulation:{gravity:[0,0,0],bodies:[
{id:'plate',mode:'dynamic',density:20000,shape:{kind:'box',halfExtents:[.01,2,2]}},
{id:'shot',mode:'dynamic',velocity:[25,0,0],shape:{kind:'sphere',radius:.05}}
],actors:[{id:'pilot'}]}};
const refs=[[dirs[0],'825e5d98675d2355158ae6db18d1e118df4faeeb'],[dirs[1],'c1ac415dd744f048db17ebbc0d0a5ea6ee938dc0'],[dirs[2],'5fa44e15f8387ae6ce28ee5dfcadb4643d83c220'],[dirs[3],'44fee1c339e2963d02903ebf88b568bf6f545392']];
function encode(s){return JSON.parse(JSON.stringify(s,(_,v)=>v instanceof Uint8Array?{base64:Buffer.from(v).toString('base64')}:v instanceof Float64Array?{f64:Array.from(v)}:v))}
const fixtures=[];
for(const [dir,revision] of refs){
 if(execFileSync('git',['rev-parse','HEAD'],{cwd:dir,encoding:'utf8'}).trim()!==revision)
   throw new Error('Historical revision mismatch: '+dir);
 execFileSync(process.execPath,['scripts/checkpoint-producer.mjs','--check'],{cwd:dir});
 const {createWorld}=await load(dir,'web/src/world.js');
 const w=await createWorld(source);
 for(let i=0;i<2;i++)w.step();
 const snapshot=encode(w.checkpoint()), poses=['plate','shot','pilot'].map(id=>[id,w.pose(id)]);
 const trace=[];for(let i=0;i<6;i++){w.step();trace.push(w.pose('shot').position[0])}
 console.log(revision,snapshot.physics.producer,poses,trace);
 fixtures.push({revision,snapshot,poses,trace});w.dispose();
}
const options={bodyMass:2,fluidMass:3,dragCoefficient:2,initialBodyVelocity:2};
const {createReciprocalDrag1D}=await load(dirs[0],'web/src/reciprocal-drag.js');
const drag=await createReciprocalDrag1D(options);
for(let i=0;i<4;i++)drag.step(i);
const reciprocal={options,snapshot:encode(drag.checkpoint()),state:drag.state()};drag.dispose();
const waterOptions={cellWidth:.2,bodyMass:2,density:1000,initialBodyVelocity:2,depth:Array(21).fill(1)};
const {createSpatialWaterExchange1D}=await load(dirs[0],'web/src/spatial-water-exchange.js');
const water=await createSpatialWaterExchange1D(waterOptions);
for(let i=0;i<4;i++)await water.step(i,.125);
const spatial={options:waterOptions,snapshot:encode(water.checkpoint()),state:encode(water.state())};water.dispose();
writeFileSync(new URL('../../web/test/fixtures/checkpoint-migration.json',import.meta.url),JSON.stringify({source,fixtures,reciprocal,spatial})+'\n');

// The legacy lab imports the local @this-rs/3d package, so run lab npm ci in
// the pinned checkout too. Do not copy a current producer into this fixture.
const {createSimulation}=await load(dirs[0],'lab/src/simulation.js');
const {SCENES}=await load(dirs[0],'lab/src/scenes.js');
const scene=SCENES.find(s=>s.id==='contourner-u');
const simulation=await createSimulation(scene);
for(let i=0;i<4;i++)simulation.act({tick:i});
writeFileSync(new URL('../../lab/test/checkpoint-legacy-fixture.json',import.meta.url),
  JSON.stringify({revision:refs[0][1],scene,checkpoint:simulation.checkpoint(),observation:simulation.observe()})+'\n');
simulation.dispose();

// Pure numeric owners and the 2-D composite have independent state codecs.
const grid={nx:5,nz:5,dx:.2,dz:.2,depth:Array(25).fill(1)};
const support={mass:10000,stiffness:100,damping:10,initialVelocity:.05};
const cases=[
 ['shallow-water','createShallowWater1D',{cellWidth:.2,depth:[1,1.1,1,1,1]},'advance'],
 ['shallow-water-2d','createShallowWater2D',{...grid,depth:grid.depth.map((v,i)=>i===12?1.1:v)},'advance'],
 ['hydrostatic-plate','createHydrostaticPlate1D',{cellWidth:.2,density:1000,depth:[1,1,1,1,1],plate:{...support,cell:2}},'step'],
 ['hydrostatic-plate-2d','createHydrostaticPlate2D',{...grid,density:1000,plate:{...support,footprint:[.2,.2,.4,.4]}},'step'],
 ['hydrostatic-plate-pair-2d','createHydrostaticPlatePair2D',{...grid,density:1000,plates:[{...support,footprint:[.2,.2,.4,.4]},{...support,footprint:[.6,.6,.8,.8]}]},'step'],
 ['spatial-water-exchange-2d','createSpatialWaterExchange2D',{...grid,density:1000,bodyMass:2,initialBodyVelocity:[.1,0]},'step'],
];
const numeric=[];
for(const [module,factory,options,method] of cases){
 const model=await (await load(dirs[0],'web/src/'+module+'.js'))[factory](options);
 for(let i=0;i<2;i++)await model[method](method==='advance'?.01:i,...(module==='spatial-water-exchange-2d'?[[.01,0]]:[]));
 numeric.push({module,factory,options,method,snapshot:encode(model.checkpoint()),state:encode(model.state())});
 model.dispose?.();
}
writeFileSync(new URL('../../web/test/fixtures/checkpoint-numeric-legacy.json',import.meta.url),
 JSON.stringify({revision:refs[0][1],cases:numeric})+'\n');
