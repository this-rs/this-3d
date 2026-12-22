// Which cells of a partitioned world should be resident around one or more
// moving points, and how finely, loaded asynchronously under budgets of cells
// and of bytes and published together at a tick boundary. The host supplies
// `prepare` and applies each commit; this module owns the bookkeeping and the
// lifetime of what `prepare` returned.
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const fail=message=>{throw new TypeError('cell residency: '+message);};
const keyOf=([i,j])=>i+','+j;
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const isPoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const byCell=(a,b)=>a.cell[0]-b.cell[0]||a.cell[1]-b.cell[1];

export function createCellResidency({cellSize,levels,loadRadius=levels?.at?.(-1),keepRadius=loadRadius+1,maxResident,maxLoading=4,maxReplacing=1,
  maxPublishing=Infinity,maxRetiring=Infinity,maxBytes={},bytesOf,prepare}={}){
  if(levels!==undefined&&(!Array.isArray(levels)||!int(levels.length,1,8)||levels.some((radius,k)=>!int(radius,k?levels[k-1]+1:0,24))||loadRadius!==levels.at(-1)))
    fail('levels must be one to eight growing radii, the last of them the load radius');
  if(!(typeof cellSize==='number'&&cellSize>0&&cellSize<=1e6)||!int(loadRadius,0,24)||!int(keepRadius,loadRadius,32)||
     !int(maxLoading,1,64)||!int(maxReplacing,1,64)||[maxPublishing,maxRetiring].some(v=>v!==Infinity&&!int(v,1,4096))||
     (bytesOf!==undefined&&typeof bytesOf!=='function')||typeof prepare!=='function')fail('invalid options');
  // Everything inside the load radius must fit, or the focus could never be covered.
  if(!int(maxResident,(2*loadRadius+1)**2,4096))fail('maxResident must hold the whole load radius');
  if(!record(maxBytes)||Object.values(maxBytes).some(v=>!(Number.isFinite(v)&&v>0)))fail('maxBytes must be a budget of bytes for each kind of memory');
  const limits=Object.entries(maxBytes), radii=levels??[loadRadius];
  const cells=new Map(), residents=new Set(), loadings=new Set(), readies=new Set(), failures=[];
  const stats={started:0,published:0,replaced:0,evicted:0,cancelled:0,discarded:0,failed:0,disposed:0,peakResident:0,peakHeld:0,peakLoading:0};
  // Bytes by kind of memory: of what is resident, of what is held or on its way, the most of each, and the most seen at each level.
  const resident={}, held={}, peakResident={}, peakHeld={}, seen=radii.map(()=>({}));
  // `moved`: the centres changed; `stale`: so did anything that decides what to ask for.
  let foci=[[0,0]], lastTick=-1, token=0, closed=false, committing=false, moved=true, stale=true, wanted=[], last;

  const distance=([i,j])=>{let least=Infinity;for(const [fi,fj] of foci)least=Math.min(least,Math.max(Math.abs(i-fi),Math.abs(j-fj)));return least;};
  const entry=cell=>{
    const key=keyOf(cell);
    if(!cells.has(key))cells.set(key,{cell:[...cell],revision:0});
    return cells.get(key);
  };
  const tally=(total,bytes,sign,peak)=>{for(const kind in bytes){total[kind]=(total[kind]??0)+sign*bytes[kind];if(peak&&!(peak[kind]>=total[kind]))peak[kind]=total[kind];}};
  const readBytes=(bytes={})=>{
    if(!record(bytes)||Object.values(bytes).some(v=>!(Number.isFinite(v)&&v>=0)))throw new TypeError('bytes must be a number of bytes for each kind of memory');
    return {...bytes};
  };
  const release=({resource})=>{stats.disposed++;resource.dispose();};
  // How finely a cell is wanted. Nearer, it is wanted finer at once; farther, coarser only past the margin that keeps cells.
  const levelFor=(row,d)=>{
    const finest=radii.findIndex(radius=>d<=radius), now=row.resident?.level;
    if(finest<0)return now??radii.length-1;
    return now===undefined||finest<=now||d>radii[now]+keepRadius-loadRadius?finest:now;
  };
  // A cell that shows nothing takes what comes; one that shows something is only replaced by what is wanted now.
  const suits=(row,{revision,level})=>revision===row.revision&&(!row.resident||level===row.want);
  const version=({revision,level})=>revision+':'+level;
  const order=(a,b)=>a.d-b.d||byCell(a,b);
  const alive=()=>{if(closed)throw new Error('cell residency is closed');};
  const report=(row,failed,reason)=>{stats.failed++;row.failed=version(failed);failures.push({cell:[...row.cell],revision:failed.revision,reason});stale=true;};
  const settle=row=>{tally(held,row.loading.bytes,-1);row.loading=undefined;loadings.delete(row);stale=true;};
  const start=(row,bytes)=>{
    const mine=++token, controller=new AbortController(), {revision}=row, level=row.want;
    row.loading={token:mine,controller,revision,level,bytes};
    row.failed=undefined;
    loadings.add(row);tally(held,bytes,1,peakHeld);
    stats.started++;
    stats.peakLoading=Math.max(stats.peakLoading,loadings.size);
    stats.peakHeld=Math.max(stats.peakHeld,residents.size+loadings.size+readies.size);
    row.loading.done=Promise.resolve().then(()=>prepare([...row.cell],{signal:controller.signal,revision,...(levels?{level}:{})})).then(resource=>{
      if(resource===null||typeof resource!=='object'||typeof resource.dispose!=='function')throw new TypeError('prepare must return an object with dispose()');
      // A result that arrives after its request was cancelled or superseded is never installed.
      if(row.loading?.token!==mine){stats.discarded++;release({resource});return;}
      let real;
      try{
        real=readBytes(resource.bytes);
        for(const [kind,most] of limits)if(real[kind]>most)throw new RangeError('the cell takes '+real[kind]+' bytes of '+kind+' and all of them may take '+most);
      }catch(error){release({resource});throw error;}
      settle(row);
      for(const kind in real)seen[level][kind]=Math.max(seen[level][kind]??0,real[kind]);
      (row.weighs??=[])[level]=real;
      row.ready={resource,revision,level,bytes:real};
      readies.add(row);tally(held,real,1,peakHeld);
    }).catch(error=>{
      if(row.loading?.token!==mine)return;
      settle(row);
      report(row,{revision,level},String(error?.message??error));
    });
  };
  const drop=(row,which)=>{
    const {bytes}=row[which];
    release(row[which]);
    tally(held,bytes,-1);
    row[which]=undefined;
    if(which==='resident'){residents.delete(row);tally(resident,bytes,-1);row.evict=undefined;}else readies.delete(row);
    stale=true;
  };
  const cancel=row=>{
    if(row.loading){row.loading.controller.abort();settle(row);stats.cancelled++;}
    if(row.ready){drop(row,'ready');stats.cancelled++;}
  };
  // What a version of a cell takes: what it took when it was here, whatever was said of it; else as much as is said,
  // or as the biggest seen of its level.
  const expected=(row,level)=>row.weighs?.[level]??readBytes(bytesOf?.([...row.cell],{revision:row.revision,...(levels?{level}:{})})??seen[level]);
  const growth=(row,bytes)=>Object.fromEntries(limits.map(([kind])=>[kind,row.resident?Math.max(0,(bytes[kind]??0)-(row.resident.bytes[kind]??0)):bytes[kind]??0]));
  // Who has a place, and how fine: everything that is asked for at its coarsest, nearest first, while it fits; then
  // each as fine as it is near, nearest first again, with the memory that is left. It depends on nothing but where
  // the centres are and what cells weigh, so that it does not come and go by itself.
  const plan=()=>{
    for(const set of [residents,loadings,readies])for(const row of set){row.planned=false;row.evict=row.withdrawn;row.want=row.resident?.level??levelFor(row,row.d);}
    const coarsest=radii.length-1, room=Object.fromEntries(limits), fits=need=>limits.every(([kind])=>(need(kind)??0)<=0||need(kind)<=room[kind]), take=need=>{for(const [kind] of limits)room[kind]-=need(kind)??0;};
    let places=maxResident;
    for(const row of wanted){
      row.want=levelFor(row,row.d);row.planned=false;
      if(places<=0)continue;
      if(limits.length){
        const least=expected(row,coarsest), need=kind=>least[kind];
        if(!fits(need)){row.want=row.resident?.level??row.want;continue;}
        take(need);row.finest=row.want;row.want=coarsest;
      }
      row.planned=true;places--;
    }
    if(limits.length)for(const row of wanted)if(row.planned&&row.finest<coarsest){
      const least=expected(row,coarsest);
      for(let level=row.finest;level<coarsest;level++){
        const bytes=expected(row,level), need=kind=>(bytes[kind]??0)-(least[kind]??0);
        if(fits(need)){take(need);row.want=level;break;}
      }
    }
  };
  const told=(row,{revision,level})=>({cell:[...row.cell],revision,...(levels?{level}:{})});
  // After a move: how far each cell is now, what is asked for, nearest first, and what lies behind. A cell that is far
  // and empty is forgotten with its failure, unless its source has changed: its revision is all that says so.
  const survey=()=>{
    const around=new Set();
    for(const [fi,fj] of foci)for(let i=fi-loadRadius;i<=fi+loadRadius;i++)for(let j=fj-loadRadius;j<=fj+loadRadius;j++)around.add(entry([i,j]));
    for(const [key,row] of cells){
      row.d=distance(row.cell);
      if(row.d<=keepRadius)continue;
      cancel(row);
      if(row.resident)continue;
      row.failed=undefined;
      if(row.revision===0)cells.delete(key);
    }
    wanted=[...around].sort(order);
    moved=false;
  };

  return {
    cellOf:position=>[Math.round(position[0]/cellSize),Math.round(position[1]/cellSize)],
    /** Move the centre of interest to a world position [x, z], or to several. */
    focus(position){
      alive();
      const many=Array.isArray(position)&&Array.isArray(position[0]), points=many?position:[position];
      if(!int(points.length,1,64)||!points.every(isPoint))fail('focus must be [x, z], or one to sixty-four of them');
      const next=points.map(([x,z])=>[Math.round(x/cellSize),Math.round(z/cellSize)]);
      if(next.length!==foci.length||next.some((cell,k)=>cell[0]!==foci[k][0]||cell[1]!==foci[k][1])){foci=next;moved=stale=true;}
      return many?next.map(cell=>[...cell]):[...next[0]];
    },
    /** Mark a cell as changed at its source: it is prepared again and replaces the resident version on a later commit. */
    invalidate(cell){
      alive();
      if(!Array.isArray(cell)||cell.length!==2||!cell.every(v=>int(v,-1e6,1e6)))fail('invalid cell');
      const row=entry(cell);
      row.revision++;
      // Work in flight is for the old revision.
      cancel(row);
      row.failed=row.weighs=undefined;
      stale=true;
      return row.revision;
    },
    /** Take a resident cell out at the next commit, and do not ask for it again before it changes or has been left behind. */
    withdraw(cell,reason){
      alive();
      const row=cells.get(keyOf(cell));
      if(!row?.resident)return false;
      cancel(row);
      report(row,row.resident,String(reason));
      row.evict=row.withdrawn=true;
      return true;
    },
    /** Cancel what left the keep radius and start what the budget allows, nearest first. Synchronous. */
    pump(){
      alive();
      if(!stale)return {...last};
      if(moved)survey();
      plan();
      // What is on its way for a level that nobody wants any more, under a cell that shows something; and what came,
      // found no room and has no place in the plan: another may be waiting for it to leave.
      for(const row of [...loadings,...readies])if(!suits(row,row.loading??row.ready)||row.ready?.short&&!row.planned)cancel(row);
      // Cells that hold anything at all; new cells being prepared; resident cells whose next version is being
      // prepared or waits for its commit; and the memory that is left once all of them are published.
      const free=Object.fromEntries(limits.map(([kind,most])=>[kind,most-(resident[kind]??0)])), take=need=>{for(const [kind] of limits)free[kind]-=need[kind];};
      let occupied=residents.size, arriving=0, replacing=0, blocked=0;
      for(const row of loadings){take(growth(row,row.loading.bytes));if(row.resident)replacing++;else{occupied++;arriving++;}}
      for(const row of readies){take(growth(row,row.ready.bytes));if(row.resident)replacing++;else occupied++;}
      const crowd=[];
      for(const row of wanted){
        if(row.ready?.short){crowd.push({row,need:growth(row,{}),cell:0});continue;}
        const current=row.resident?.revision===row.revision&&row.resident.level===row.want;
        if(current||row.loading||row.ready||row.withdrawn||row.failed===version({revision:row.revision,level:row.want}))continue;
        if(!row.planned){blocked++;continue;}
        // A new version of a resident cell has a budget of its own (`maxReplacing`): while both versions
        // exist it holds one resource more, but asking for it neither makes another cell leave nor takes
        // the loading slot of a cell that is arriving. A new cell needs a slot and room among the cells
        // held, and may retire a spare one. What makes either bigger needs room in memory.
        const bytes=limits.length?expected(row,row.want):{}, need=growth(row,bytes);
        const noSlot=row.resident?replacing>=maxReplacing:arriving>=maxLoading;
        const noPlace=!row.resident&&occupied>=maxResident, noMemory=limits.some(([kind])=>need[kind]>0&&need[kind]>free[kind]);
        if(noSlot||noPlace||noMemory){
          blocked++;
          if(noPlace||noMemory)crowd.push({row,need,cell:noPlace?1:0});
          continue;
        }
        start(row,bytes);take(need);
        if(row.resident)replacing++;else{occupied++;arriving++;}
      }
      // No room: at the next commit, cells that have no place in the plan leave, the farthest first. A cell that only
      // waits for a loading slot retires nothing.
      if(crowd.length){
        const spare=[...residents].filter(row=>!row.planned&&!row.evict).sort((a,b)=>order(b,a)), behind=[...loadings,...readies].filter(row=>!row.resident&&!row.planned);
        let places=maxResident-occupied;
        const gain=({bytes})=>{places++;for(const [kind] of limits)free[kind]+=bytes[kind]??0;};
        for(const {row,need,cell} of crowd){
          const lacks=()=>places<cell||limits.some(([kind])=>free[kind]<need[kind]);
          while(lacks()&&spare.length){const victim=spare.shift();victim.evict=true;gain(victim.resident);}
          // What is on its way for the others will leave as well, once it is here. Failing that, it waits for those
          // that are being made coarser; a version that is ready and has no room is not kept for that.
          while(lacks()&&behind.length){const other=behind.shift();gain(other.loading??other.ready);}
          if(lacks()){if(row.ready)cancel(row);continue;}
          places-=cell;take(need);
        }
      }
      stale=false;
      last={loading:loadings.size,ready:readies.size,resident:residents.size,blocked};
      return {...last};
    },
    /** Resolves when every request now in flight has settled. */
    async settled(){await Promise.all([...loadings].map(row=>row.loading.done));},
    /** The cells within the load radius that are not resident, nearest first. */
    missing(){
      const out=new Map();
      for(const [fi,fj] of foci)for(let i=fi-loadRadius;i<=fi+loadRadius;i++)for(let j=fj-loadRadius;j<=fj+loadRadius;j++)
        if(!cells.get(i+','+j)?.resident)out.set(i+','+j,{cell:[i,j],d:distance([i,j])});
      return [...out.values()].sort(order).map(({cell})=>cell);
    },
    /**
     * Publish at a tick boundary. `apply({tick, added, removed, failed})` is
     * called once, synchronously; the host makes its own change there (for
     * example one world step with births and removals). If it throws,
     * nothing is published. It may return `{refused: [{cell, reason}]}`: those
     * versions are released, and what they were to replace stays. Removed
     * resources are disposed after it returns.
     */
    commit(tick,apply=()=>{},{publish=maxPublishing,retire=maxRetiring}={}){
      alive();
      if(committing)fail('commit is not re-entrant');
      if(!int(tick,lastTick+1,0x7fffffff))fail('commit tick must increase');
      const leaving=[], incoming=[], room={};
      for(const row of residents){row.d=distance(row.cell);if(row.d>keepRadius||row.evict)leaving.push(row);}
      // The farthest go first, the nearest come first, as many as one tick takes.
      if(leaving.length>retire)leaving.sort((a,b)=>order(b,a)).splice(Math.max(0,retire));
      const gone=new Set(leaving);
      for(const [kind,most] of limits)room[kind]=most-(resident[kind]??0)+leaving.reduce((sum,row)=>sum+(row.resident.bytes[kind]??0),0);
      const waiting=[], more=(row,kind)=>(row.ready.bytes[kind]??0)-(row.resident&&!gone.has(row)?row.resident.bytes[kind]??0:0);
      for(const row of readies){row.d=distance(row.cell);if(row.d<=keepRadius&&row.ready.revision===row.revision)waiting.push({row,grows:limits.some(([kind])=>more(row,kind)>0)?1:0});}
      for(const {row} of waiting.sort((a,b)=>a.grows-b.grows||order(a.row,b.row))){
        if(incoming.length>=publish)break;
        // What is published never takes more memory than is allowed: a version that has no room yet waits for others to leave.
        if(limits.some(([kind])=>more(row,kind)>0&&more(row,kind)>room[kind])){row.ready.short=stale=true;continue;}
        for(const [kind] of limits)room[kind]-=more(row,kind);
        incoming.push(row);
      }
      incoming.sort(byCell);leaving.sort(byCell);
      // A cell that leaves while its next version arrives is replaced by it.
      const going=leaving.filter(row=>!incoming.includes(row));
      const change={tick,
        added:incoming.map(row=>({...told(row,row.ready),resource:row.ready.resource,replaces:row.resident?.resource})),
        removed:going.map(row=>({...told(row,row.resident),resource:row.resident.resource})),
        failed:failures.map(row=>({...row,cell:[...row.cell]}))};
      const known=failures.length;
      let verdict;
      committing=true;
      try{verdict=apply(change);}finally{committing=false;}
      lastTick=tick;
      failures.splice(0,known);
      const refused=new Map((verdict?.refused??[]).map(({cell,reason})=>[keyOf(cell),String(reason)]));
      const removed=change.removed.map(({cell})=>cell), added=[], failed=change.failed;
      for(const row of going){drop(row,'resident');row.withdrawn=undefined;stats.evicted++;}
      for(const row of incoming){
        const reason=refused.get(keyOf(row.cell)), candidate=row.ready;
        if(reason!==undefined){
          drop(row,'ready');report(row,candidate,reason);
          failed.push(failures.pop());
          continue;
        }
        if(row.resident){drop(row,'resident');stats.replaced++;}
        added.push(told(row,row.ready));
        row.resident=row.ready;row.ready=undefined;readies.delete(row);residents.add(row);
        tally(resident,row.resident.bytes,1,peakResident);
        stats.published++;stale=true;
      }
      // A candidate that is no longer wanted is released, never published.
      for(const row of [...readies])if(distance(row.cell)>keepRadius||row.ready.revision!==row.revision){drop(row,'ready');stats.cancelled++;}
      stats.peakResident=Math.max(stats.peakResident,residents.size);
      return {tick,added,removed,failed};
    },
    resident:()=>[...residents].sort(byCell).map(row=>told(row,row.resident)),
    stats:()=>({...stats,resident:residents.size,loading:loadings.size,ready:readies.size,
      bytes:Object.fromEntries(Object.keys({...held,...resident}).sort().map(kind=>[kind,{resident:resident[kind]??0,held:held[kind]??0,peakResident:peakResident[kind]??0,peakHeld:peakHeld[kind]??0}]))}),
    /** Abort everything in flight and release every resource still held. */
    close(){
      if(closed)return;
      closed=true;
      for(const row of cells.values()){
        cancel(row);
        if(row.resident)drop(row,'resident');
      }
    },
  };
}
