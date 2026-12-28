// A storm can deliver thousands of contacts on one square metre. Keep
// occupied columns, not particles. Positive values are the snow depth
// + the cumulative deposit at impact, negative values persist in soil.
// The lattice is shared with the displaced mesh and the foot solver.
export function impactBed(scale,saved){
  const n=64,tiles=new Map(),dirty=new Set();
  let count=0,snow=0;
  function tileAt(i,j){
    const x=Math.floor(i/n),z=Math.floor(j/n),key=x+','+z;
    let tile=tiles.get(key);
    if(!tile){
      tile={x:x*n,z:z*n,cells:new Map()};
      tiles.set(key,tile);
    }
    return tile;
  }
  if(Array.isArray(saved)){
    for(let i=0;i+2<saved.length;i+=3){
      const x=saved[i],z=saved[i+1],d=saved[i+2];
      if(![x,z,d].every(Number.isSafeInteger)||!d||Math.max(Math.abs(x),Math.abs(z))>1e8)continue;
      const tile=tileAt(x,z),key=x-tile.x+n*(z-tile.z);
      if(tile.cells.has(key))continue;
      tile.cells.set(key,d);
      count++;
      if(d>0)snow++;
    }
  }
  function indent({x,z,material,diameter,indentation},layers){
    const frozen=material==='snow';
    const limit=frozen?.089:material==='soil'?.014:material==='sand'?.037:0;
    if(!limit||!(indentation>0&&diameter>0)||![x,z,diameter,indentation].every(Number.isFinite))return false;
    // A compacted bowl widens with penetration. Filter its projected
    // volume before rasterisation so a small grain cannot punch out an
    // entire texel at full penetration. Cap the support of large hail.
    const u=x*scale-.5,v=z*scale-.5;
    const r=Math.min(12,(diameter*.5+.42*indentation)*scale);
    const sigma2=.25*r*r+.16,span=2.5*Math.sqrt(sigma2);
    const peak=Math.min(limit,indentation)*(.25*r*r/sigma2);
    let hit=false;
    for(let j=Math.ceil(v-span);j<=v+span;j++){
      for(let i=Math.ceil(u-span);i<=u+span;i++){
        const d=peak*Math.exp(-.5*((u-i)**2+(v-j)**2)/sigma2);
        if(d<.00025)continue;
        const tile=tileAt(i,j),key=i-tile.x+n*(j-tile.z);
        const old=tile.cells.get(key)??0;
        const depth=old>0?Math.max(0,old-layers):-old;
        const next=Math.round(depth+d*Math.max(0,2000-depth/limit));
        if(next<=depth)continue;
        if(!old)count++;
        snow+=Number(frozen)-Number(old>0);
        tile.cells.set(key,frozen?next+layers:-next);
        dirty.add(tile);
        hit=true;
      }
    }
    return hit;
  }
  function bury(layers){
    if(!snow)return;
    for(const [key,tile] of tiles){
      for(const [k,d] of tile.cells){
        if(d>0&&d<=layers){tile.cells.delete(k);count--;snow--;}
      }
      if(!tile.cells.size)tiles.delete(key);
    }
  }
  function visit(frame,width,all,layers,write){
    const half=width*.5*scale;
    const x=frame.x*scale,z=frame.y*scale;
    for(const tile of all?tiles.values():dirty){
      if(Math.abs(tile.x+n/2-x)>half+n/2||Math.abs(tile.z+n/2-z)>half+n/2)continue;
      for(const [k,d] of tile.cells){
        const depth=d>0?d-layers:-d;
        if(depth>0)write(tile.x+k%n,tile.z+Math.floor(k/n),depth);
      }
    }
  }
  function snapshot(){
    const out=[];
    for(const tile of tiles.values()){
      for(const [k,d] of tile.cells)out.push(tile.x+k%n,tile.z+Math.floor(k/n),d);
    }
    return out;
  }
  return {indent,bury,visit,snapshot,get changed(){return dirty.size>0;},
    get size(){return count;},get snowy(){return snow>0;},flush(){dirty.clear();},
    dispose(){tiles.clear();dirty.clear();count=snow=0;}};
}

// Site swaps retain compact CPU records only. Storage is optional for
// embedders and unavailable in some local-file or private contexts.
export function terrainJournal(storage){
  const sites=new Map();
  function open(origin){
    const key='nadir.tracks.v1:'+ [origin.generation,origin.lat,origin.lon].join(':');
    if(!sites.has(key)){
      try{
        const data=JSON.parse(storage?.getItem(key)??'null');
        if(data&&Array.isArray(data.steps)&&Array.isArray(data.hail))sites.set(key,data);
      }catch{/* Corrupt record or blocked storage. */}
    }
    return {snapshot:sites.get(key),save(snapshot){
      sites.set(key,snapshot);
      try{storage?.setItem(key,JSON.stringify(snapshot));}
      catch{/* Quota exceeded. Site switches still use the in-memory copy. */}
    }};
  }
  return {open};
}
