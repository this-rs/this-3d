// Test-only diagnostic. It does not choose the visible primitive of the
// masonry witness or modify the production depth/ID attachments.
const EMPTY=0xffffffff;
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const require=(ok,msg)=>{if(!ok)throw Error('Visibility-order diagnostic: '+msg);};
const encode=bytes=>{let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);};
const decode=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
const ordered=(a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2];
// Candidate rule, purely mathematical test: max stored non-negative depth,
// followed by lexicographically least canonical (thing,cluster,triangle).
// Not applied to the real engine; no epsilon and no depth bias.
export function canonicalWinner(fragments){
 let winner=null;
 for(const f of fragments){
  require(Number.isInteger(f.depth)&&f.depth>0&&f.depth<=0x3f800000&&f.key.length===3&&f.key.every(x=>Number.isSafeInteger(x)&&x>=0),'invalid candidate');
  if(!winner||f.depth>winner.depth||f.depth===winner.depth&&ordered(f.key,winner.key)<0)winner=f;
 }
 return winner;
}
export function probeTarget(mode,k,phase){
 if(k===0&&phase==='arrival'&&['masonry-bounced','masonry-direct'].includes(mode))return {pixel:[1208,689],a:[0,36,46],b:[0,26,43],name:'arrival-shared-edge'};
 if(k===1&&phase==='jitter-3'&&['masonry-direct','masonry-unshadowed'].includes(mode))return {pixel:[115,806],a:[0,5078,59],b:[0,5079,16],name:'phase3-shared-edge'};
 if(k===1&&phase==='jitter-6'&&['masonry-direct','masonry-unshadowed'].includes(mode))return {pixel:[596,610],a:[0,3579,18],b:[0,3579,60],name:'phase6-shared-edge'};
 return null;
}
export function resolveEmitted(captures,drawnRanges,drawnBytes,key){
 const view=new DataView(drawnBytes.buffer,drawnBytes.byteOffset,drawnBytes.byteLength);
 const found=[];
 for(const cap of captures)for(let i=0;i<cap.words.length;i+=3){
  const first=cap.words[i],slot=first>>>8,t=first&255;
  require(t<128&&(cap.words[i+1]>>>8)===slot&&(cap.words[i+2]>>>8)===slot,'invalid emitted corner triplet');
  const r=drawnRanges.find(x=>slot>=x.first&&slot<x.first+x.count);
  require(r,'emitted slot missing from actual drawn table');
  const offset=r.byteOffset+64*(slot-r.first);
  const a=[view.getUint32(offset+24,true),view.getUint32(offset+28,true),t];
  if(same(a,key))found.push({pass:cap.label,index:i,slot,seen:(slot*128+t)>>>0,words:[...cap.words.subarray(i,i+3)]});
 }
 require(found.length===1,'candidate missing or repeated: '+JSON.stringify({key,found}));
 return found[0];
}
function boundProxy(target,overrides){
 return new Proxy(target,{get(t,k){if(Object.hasOwn(overrides,k))return overrides[k];const v=Reflect.get(t,k,t);return typeof v==='function'?v.bind(t):v;}});
}
// The same corners buffer is overwritten by the later sift. Copy the actual
// indirect arguments and index prefix immediately BEFORE each native draw,
// not after the frame. Only a selected draw uses this wrapper; the native
// encoder/methods and all original commands remain unchanged.
export function captureVisibilityOrder(device,drawing,encoder,maxTriangles){
 require(Number.isSafeInteger(maxTriangles)&&maxTriangles>0,'unattested triangle bound');
 const bound=maxTriangles*3*4, captures=[];
 require(bound<=drawing.buffers.corners.size,'triangle prefix exceeds real corner buffer');
 const wrapped=boundProxy(encoder,{beginRenderPass(desc){
  if(!['draw','draw, later'].includes(desc.label))return encoder.beginRenderPass(desc);
  const offset=desc.label==='draw'?0:256;
  const read=device.createBuffer({size:32+bound,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  encoder.copyBufferToBuffer(drawing.buffers.drawing,offset,read,0,32);
  encoder.copyBufferToBuffer(drawing.buffers.corners,0,read,32,bound);
  const cap={label:desc.label,offset,read,groups:[],pipeline:null,indirect:false,index:false};captures.push(cap);
  const pass=encoder.beginRenderPass(desc);
  return boundProxy(pass,{
   setPipeline(p){cap.pipeline=p;return pass.setPipeline(p);},
   setBindGroup(...args){cap.groups.push(args);return pass.setBindGroup(...args);},
   setIndexBuffer(...args){require(args[0]===drawing.buffers.corners&&args[1]==='uint32','unexpected actual index buffer');cap.index=true;return pass.setIndexBuffer(...args);},
   drawIndexedIndirect(buffer,at){require(buffer===drawing.buffers.drawing&&at===offset&&cap.index&&cap.pipeline,'unexpected actual indexed draw');cap.indirect=true;return pass.drawIndexedIndirect(buffer,at);}
  });
 }});
 return {encoder:wrapped,async finish(){
  require(same(captures.map(x=>x.label),['draw','draw, later']),'draw passes changed');
  const out=[];
  for(const cap of captures){
   require(cap.indirect,'actual draw not observed');
   try{
    await cap.read.mapAsync(GPUMapMode.READ);const u=new Uint32Array(cap.read.getMappedRange());
    const tally=[...u.subarray(0,8)],count=tally[0];
    require(tally[1]===1&&tally[2]===0&&tally[3]===0&&tally[4]===0&&count%3===0&&count*4<=bound,'unrepresentable actual indirect arguments: '+tally);
    const words=new Uint32Array(u.subarray(8,8+count));out.push({...cap,tally,words});
   }finally{cap.read.destroy();}
  }
  return out;
 }};
}
// Four isolated executions, same actual depth32float/visibility pipeline and
// original bound view/drawn/front buffers for the real candidate replay.
// The scratch targets are never substituted for the original frame.
async function replayIndexed(device,pipeline,groups,indices,width,height,pixel,cases){
 const seen=device.createTexture({size:[width,height],format:'r32uint',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
 const depth=device.createTexture({size:[width,height],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
 const data=device.createBuffer({size:indices.byteLength,usage:GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST});
 device.queue.writeBuffer(data,0,indices);
 const row=Math.ceil(width*4/256)*256,bytes=row*height,stride=256+bytes;
 const read=device.createBuffer({size:stride*cases.length,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
 try{
  const e=device.createCommandEncoder();
  for(let i=0;i<cases.length;i++){
   const pass=e.beginRenderPass({colorAttachments:[{view:seen.createView(),loadOp:'clear',clearValue:[EMPTY,0,0,0],storeOp:'store'}],depthStencilAttachment:{view:depth.createView(),depthClearValue:0,depthLoadOp:'clear',depthStoreOp:'store'}});
   pass.setPipeline(pipeline);for(const args of groups)pass.setBindGroup(...args);pass.setIndexBuffer(data,'uint32');
   pass.drawIndexed(cases[i].count,1,cases[i].start,0,0);pass.end();
   e.copyTextureToBuffer({texture:seen,origin:{x:pixel[0],y:pixel[1]}},{buffer:read,offset:i*stride,bytesPerRow:256},[1,1]);
   e.copyTextureToBuffer({texture:depth,aspect:'depth-only'},{buffer:read,offset:i*stride+256,bytesPerRow:row},[width,height]);
  }
  device.queue.submit([e.finish()]);await device.queue.onSubmittedWorkDone();
  await read.mapAsync(GPUMapMode.READ);const u=new DataView(read.getMappedRange());
  const samples=new Uint32Array(cases.length*2);
  const rows=cases.map((c,i)=>{const a=u.getUint32(i*stride,true),b=u.getUint32(i*stride+256+pixel[1]*row+4*pixel[0],true);samples[2*i]=a;samples[2*i+1]=b;return {name:c.name,seenWord:a,depthWord:b};});
  return {rows,raw:encode(new Uint8Array(samples.buffer))};
 }finally{read.destroy();seen.destroy();depth.destroy();data.destroy();}
}
const CASES=[{name:'A',start:0,count:3},{name:'B',start:3,count:3},{name:'AB',start:0,count:6},{name:'BA',start:6,count:6}];
function classify(rows,a,b){
 const[A,B,AB,BA]=rows;
 const d=A.depthWord;
 return A.seenWord===a&&B.seenWord===b&&d>0&&B.depthWord===d&&AB.depthWord===d&&BA.depthWord===d&&AB.seenWord===a&&BA.seenWord===b?'strict-equal-depth-first-submitted':'not demonstrated on replay';
}
export async function replayRealCandidates(device,captures,drawn,drawnRanges,width,height,target){
 const bytes=decode(drawn);
 const a=resolveEmitted(captures,drawnRanges,bytes,target.a),b=resolveEmitted(captures,drawnRanges,bytes,target.b);
 require(a.pass===b.pass,'candidates span two native draw passes');
 const pass=captures.find(c=>c.label===a.pass);
 const replay=await replayIndexed(device,pass.pipeline,pass.groups,new Uint32Array([...a.words,...b.words,...b.words,...a.words]),width,height,target.pixel,CASES);
 return {target,a,b,classification:classify(replay.rows,a.seen,b.seen),samples:replay.rows,raw:replay.raw,order:captures.map(c=>({label:c.label,indirectWords:c.tally,indices:encode(new Uint8Array(c.words.buffer))}))};
}
// Independent minimal hardware witness of the operator. Vertices 0/1 and 3/4
// are the same edge with exact binary32 depth .5. The third vertices have
// different depths. At pixel (3,3) in 8x8, x=-.125 is the shared edge;
// mirrored triangles exercise whichever side is included by raster rules.
// No shader from this diagnostic substitutes for the actual scene.
export async function syntheticSharedEdge(device){
 const reports=[];
 for(const side of [.75,-.875]){
  const code=`
struct Out {@builtin(position) at:vec4f, @location(0) @interpolate(flat) id:u32,}
@vertex fn v(@builtin(vertex_index) n:u32)->Out{
 let p=array<vec4f,6>(vec4f(-0.125,-0.75,0.5,1.0),vec4f(-0.125,0.75,0.5,1.0),vec4f(${side},0.0,0.625,1.0),vec4f(-0.125,-0.75,0.5,1.0),vec4f(-0.125,0.75,0.5,1.0),vec4f(${side},0.0,0.75,1.0));
 return Out(p[n],select(1u,2u,n>=3u));
}
@fragment fn f(v:Out)->@location(0) u32{return v.id;}`;
  const shader=device.createShaderModule({code});const pipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module:shader,entryPoint:'v'},fragment:{module:shader,entryPoint:'f',targets:[{format:'r32uint'}]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'greater'}});
  const result=await replayIndexed(device,pipeline,[],new Uint32Array([0,1,2,3,4,5,3,4,5,0,1,2]),8,8,[3,3],CASES);
  reports.push({side,...result,classification:classify(result.rows,1,2)});
 }
 require(reports.some(r=>r.classification==='strict-equal-depth-first-submitted'&&r.rows.every(x=>x.depthWord===0x3f000000)),'shared-edge exact-depth order not demonstrated');
 return reports;
}
