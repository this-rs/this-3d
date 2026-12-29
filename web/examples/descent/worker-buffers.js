// Multiple index views, texture mips and attributes can refer to the
// same buffer. Transfer each once and keep the original slice offsets.
export function buffers(value,all=new Set()){
  if(ArrayBuffer.isView(value))all.add(value.buffer);
  else if(value&&typeof value==='object')for(const v of Object.values(value))buffers(v,all);
  return all;
}
