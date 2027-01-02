// Orthogonal to gait and cloth detail. The same palette row drives every
// visible part, even when a ribbon changes its index buffer.
export const ribbonError=[0,.003,.008];

// Metres to pixels at the near side of a walker's bounding sphere.
// Re-enter the finer band before the corresponding error reaches a pixel.
// Missing viewport information (offline inspection) keeps full geometry.
export function crowdLevel(previous,pixelsPerMetre){
  if(!(pixelsPerMetre>0))return 0;
  let level=previous;
  while(level>0&&pixelsPerMetre*ribbonError[level]>.88)level--;
  while(level+1<ribbonError.length&&pixelsPerMetre*ribbonError[level+1]<.69)level++;
  return level;
}

// Select the longest chord whose two edges follow every intermediate
// pair within the object-space budget. Never join adjacent follicles or
// remove a whole guide. Reuse root, tip, vertex colours and atlas UVs.
export function compactRibbons(index,position,error){
  if(!error||index.length%6)return index;
  const output=new index.constructor(index.length);
  const p=position.array;
  if(position.itemSize!==3||!p||position.normalized)return index;
  const limit=error*error;
  let used=0;
  for(let i=0;i<index.length;){
    const first=index[i],reverse=index[i+1]===first+2;
    let last=first;
    do{
      const k=last;
      // Only accept the paired winding produced by the People exporter.
      const u=reverse?2:1;
      if(index[i+1]!==k+u||index[i+2]!==k+3-u||index[i+3]!==k+1||
          index[i+4]!==k+4-u||index[i+5]!==k+u+1||k+3>=position.count)return index;
      last+=2;
      i+=6;
    }while(i<index.length&&index[i]===last&&(index[i+1]===last+2)===reverse);
    for(let a=first;a<last;){
      // A bounded window keeps long custom grooms linear in strand length.
      let b=Math.min(a+24,last);
      trial: for(;b>a+2;b-=2){
        for(let j=a+2;j<b;j+=2){
          const t=(j-a)/(b-a);
          for(let offset=0;offset<=3;offset+=3){
            let d2=0;
            for(let c=offset;c<offset+3;c++){
              const d=p[3*j+c]-((1-t)*p[3*a+c]+t*p[3*b+c]);
              d2+=d*d;
            }
            if(d2>limit)continue trial;
          }
        }
        break;
      }
      output[used++]=a;output[used++]=reverse?b:a+1;output[used++]=reverse?a+1:b;
      output[used++]=a+1;output[used++]=reverse?b:b+1;output[used++]=reverse?b+1:b;
      a=b;
    }
  }
  return used===index.length?index:output.slice(0,used);
}
