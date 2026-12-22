// Every WebGL object that a page makes and deletes, and the bytes it hands
// over for them: what is on the graphics processor is counted, not inferred.
const texel=(gl,format,type)=>{
  const channels={[gl.RGBA]:4,[gl.RGB]:3,[gl.RG]:2,[gl.RED]:1,[gl.DEPTH_COMPONENT]:1,[gl.DEPTH_STENCIL]:1,[gl.ALPHA]:1,[gl.LUMINANCE]:1,[gl.RGBA_INTEGER]:4,[gl.RED_INTEGER]:1}[format]??4;
  return format===gl.DEPTH_STENCIL?4:channels*({[gl.FLOAT]:4,[gl.UNSIGNED_INT]:4,[gl.INT]:4,[gl.HALF_FLOAT]:2,[gl.UNSIGNED_SHORT]:2,[gl.SHORT]:2}[type]??1);
};
/** Watches every context of the page made after it. `live()` is what there is now. */
export function watchWebGL(){
  const proto=WebGL2RenderingContext.prototype, live={buffers:0,textures:0,programs:0,vertexArrays:0,bufferBytes:0}, bound=new Map(), sizes=new WeakMap();
  let peak=0;
  const wrap=(name,after)=>{const own=proto[name];proto[name]=function(...args){const out=own.apply(this,args);after.call(this,args,out);return out;};};
  for(const [kind,create,destroy] of [['buffers','createBuffer','deleteBuffer'],['textures','createTexture','deleteTexture'],['programs','createProgram','deleteProgram'],['vertexArrays','createVertexArray','deleteVertexArray']]){
    wrap(create,(_,object)=>{if(object)live[kind]++;});
    wrap(destroy,([object])=>{if(object){live[kind]--;if(kind==='buffers'){live.bufferBytes-=sizes.get(object)??0;sizes.delete(object);}}});
  }
  wrap('bindBuffer',([target,buffer])=>{bound.set(target,buffer);});
  // A vertex array remembers its list of triangles: what is bound with another is not known, and is bound anew before it is filled.
  wrap('bindVertexArray',()=>{bound.delete(0x8893);});
  wrap('bufferData',([target,source])=>{
    const buffer=bound.get(target), bytes=typeof source==='number'?source:source?.byteLength??0;
    if(!buffer)throw new Error('bytes for a buffer that nobody bound');
    live.bufferBytes+=bytes-(sizes.get(buffer)??0);sizes.set(buffer,bytes);peak=Math.max(peak,live.bufferBytes);
  });
  return {live:()=>({...live}),peakBytes:()=>peak,texel};
}
