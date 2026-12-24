// What the engine makes in the memory of the physics backend and what it gives back, counted by the registry that the glue of the
// backend tells of each object. `counted`: the backend is evaluated before the engine, by a page that watches everything, so that
// all of it is seen. `alone`: the engine comes first, as in any host. Prints one line of JSON.
const mode=process.argv[2], own=globalThis.FinalizationRegistry, live=new Map(), made=new Map();
class Counting{
  constructor(release){this.kind=/__wbg_raw(\w+)_free/.exec(String(release))?.[1]??'other';}
  register(){live.set(this.kind,(live.get(this.kind)??0)+1);made.set(this.kind,(made.get(this.kind)??0)+1);}
  unregister(){live.set(this.kind,live.get(this.kind)-1);}
}
globalThis.FinalizationRegistry=Counting;
if(mode==='counted'){await import('@dimforge/rapier3d-compat');globalThis.FinalizationRegistry=own;}
const {watchWasmMemory}=await import('@this-rs/3d/world-profile'), memory=watchWasmMemory();
const {createWorld}=await import('@this-rs/3d/world');
const back=globalThis.FinalizationRegistry===(mode==='counted'?own:Counting), left=()=>Object.fromEntries([...live].filter(([,count])=>count).sort());

const box=(id,position,halfExtents,more={})=>({node:{id,position,primitive:{kind:'box',width:2*halfExtents[0],height:2*halfExtents[1],depth:2*halfExtents[2]}},body:{id,mode:'dynamic',shape:{kind:'box',halfExtents},...more}});
const parts=[box('floor',[0,-.5,0],[20,.5,20],{mode:'fixed'}),box('post',[0,6,0],[.2,.2,.2],{mode:'fixed'}),box('arm',[0,5,0],[.1,.5,.1]),box('crate',[2,.5,0],[.5,.5,.5]),box('late',[-3,2,0],[.3,.3,.3],{activation:'host'}),
  {node:{id:'zone',position:[2,.5,0],primitive:{kind:'sphere',radius:1.5}},body:{id:'zone',mode:'fixed',sensor:true,shape:{kind:'sphere',radius:1.5}}},
  {node:{id:'lift',position:[4,.25,0],primitive:{kind:'box',width:2,height:.5,depth:2}},body:{id:'lift',mode:'kinematic',shape:{kind:'box',halfExtents:[1,.25,1]}}}];
const document=(nodes,simulation)=>({format:'this.world/1',seed:1,simulation,scene:{version:'2',camera:{position:[0,5,12],target:[0,1,0]},lights:[{kind:'hemisphere',skyColor:'#ffffff',groundColor:'#444444',intensity:1}],materials:[{id:'plain',baseColor:[.5,.5,.5]}],nodes:nodes.map(node=>({...node,material:'plain'}))}});
const source=document([...parts.map(({node})=>node),{id:'walker',position:[-6,.6,2],primitive:{kind:'capsule',radius:.3,halfHeight:.25}}],
  {bodies:parts.map(({body})=>body),actors:[{id:'walker',radius:.3,halfHeight:.25,speed:2,jumpSpeed:3}],
    paths:[{id:'lift',keys:[{tick:0,position:[4,.25,0]},{tick:120,position:[4,1.25,0]}]}],
    joints:[{kind:'revolute',a:'post',b:'arm',anchorA:[0,-.5,0],anchorB:[0,.5,0],axisA:[0,0,1],axisB:[0,0,1]}]});
/** Everything a host may ask of a world, for as many ticks. */
function use(world,ticks){
  const until=world.tick+ticks;
  while(world.tick<until){
    const at=world.tick, born=world.rigidBodyReference('late');
    world.step([{actor:'walker',observedAt:at,move:[Math.cos(at/30),Math.sin(at/30)],jump:at%50===0}],{
      ...(at%20===10&&born===undefined&&at<400?{spawns:[{body:'late',atTick:at}]}:{}),...(at%7===0?{wrenches:[{body:'crate',atTick:at,force:[0,0,30]}]}:{})});
    world.raycast({origin:[2,9,0],direction:[0,-1,0],maxDistance:20});
    world.overlapSphere({center:[2,.5,0],radius:1});
    world.sweepSphere({center:[-9,.5,0],radius:.3,direction:[1,0,0],maxDistance:12});
    world.pose('walker');world.pose('arm');world.contacts?.();
  }
}
const world=await createWorld(source,{contacts:true}); use(world,60);
const before={live:left(),made:made.get('vector')??0}; use(world,300);
const ticking={live:left(),made:((made.get('vector')??0)-before.made)/300}, saved=world.checkpoint();
world.dispose();
// A box that changes size, for which a world has no walker.
const door=box('door',[0,1,0],[1,1,.1],{mode:'fixed',resizeBox:true}), sliding=await createWorld(document([door.node],{bodies:[door.body]}));
for(let k=0;k<40;k++)sliding.step([],{boxResizes:[{body:'door',atTick:sliding.tick,halfExtents:[1,.5+k/100,.1]}]});
sliding.dispose();
const closed=left();
// As a client that corrects what it foresaw, again and again.
for(let k=0;k<50;k++)(await createWorld(source,{snapshot:saved})).dispose();
const start=memory.bytes(); for(let k=0;k<1500;k++)(await createWorld(source,{snapshot:saved})).dispose();
console.log(JSON.stringify({back,before:before.live,ticking:ticking.live,vectorsPerTick:ticking.made,closed,restored:left(),grown:memory.bytes()-start,kinds:[...made.keys()].sort()}));
