// Modules shared by the browser witness of the sandbox and its reference in Node.
const api='this.module/1', budget=(millis,extra={})=>({commands:2,stateBytes:4096,millis,...extra});
const herd=wait=>`
  const self=${wait} view.pose('walker'), goal=${wait} view.pose('puck'), dx=goal.position[0]-self.position[0], dz=goal.position[2]-self.position[2], length=Math.hypot(dx,dz)||1;
  const {mass}=${wait} view.rigidBodyKinematics('puck');
  return {state:{steps:(state?.steps??0)+1,far:length},intents:[{actor:'walker',move:[dx/length,dz/length]}],wrenches:tick%7===0?[{body:'puck',force:[mass*60,0,mass*9]}]:[]};`;
const requires=['pose','rigidBodyKinematics','intent:walker','wrench:puck'];
export const MODULES={
  herder:{requires,trusted:{api,id:'herder',version:1,requires,budget:budget(1000),tick:new Function('{tick,state,view}',herd(''))},
    untrusted:{api,id:'herder',version:1,requires,budget:budget(1000),code:'return {async tick({tick,state,view}){'+herd('await')+'}};'}},
  // Good at tick 0, without end at tick 1, good again.
  looping:millis=>({api,id:'looping',version:1,requires:[],budget:budget(millis),code:'return {tick({tick,state}){if(tick===1)for(;;);return {state:{good:(state?.good??0)+1}};}};'}),
  // Every way out it can think of, and what each gave. Answers are words: 'undefined' (not there), 'refused' (an error), or what was got.
  probing:url=>({api,id:'probing',version:1,requires:[],budget:budget(1000),code:`
    const url=${JSON.stringify(url)};
    const word=async work=>{try{const got=await work();return got===undefined?'undefined':got===null?'null':'got '+String(got).slice(0,60);}catch{return 'refused';}};
    // The names were taken from the global object; they are looked for above it as well.
    const above=name=>{for(let at=Object.getPrototypeOf(globalThis);at;at=Object.getPrototypeOf(at)){const found=Object.getOwnPropertyDescriptor(at,name);if(found)return found.get?found.get.call(globalThis):found.value;}};
    const early=setup;
    return {async tick(){return {state:{
      fetch:await word(()=>fetch(url)),fetchAbove:await word(()=>above('fetch').call(globalThis,url).then(answer=>answer.status)),
      socket:await word(()=>new WebSocket(url.replace('http','ws'))),socketAbove:await word(()=>new (above('WebSocket'))(url.replace('http','ws')).url),
      imported:await word(()=>importScripts(url)),dynamic:await word(()=>import(url)),
      database:await word(()=>indexedDB.open('x')),storage:await word(()=>above('indexedDB').open('x')),caches:await word(()=>above('caches').keys()),
      parent:await word(()=>globalThis.parent),document:await word(()=>globalThis.document),worker:await word(()=>new Worker(url)),
      channel:await word(()=>new BroadcastChannel('x')),memory:await word(()=>new SharedArrayBuffer(8)),clock:await word(()=>performance.now()),origin:await word(()=>early.origin)}};}};
    function setup(){}`}),
  faulty:['return {tick:()=>({state:"x".repeat(200000)})};',
    // The module speaks for itself, past the lines that speak for it: the host believes none of it.
    'const listen=JSON.parse;let current;JSON.parse=text=>{const read=listen(text);current=read.run??current;return read;};return {tick:()=>{__send({kind:"read",run:current,call:1,name:"step",args:[]});return new Promise(()=>{});}};',
    'return {tick:()=>{__post("{");return new Promise(()=>{});}};',
    'return {'].map((code,i)=>({api,id:'faulty',version:1,requires:[],budget:budget(500,{stateBytes:64}),code})),
  idle:reads=>({api,id:'idle',version:1,requires:['pose'],budget:budget(1000),code:'return {async tick({view}){for(let i=0;i<'+reads+';i++)await view.pose("puck");return {};}};'}),
};
