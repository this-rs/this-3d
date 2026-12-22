// A versioned port between two solvers that exchange one conserved quantity.
// Each side keeps its own state and its own step; the port holds the clock,
// asks a law how much passes at every fine tick, lets each side step on its
// own period, checks both sides of the account and publishes the two new
// states together or not at all. It knows nothing of water, cloth or bodies.
import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';

export const PORT_FORMAT='this.coupling-port/1';
/** Exchanged quantities the port admits. Tags are compared, never converted. */
export const PORT_UNITS=Object.freeze(['kg·m/s','kg','m³','J','mol']);
export const MAX_PORT_STRIDE=64, MAX_PORT_WINDOW=256, MAX_PORT_CHANNELS=65536, MAX_PORT_TICK=0x7fffffff;
// How far a sum may sit from what the account says, as a share of the amounts that entered it.
const LEDGER_SHARE=1e-9;

const fail=message=>{throw new RangeError('coupling port: '+message);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
const name=(value,label)=>{if(typeof value!=='string'||value.length<1||value.length>96)fail('invalid '+label);return value;};
const gcd=(a,b)=>{while(b!==0)[a,b]=[b,a%b];return a;};
// An identity for a checkpoint to name its port; not a security digest.
const digest=text=>{
  let a=0x811c9dc5, b=0x9747b28c;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,0x01000193);b=Math.imul(b^c,0x5bd1e995);b^=b>>>13;}
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
};
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};

function readSide(side,dt,unit,reads,index){
  const label='sides['+index+']';
  if(!plain(side))fail('expected '+label);
  const id=name(side.id,label+'.id');
  if(side.unit!==unit)fail('incompatible exchange units: '+id+' exchanges '+String(side.unit)+', the port '+unit);
  if(side.observes!==reads)fail('incompatible observables: '+id+' shows '+String(side.observes)+', the law reads '+reads);
  if(!finite(side.period,1e-6,60))fail('invalid '+label+'.period');
  const stride=Math.round(side.period/dt);
  if(!int(stride,1,MAX_PORT_STRIDE)||Math.abs(stride*dt-side.period)>1e-12*side.period)fail(id+' must step a whole number of fine ticks, at most '+MAX_PORT_STRIDE);
  if(!int(side.channels,1,MAX_PORT_CHANNELS))fail('invalid '+label+'.channels');
  if(!plain(side.resolution)||Object.keys(side.resolution).length>16||!Object.values(side.resolution).every(value=>finite(value,-1e12,1e12)))fail('invalid '+label+'.resolution');
  name(side.identity,label+'.identity');
  for(const method of ['initial','view','advance','encode','decode'])if(typeof side[method]!=='function')fail(id+' lacks '+method+'()');
  for(const method of ['amount','supplied','measure'])if(side[method]!==undefined&&typeof side[method]!=='function')fail('invalid '+id+'.'+method);
  if((side.amount===undefined)!==(side.supplied===undefined))fail(id+' must give amount() and supplied() together');
  return {side,id,stride,verified:side.amount!==undefined,
    card:{id,unit,observes:reads,period:side.period,stride,channels:side.channels,resolution:{...side.resolution},identity:side.identity}};
}

/**
 * `advance(expectedTick, {limits})` runs one window: the least common multiple of the two strides, in fine ticks.
 * A side may refuse (throw) from `advance`; so may the port, when the law is not conservative or a side's account
 * does not close. In every such case nothing is published and the same call can be made again.
 */
export function createCouplingPort(config,options={}){
  only(config,['dt','quantity','sides','law'],'port');
  only(options,['checkpoint','checkpointMigration'],'options');
  const {dt,quantity,sides,law}=config;
  if(!finite(dt,1e-6,1))fail('dt must be 1e-6 to 1 s');
  only(quantity,['name','unit'],'quantity');
  name(quantity.name,'quantity.name');
  if(!PORT_UNITS.includes(quantity.unit))fail('unknown exchange unit '+String(quantity.unit));
  if(!plain(law)||typeof law.exchange!=='function')fail('expected a law with exchange()');
  name(law.id,'law.id');
  // One observable for both sides, or one for each: what the law reads of the first side, then of the second.
  const pair=Array.isArray(law.reads);
  if(pair&&law.reads.length!==2)fail('law.reads names one observable, or one for each side');
  const reads=pair?[...law.reads]:[law.reads,law.reads];
  reads.forEach(read=>name(read,'law.reads'));
  if(!Array.isArray(sides)||sides.length!==2)fail('a port joins exactly two sides');
  const rows=sides.map((side,index)=>readSide(side,dt,quantity.unit,reads[index],index));
  if(rows[0].id===rows[1].id)fail('the two sides need distinct ids');
  const window=rows[0].stride/gcd(rows[0].stride,rows[1].stride)*rows[1].stride;
  if(window>MAX_PORT_WINDOW)fail('the two periods meet only every '+window+' fine ticks; at most '+MAX_PORT_WINDOW);
  const manifest=freeze({format:PORT_FORMAT,dt,window,quantity:{name:quantity.name,unit:quantity.unit},law:{id:law.id,reads:pair?reads:reads[0]},sides:rows.map(row=>row.card)});
  const signature=digest(JSON.stringify(manifest));

  let tick=0, committed=rows.map(row=>row.side.initial());
  const ledger={transferred:0,residual:[0,0],worst:[0,0]};
  let disposed=false;
  const alive=()=>{if(disposed)throw new Error('coupling port is disposed');};
  const into=rows.map(row=>new Float64Array(row.side.channels)), pending=rows.map(row=>new Float64Array(row.side.channels));
  const quantityOf=(row,state,method)=>{
    const value=row.side[method](state);
    if(!finite(value,-1e18,1e18))fail(row.id+'.'+method+'() is not a finite amount');
    return value;
  };

  function advance(expectedTick,stepOptions={}){
    alive();
    if(expectedTick!==tick)fail('stale tick: the port is at '+tick);
    if(tick>=MAX_PORT_TICK)fail('the clock is exhausted');
    only(stepOptions,['limits'],'advance options');
    const limits=stepOptions.limits??{};
    only(limits,rows.map(row=>row.id),'limits');
    const staged=[committed[0],committed[1]], views=[rows[0].side.view(staged[0]),rows[1].side.view(staged[1])];
    const received=[0,0], gross=[0,0];
    pending[0].fill(0);pending[1].fill(0);
    for(let fine=0;fine<window;fine++){
      into[0].fill(0);into[1].fill(0);
      law.exchange(views[0],views[1],dt,into[0],into[1]);
      const sum=[0,0], size=[0,0];
      for(let s=0;s<2;s++)for(let c=0;c<into[s].length;c++){
        const amount=into[s][c];
        if(!Number.isFinite(amount))fail('the law gave a non-finite amount');
        sum[s]+=amount;size[s]+=Math.abs(amount);pending[s][c]+=amount;
      }
      // What one side receives the other gives: an exchange that makes or loses the quantity is refused.
      if(Math.abs(sum[0]+sum[1])>LEDGER_SHARE*(size[0]+size[1]))fail('the exchange is not conservative');
      for(let s=0;s<2;s++){
        received[s]+=sum[s];gross[s]+=size[s];
        if((fine+1)%rows[s].stride!==0)continue;
        staged[s]=rows[s].side.advance(staged[s],pending[s],limits[rows[s].id]);
        views[s]=rows[s].side.view(staged[s]);
        pending[s].fill(0);
      }
    }
    // Each side's own account: what it holds changed by what it received and by what it says it took from elsewhere.
    const residual=[0,0];
    for(let s=0;s<2;s++){
      if(!rows[s].verified)continue;
      const before=quantityOf(rows[s],committed[s],'amount'), after=quantityOf(rows[s],staged[s],'amount');
      const outside=quantityOf(rows[s],staged[s],'supplied')-quantityOf(rows[s],committed[s],'supplied');
      residual[s]=after-before-received[s]-outside;
      if(Math.abs(residual[s])>LEDGER_SHARE*(Math.abs(before)+Math.abs(after)+gross[s]+Math.abs(outside)))fail('the account of '+rows[s].id+' does not close');
    }
    // One publication: both states, the clock and the ledger.
    committed=staged;
    tick++;
    ledger.transferred+=received[1];
    for(let s=0;s<2;s++){ledger.residual[s]+=residual[s];ledger.worst[s]=Math.max(ledger.worst[s],Math.abs(residual[s]));}
    return {tick,transferred:received[1],residual:rows.map((row,s)=>row.verified?residual[s]:null)};
  }

  const copyLedger=()=>({transferred:ledger.transferred,residual:[...ledger.residual],worst:[...ledger.worst]});
  const api={
    manifest,signature,
    get tick(){return tick;},
    /** Seconds since the start: whole windows only. */
    get time(){return tick*window*dt;},
    advance,
    /** A detached copy of one side's committed state, in that side's own encoding. */
    side(id){
      alive();
      const s=rows.findIndex(row=>row.id===id);
      if(s<0)fail('unknown side '+String(id));
      return rows[s].side.encode(committed[s]);
    },
    /** Resolution, measures and account of each side, and what has passed from the first to the second. */
    report(){
      alive();
      return {tick,time:tick*window*dt,quantity:{...manifest.quantity},transferred:ledger.transferred,
        sides:rows.map((row,s)=>({id:row.id,period:row.side.period,stride:row.stride,resolution:{...row.side.resolution},verified:row.verified,
          residual:row.verified?ledger.residual[s]:null,worstResidual:row.verified?ledger.worst[s]:null,
          ...(row.side.measure?{measure:row.side.measure(committed[s])}:{})}))};
    },
    checkpoint(){
      alive();
      return {format:PORT_FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(PORT_FORMAT),port:signature,tick,sides:rows.map((row,s)=>row.side.encode(committed[s])),ledger:copyLedger()};
    },
    dispose(){disposed=true;},
  };
  if(options.checkpoint!==undefined){
    const saved=options.checkpoint;
    only(saved,['format','producer','stateCodec','port','tick','sides','ledger'],'checkpoint');
    admitNumericCheckpoint(saved,PORT_FORMAT,options.checkpointMigration);
    if(saved.port!==signature)fail('this checkpoint belongs to another port');
    if(!int(saved.tick,0,MAX_PORT_TICK)||!Array.isArray(saved.sides)||saved.sides.length!==2)fail('invalid checkpoint');
    only(saved.ledger,['transferred','residual','worst'],'checkpoint.ledger');
    const pair=list=>Array.isArray(list)&&list.length===2&&list.every(value=>finite(value,-1e18,1e18));
    if(!finite(saved.ledger.transferred,-1e18,1e18)||!pair(saved.ledger.residual)||!pair(saved.ledger.worst))fail('invalid checkpoint ledger');
    // Both sides decode before anything is kept: a second side that refuses leaves the fresh port as it was.
    const restored=rows.map((row,s)=>row.side.decode(saved.sides[s],options.checkpointMigration));
    committed=restored;tick=saved.tick;
    ledger.transferred=saved.ledger.transferred;ledger.residual=[...saved.ledger.residual];ledger.worst=[...saved.ledger.worst];
  }
  return api;
}
