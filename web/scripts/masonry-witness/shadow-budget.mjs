// Fixture-only capacity admission for the public virtual-geometry rooms API.
// A shadow cluster list contains one occurrence per light viewer, and casts
// contain one occurrence per selected cluster/page. They are not mesh counts.
const DEFAULT_NODES=1<<16, DEFAULT_CLUSTERS=1<<18, DEFAULT_CASTS=1<<17;
const PAGES=1024, NEAR=8192, SHADOW_LAMPS=2, WORKGROUP=64;
const CAST_BYTE_CEILING=128*1024*1024; // fixed fixture allocation guard, not a quality threshold
const ceil64=n=>Math.ceil(n/WORKGROUP)*WORKGROUP;
const floor64=n=>Math.floor(n/WORKGROUP)*WORKGROUP;
function check(ok,message){if(!ok)throw Error('Masonry shadow budget: '+message);}

// Edition 3 public packed file: prove the particular static mesh tree names
// each cluster exactly once before using cluster×viewer as a list bound.
export function auditShadowTree(words){
 check(words instanceof Uint32Array&&words.length>=32&&words[0]===0x53554c43&&words[1]===3,'unsupported packed surface');
 const offset=words[2],nodes=words[3],clusters=words[5];
 check(offset===32&&nodes>0&&clusters>0&&words[4]===offset+96*nodes&&words[6]===words[4]+20*clusters&&words[6]<=words.length&&words[24]===0,'unexpected static surface layout');
 const seen=new Uint8Array(clusters),parents=new Uint32Array(nodes),children=Array.from({length:nodes},()=>[]);let leafRanges=0;
 for(let n=0;n<nodes;n++)for(let child=0;child<8;child++){
  const at=offset+(8*n+child)*12,what=words[at+7];
  if(what>>>31){const first=what&0x7ffffff,many=((what>>>27)&15)+1;check(first+many<=clusters,'leaf outside cluster range');for(let k=first;k<first+many;k++){check(seen[k]===0,'duplicate cluster reference');seen[k]=1;}leafRanges++;}
  else if(what===0){check(words[at+3]===0,'unexpected nonempty zero node');}
  else{check(what<nodes,'child outside node range');parents[what]++;children[n].push(what);}
 }
 check(seen.every(x=>x===1)&&parents[0]===0&&parents.subarray(1).every(x=>x===1),'tree coverage/ownership differs');
 const visited=new Set(),pending=[0];while(pending.length){const n=pending.pop();check(!visited.has(n),'node cycle');visited.add(n);pending.push(...children[n]);}
 check(visited.size===nodes,'unreachable nodes');return {nodes,clusters,leafRanges,triangles:words[13]};
}

export function planShadowRooms(tree,frame,limits){
 const choose=frame.passes?.find(p=>p.name==='shadow, choose'),pages=frame.passes?.find(p=>p.name==='shadow, pages');
 const sunViews=choose?.compute.find(s=>s.program==='stand_cast')?.high;
 const lampViews=pages?.compute.find(s=>s.program==='share_lamps')?.groups?.[0];
 const castEntryBytes=4*frame.buffers?.casts?.words;
 check(frame.edition===1&&sunViews===12&&lampViews===54&&frame.buffers.casts.each==='casts'&&castEntryBytes===80,'frame shadow layout changed');
 check(frame.tallies['cast, clusters']?.[0]?.[5]?.room==='clusters'&&frame.tallies.casting?.[0]?.[5]?.room==='casts','frame tally layout changed');
 const listRooms=Object.values(frame.lists??{});check(listRooms.length===5&&listRooms.filter(x=>x==='nodes').length===3&&listRooms.filter(x=>x==='clusters').length===2,'frame list layout changed');
 const viewers=sunViews+SHADOW_LAMPS*lampViews,clusterBound=tree.clusters*viewers,nodeBound=tree.nodes*viewers,castUpperBound=tree.clusters*PAGES;
 check([clusterBound,nodeBound,castUpperBound].every(x=>Number.isSafeInteger(x)&&x>0),'invalid workload bound');
 check(nodeBound<=DEFAULT_NODES,'node room bound exceeds unchanged default');
 const binding=Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize),dispatch=limits.maxComputeWorkgroupsPerDimension;
 check(Number.isSafeInteger(binding)&&binding>0&&Number.isSafeInteger(dispatch)&&dispatch>0,'unattested device limits');
 const clusters=Math.max(DEFAULT_CLUSTERS,ceil64(clusterBound));
 const listBytes=8*(3*DEFAULT_NODES+2*clusters),defaultListBytes=8*(3*DEFAULT_NODES+2*DEFAULT_CLUSTERS);
 check(listBytes<=binding&&clusters/WORKGROUP<=dispatch,'cluster list exceeds storage or dispatch limit');
 // The absolute static page×cluster bound can be much larger than the room
 // we can responsibly allocate. Use one explicit fixed byte ceiling and the
 // actual device binding/buffer/dispatch limits, not repeated budget retries.
 // A short frame still fails. Its measured counts determine any next work.
 const casts=Math.min(ceil64(castUpperBound),floor64(Math.floor(Math.min(binding,CAST_BYTE_CEILING)/castEntryBytes)),floor64(dispatch*WORKGROUP));
 check(casts>=DEFAULT_CASTS,'cast capacity smaller than the existing public default');
 const castBytes=casts*castEntryBytes,defaultCastBytes=DEFAULT_CASTS*castEntryBytes;
 return {tree,viewers,sunViews,lampViews,shadowLamps:SHADOW_LAMPS,clusterBound,nodeBound,castUpperBound,castEntryBytes,
  rooms:{near:NEAR,pages:PAGES,clusters,casts},limits:{maxStorageBufferBindingSize:limits.maxStorageBufferBindingSize,maxBufferSize:limits.maxBufferSize,maxComputeWorkgroupsPerDimension:dispatch},
  memory:{castByteCeiling:CAST_BYTE_CEILING,listBytes,castBytes,defaultListBytes,defaultCastBytes,additionalBytes:listBytes+castBytes-defaultListBytes-defaultCastBytes},
  dispatch:{clusterWorkgroups:clusters/WORKGROUP,castGroupsY:casts/WORKGROUP},castUpperBoundFullyReserved:casts>=castUpperBound};
}

export function shadowTallyReport(plan,clusterWords,castWords){
 check(clusterWords.length===8&&castWords.length===8,'invalid tally readback');
 const row=(words,room)=>{check(words.every(x=>Number.isInteger(x)&&x>=0&&x<=0xffffffff),'invalid tally values');check(words[5]===room,'actual room differs from allocation');return {many:words[3],room:words[5],words};};
 const clusters=row(clusterWords,plan.rooms.clusters),casts=row(castWords,plan.rooms.casts);
 const overflow=[];if(clusters.many>clusters.room)overflow.push('clusters');if(casts.many>casts.room)overflow.push('casts');
 return {clusters,casts,overflow};
}
