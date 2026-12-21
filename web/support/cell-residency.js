// Which cells of a partitioned world should be resident around a moving
// focus, loaded asynchronously under a budget and published together at a
// tick boundary. The host supplies `prepare` and applies each commit; this
// module owns the bookkeeping and the lifetime of what `prepare` returned.
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const fail=message=>{throw new TypeError('cell residency: '+message);};
const keyOf=([i,j])=>i+','+j;

export function createCellResidency({cellSize,loadRadius,keepRadius=loadRadius+1,maxResident,maxLoading=4,maxReplacing=1,prepare}={}){
  if(!(typeof cellSize==='number'&&cellSize>0&&cellSize<=1e6)||!int(loadRadius,0,8)||!int(keepRadius,loadRadius,16)||
     !int(maxLoading,1,64)||!int(maxReplacing,1,64)||typeof prepare!=='function')fail('invalid options');
  // Everything inside the load radius must fit, or the focus could never be covered.
  if(!int(maxResident,(2*loadRadius+1)**2,4096))fail('maxResident must hold the whole load radius');
  const cells=new Map(), failures=[];
  const stats={started:0,published:0,replaced:0,evicted:0,cancelled:0,discarded:0,failed:0,disposed:0,peakResident:0,peakHeld:0,peakLoading:0};
  let focus=[0,0], lastTick=-1, token=0, closed=false, committing=false;
  const distance=([i,j])=>Math.max(Math.abs(i-focus[0]),Math.abs(j-focus[1]));
  const entry=cell=>{
    const key=keyOf(cell);
    if(!cells.has(key))cells.set(key,{cell:[...cell],revision:0});
    return cells.get(key);
  };
  const release=resource=>{stats.disposed++;resource.dispose();};
  const count=field=>{let n=0;for(const row of cells.values())if(row[field])n++;return n;};
  const held=()=>count('resident')+count('loading')+count('ready');
  // Cells that hold anything at all; new cells being prepared; resident cells whose next revision is being
  // prepared or waits for its commit.
  const occupied=()=>{let n=0;for(const row of cells.values())if(row.resident||row.loading||row.ready)n++;return n;};
  const arriving=()=>{let n=0;for(const row of cells.values())if(row.loading&&!row.resident)n++;return n;};
  const replacing=()=>{let n=0;for(const row of cells.values())if(row.resident&&(row.loading||row.ready))n++;return n;};
  const order=(a,b)=>distance(a.cell)-distance(b.cell)||a.cell[0]-b.cell[0]||a.cell[1]-b.cell[1];
  const alive=()=>{if(closed)throw new Error('cell residency is closed');};
  const start=row=>{
    const mine=++token, controller=new AbortController(), revision=row.revision;
    row.loading={token:mine,controller,revision};
    row.failed=undefined;
    stats.started++;
    stats.peakLoading=Math.max(stats.peakLoading,count('loading'));
    stats.peakHeld=Math.max(stats.peakHeld,held());
    row.loading.done=Promise.resolve().then(()=>prepare([...row.cell],{signal:controller.signal,revision})).then(resource=>{
      if(resource===null||typeof resource!=='object'||typeof resource.dispose!=='function')throw new TypeError('prepare must return an object with dispose()');
      // A result that arrives after its request was cancelled or superseded is never installed.
      if(row.loading?.token!==mine){stats.discarded++;release(resource);return;}
      row.loading=undefined;
      row.ready={resource,revision};
    }).catch(error=>{
      if(row.loading?.token!==mine)return;
      row.loading=undefined;
      row.failed=String(error?.message??error);
      stats.failed++;
      failures.push({cell:[...row.cell],revision,reason:row.failed});
    });
  };
  const cancel=row=>{
    if(row.loading){row.loading.controller.abort();row.loading=undefined;stats.cancelled++;}
    if(row.ready){release(row.ready.resource);row.ready=undefined;stats.cancelled++;}
  };
  return {
    cellOf:position=>[Math.round(position[0]/cellSize),Math.round(position[1]/cellSize)],
    /** Move the centre of interest to a world position [x, z]. */
    focus(position){
      alive();
      if(!Array.isArray(position)||position.length!==2||!position.every(Number.isFinite))fail('focus must be [x, z]');
      focus=[Math.round(position[0]/cellSize),Math.round(position[1]/cellSize)];
      return [...focus];
    },
    /** Mark a cell as changed at its source: it is prepared again and replaces the resident version on a later commit. */
    invalidate(cell){
      alive();
      if(!Array.isArray(cell)||cell.length!==2||!cell.every(v=>int(v,-1e6,1e6)))fail('invalid cell');
      const row=entry(cell);
      row.revision++;
      // Work in flight is for the old revision.
      cancel(row);
      row.failed=undefined;
      return row.revision;
    },
    /** Cancel what left the keep radius and start what the budget allows, nearest first. Synchronous. */
    pump(){
      alive();
      for(const row of cells.values())if(distance(row.cell)>keepRadius)cancel(row);
      const wanted=[];
      for(let i=focus[0]-loadRadius;i<=focus[0]+loadRadius;i++)for(let j=focus[1]-loadRadius;j<=focus[1]+loadRadius;j++)wanted.push(entry([i,j]));
      wanted.sort(order);
      let blocked=0, crowded=0;
      for(const row of wanted){
        const current=row.resident?.revision===row.revision;
        if(current||row.loading||row.ready||row.failed!==undefined)continue;
        // A new revision of a resident cell has a budget of its own (`maxReplacing`): while both versions
        // exist it holds one resource more, but asking for it neither makes another cell leave nor takes
        // the loading slot of a cell that is arriving. A new cell needs a slot and room among the cells
        // held, and may retire a spare one.
        const noSlot=!row.resident&&arriving()>=maxLoading;
        const noRoom=row.resident?replacing()>=maxReplacing:occupied()>=maxResident;
        if(noSlot||noRoom){
          blocked++;
          if(noRoom&&!row.resident)crowded++;
          continue;
        }
        start(row);
      }
      // No room for a new cell: retire the farthest cells nobody asked for at the next commit.
      // A cell that only waits for a loading slot retires nothing.
      if(crowded){
        const spare=[...cells.values()].filter(row=>row.resident&&distance(row.cell)>loadRadius&&!row.evict).sort((a,b)=>order(b,a));
        for(const row of spare.slice(0,crowded))row.evict=true;
      }
      return {loading:count('loading'),ready:count('ready'),resident:count('resident'),blocked};
    },
    /** Resolves when every request now in flight has settled. */
    async settled(){await Promise.all([...cells.values()].map(row=>row.loading?.done));},
    /**
     * Publish at a tick boundary. `apply({tick, added, removed, failed})` is
     * called once, synchronously; the host makes its own change there (for
     * example one world step with births and removals). If it throws,
     * nothing is published. Removed resources are disposed after it returns.
     */
    commit(tick,apply=()=>{}){
      alive();
      if(committing)fail('commit is not re-entrant');
      if(!int(tick,lastTick+1,0x7fffffff))fail('commit tick must increase');
      const rows=[...cells.values()].sort((a,b)=>a.cell[0]-b.cell[0]||a.cell[1]-b.cell[1]);
      const incoming=rows.filter(row=>row.ready&&distance(row.cell)<=keepRadius&&row.ready.revision===row.revision);
      const leaving=rows.filter(row=>row.resident&&(distance(row.cell)>keepRadius||row.evict));
      const change={tick,
        added:incoming.map(row=>({cell:[...row.cell],revision:row.ready.revision,resource:row.ready.resource,replaces:row.resident?.resource})),
        removed:leaving.map(row=>({cell:[...row.cell],revision:row.resident.revision,resource:row.resident.resource})),
        failed:failures.map(row=>({...row,cell:[...row.cell]}))};
      committing=true;
      try{apply(change);}finally{committing=false;}
      lastTick=tick;
      failures.length=0;
      for(const row of leaving){release(row.resident.resource);row.resident=undefined;row.evict=undefined;stats.evicted++;}
      for(const row of incoming){
        if(row.resident){release(row.resident.resource);stats.replaced++;}
        row.resident=row.ready;row.ready=undefined;stats.published++;
      }
      // A candidate that is no longer wanted is released, never published.
      for(const row of rows)if(row.ready&&(distance(row.cell)>keepRadius||row.ready.revision!==row.revision)){release(row.ready.resource);row.ready=undefined;stats.cancelled++;}
      for(const [key,row] of cells)if(!row.resident&&!row.loading&&!row.ready&&row.failed===undefined&&distance(row.cell)>keepRadius&&row.revision===0)cells.delete(key);
      stats.peakResident=Math.max(stats.peakResident,count('resident'));
      return {tick,added:change.added.map(({cell,revision})=>({cell,revision})),removed:change.removed.map(({cell})=>cell),failed:change.failed};
    },
    resident:()=>[...cells.values()].filter(row=>row.resident).sort((a,b)=>a.cell[0]-b.cell[0]||a.cell[1]-b.cell[1])
      .map(row=>({cell:[...row.cell],revision:row.resident.revision})),
    stats:()=>({...stats,resident:count('resident'),loading:count('loading'),ready:count('ready')}),
    /** Abort everything in flight and release every resource still held. */
    close(){
      if(closed)return;
      closed=true;
      for(const row of cells.values()){
        cancel(row);
        if(row.resident){release(row.resident.resource);row.resident=undefined;}
      }
    },
  };
}
