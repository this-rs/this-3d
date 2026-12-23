// An identity for a checkpoint to name what it belongs to, a hash of its text; not
// a security digest.
export function digest(text){
  let a=0x811c9dc5, b=0x9747b28c;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,0x01000193);b=Math.imul(b^c,0x5bd1e995);b^=b>>>13;}
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
}
