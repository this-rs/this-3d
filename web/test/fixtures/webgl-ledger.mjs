// Explicit create/delete calls for four WebGL object kinds, and buffer bytes requested.
// This ledger is not a measurement of driver memory or implicit context teardown.
const texel=(gl,format,type)=>{
  const channels={[gl.RGBA]:4,[gl.RGB]:3,[gl.RG]:2,[gl.RED]:1,[gl.DEPTH_COMPONENT]:1,[gl.DEPTH_STENCIL]:1,[gl.ALPHA]:1,[gl.LUMINANCE]:1,[gl.RGBA_INTEGER]:4,[gl.RED_INTEGER]:1}[format]??4;
  return format===gl.DEPTH_STENCIL?4:channels*({[gl.FLOAT]:4,[gl.UNSIGNED_INT]:4,[gl.INT]:4,[gl.HALF_FLOAT]:2,[gl.UNSIGNED_SHORT]:2,[gl.SHORT]:2}[type]??1);
};
/** Watches tracked objects created after installation. `live()` reports the observed ledger. */
export function watchWebGL(){
  const proto=WebGL2RenderingContext.prototype, live={buffers:0,textures:0,programs:0,vertexArrays:0,bufferBytes:0}, contexts=new WeakMap(), owners=new WeakMap();
  const ELEMENT=0x8893;
  const state=gl=>{
    if(!contexts.has(gl))contexts.set(gl,{bound:new Map(),elements:new WeakMap(),defaultElement:null,vao:null});
    return contexts.get(gl);
  };
  const entry=(gl,object,kind)=>{
    const row=object&&owners.get(object);
    return row?.gl===gl&&row.kind===kind&&row.alive?row:undefined;
  };
  let peak=0;
  const wrap=(name,after)=>{const own=proto[name];proto[name]=function(...args){const out=own.apply(this,args);after.call(this,args,out);return out;};};
  for(const [kind,create,destroy] of [['buffers','createBuffer','deleteBuffer'],['textures','createTexture','deleteTexture'],['programs','createProgram','deleteProgram'],['vertexArrays','createVertexArray','deleteVertexArray']]){
    wrap(create,function(_,object){
      if(object&&!entry(this,object,kind)){owners.set(object,{gl:this,kind,alive:true,bytes:0});live[kind]++;}
    });
    wrap(destroy,function([object]){
      const row=entry(this,object,kind);
      if(!row)return;
      row.alive=false;live[kind]--;
      if(kind==='buffers'){
        live.bufferBytes-=row.bytes;row.bytes=0;
        const s=state(this);
        for(const [target,b] of s.bound)if(b===object)s.bound.delete(target);
        if(s.defaultElement===object)s.defaultElement=null;
        if(s.vao&&s.elements.get(s.vao)===object)s.elements.delete(s.vao);
      }else if(kind==='vertexArrays'){
        const s=state(this);s.elements.delete(object);if(s.vao===object)s.vao=null;
      }
    });
  }
  wrap('bindBuffer',function([target,buffer]){
    // Foreign or deleted tracked objects cannot change a binding in this context.
    if(buffer&&owners.has(buffer)&&!entry(this,buffer,'buffers'))return;
    const s=state(this), b=buffer&&entry(this,buffer,'buffers')?buffer:null;
    if(target===ELEMENT){if(s.vao)s.elements.set(s.vao,b);else s.defaultElement=b;}
    else s.bound.set(target,b);
  });
  // Each VAO has its own element binding, including the default VAO.
  wrap('bindVertexArray',function([vao]){
    if(vao&&owners.has(vao)&&!entry(this,vao,'vertexArrays'))return;
    state(this).vao=vao??null;
  });
  wrap('bufferData',function([target,source,,offset=0,length=0]){
    const s=state(this), buffer=target===ELEMENT?(s.vao?s.elements.get(s.vao):s.defaultElement):s.bound.get(target), row=entry(this,buffer,'buffers');
    if(!row)return; // Nothing observed here; do not change WebGL's own error behaviour.
    let bytes=typeof source==='number'?source:source?.byteLength;
    if(typeof source!=='number'&&source!==null&&source!==undefined){
      const unit=source.BYTES_PER_ELEMENT??1, available=bytes/unit;
      if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<0||offset>available||length>available-offset)return;
      bytes=(length||available-offset)*unit;
    }
    if(!Number.isSafeInteger(bytes)||bytes<0)return;
    live.bufferBytes+=bytes-row.bytes;row.bytes=bytes;peak=Math.max(peak,live.bufferBytes);
  });
  return {live:()=>({...live}),peakBytes:()=>peak,texel};
}
