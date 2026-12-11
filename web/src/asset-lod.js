const MAX_LEVELS=8;
const ID=/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

// Each LOD is an optional presentation of the same stable world node. The
// host supplies visual siblings and camera distance. Only visibility changes.
export function createAssetLod(visualRoot,levels,{hysteresis=.5}={}){
  if(visualRoot?.isObject3D!==true||!Array.isArray(levels)||!levels.length||levels.length>MAX_LEVELS||
    !Number.isFinite(hysteresis)||hysteresis<0)throw new TypeError('Invalid LOD configuration');
  const ids=new Set(), objects=new Set(), rows=[];
  for(const [i,row] of levels.entries()){
    if(!row||typeof row.id!=='string'||row.id.length>64||!ID.test(row.id)||ids.has(row.id)||
      row.node?.isObject3D!==true||row.node.parent!==visualRoot||objects.has(row.node)||
      !Number.isFinite(row.from)||row.from<0||(i===0?row.from!==0:row.from-rows[i-1].from<=2*hysteresis))
      throw new TypeError('Invalid LOD level, visual parent, or distance band');
    ids.add(row.id);objects.add(row.node);
    rows.push({id:row.id,node:row.node,from:row.from,original:row.node.visible});
  }
  let current=-1, disposed=false;
  return {
    sample(distance){
      if(disposed)throw new Error('LOD controller disposed');
      if(!Number.isFinite(distance)||distance<0)throw new TypeError('Invalid camera distance');
      if(rows.some(row=>row.node.parent!==visualRoot))throw new Error('A LOD left its visual root');
      let next=Math.max(current,0);
      if(current<0){
        while(next+1<rows.length&&distance>=rows[next+1].from)next++;
      }else{
        while(next+1<rows.length&&distance>=rows[next+1].from+hysteresis)next++;
        while(next>0&&distance<rows[next].from-hysteresis)next--;
      }
      const previous=current<0?undefined:rows[current].id, changed=next!==current;
      rows.forEach((row,i)=>{row.node.visible=i===next});
      current=next;
      return {id:rows[next].id,previous,changed};
    },
    dispose(){
      if(disposed)return;disposed=true;
      for(const row of rows)if(row.node.parent===visualRoot)row.node.visible=row.original;
    },
  };
}
