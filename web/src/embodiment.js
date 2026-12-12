// Memory belongs to the host. A controller can neither supply evidence nor
// select the source, horizon, or database of another actor.
const scopeId = value => typeof value === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(value);
const entityId = value => typeof value === 'string' && value.length <= 64 && /^[a-z0-9]+([-.][a-z0-9]+)*$/.test(value);
const vector = (a,size) => Array.isArray(a) && a.length === size && Array.from(a).every(Number.isFinite);
const validTick = tick => Number.isSafeInteger(tick) && tick >= 0;
const checkLimit = limit => {
  if (!Number.isInteger(limit) || limit < 1 || limit > 32) throw new RangeError('Expected 1–32 percepts');
};

// World allows 128 actors and 256 bodies. The observer never sees itself.
function percept(source,actorId,observation) {
  const {tick,self,visible} = observation ?? {};
  if (!validTick(tick) || self?.id !== actorId || !Array.isArray(visible) || visible.length > 383)
    throw new TypeError('Invalid actor observation');
  const seen = new Set();
  function pose(p) {
    if (!entityId(p?.id) || seen.has(p.id) || !vector(p.position,3) || !vector(p.rotation,4))
      throw new TypeError('Invalid observed pose');
    seen.add(p.id);
    return {id:p.id,position:[...p.position],rotation:[...p.rotation]};
  }
  return {id:source+'/'+tick,observation:{tick,self:pose(self),visible:Array.from(visible,pose)}};
}

export function bindActorMemory(world,{worldId,sessionId,actorId,store}) {
  if (!scopeId(worldId) || !scopeId(sessionId) || !entityId(actorId) ||
      typeof store?.append !== 'function' || typeof store?.recent !== 'function')
    throw new TypeError('Missing or invalid actor memory binding');
  const actor = world.actor(actorId);
  const source = 'this.percept/1/'+worldId+'/'+sessionId+'/'+actorId;
  return {
    async remember() {
      // Capture synchronously. Simulation may advance during the commit.
      const event = percept(source,actorId,actor.observe());
      const tick = event.observation.tick;
      if (tick !== world.tick) throw new Error('Stale percept');
      await store.append({source,tick,data:JSON.stringify(event)});
      return event;
    },
    async recall(limit=8) {
      checkLimit(limit);
      const through = world.tick;
      const rows = await store.recent(source,through,limit);
      if (!Array.isArray(rows) || rows.length > limit) throw new Error('Invalid memory result');
      let last = Infinity;
      return Array.from(rows,row => {
        if (row?.source !== source || !validTick(row.tick) || row.tick > through || row.tick >= last ||
            typeof row.data !== 'string' || row.data.length > 262144)
          throw new Error('Invalid percept scope, order or size');
        last = row.tick;
        const stored = JSON.parse(row.data);
        const event = percept(source,actorId,stored?.observation);
        if (stored.id !== event.id || row.tick !== event.observation.tick)
          throw new Error('Percept identity mismatch');
        return event;
      });
    },
  };
}

// A single writer owns this database handle. Serialize even if several hosts
// bind the same handle. An unsuccessful write must not poison later retries.
const pending = new WeakMap();
function serialize(db,operation) {
  const result = (pending.get(db) ?? Promise.resolve()).then(operation);
  pending.set(db,result.then(() => {},() => {}));
  return result;
}

// Structural dependency on @obrain-db/js. No database or credentials are
// imported into the renderer, worker or World implementation.
export function createObrainPerceptStore(db) {
  if (typeof db?.execute !== 'function' || typeof db.createNode !== 'function' || typeof db.checkpoint !== 'function')
    throw new TypeError('Expected an Obrain database handle');
  const match = 'MATCH (p:WorldPercept) WHERE p._agent = $agent AND p._tick ';
  const fields = ' RETURN p._uuid AS eventId, p._agent AS sourceId, p._tick AS t, p._data AS payload';
  function unpack(row) {
    if (row.eventId !== row.sourceId+'/'+row.t) throw new Error('Invalid stored percept key');
    return {source:row.sourceId,tick:row.t,data:row.payload};
  }
  return {
    append({source,tick,data}) {
      return serialize(db,async () => {
        const rows = (await db.execute(match+'= $tick'+fields+' LIMIT 2',{agent:source,tick})).toArray().map(unpack);
        if (!rows.length) db.createNode(['WorldPercept'],{
          _uuid:source+'/'+tick,_agent:source,_tick:tick,_data:data,
        });
        else if (rows.length !== 1 || rows[0].source !== source || rows[0].tick !== tick || rows[0].data !== data)
          throw new Error('Conflicting percept for this actor and tick');
        // Retry durability even when a previous checkpoint threw after insertion.
        db.checkpoint();
      });
    },
    recent(source,through,limit) {
      checkLimit(limit);
      return serialize(db,async () => {
        const result = await db.execute(match+'<= $through'+fields+' ORDER BY t DESC LIMIT '+limit,{agent:source,through});
        return result.toArray().map(unpack);
      });
    },
  };
}
