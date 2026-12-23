// Several solvers that exchange several conserved quantities, and publish
// together or not at all. What `coupling-port.js` does for two of them and one
// number, with three things more: any number of sides joined two by two; a
// slower side read where it has got to, not where it last was; and, for what
// pushes back at once, an exchange found by iteration, that no step makes
// unstable. One side may be the kind that cannot be undone, a World: it is
// asked last, once everything else has been.
import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';
import {PORT_UNITS} from './coupling-port.js';
import {digest} from './digest.js';

export const NETWORK_FORMAT='this.coupling-network/1';
// Those of a port, and angular momentum: all told about the origin, whoever holds it.
export const NETWORK_UNITS=Object.freeze([...PORT_UNITS,'kg·m²/s']);
export const MAX_NETWORK_SIDES=16, MAX_NETWORK_LINKS=64, MAX_NETWORK_QUANTITIES=8;
const MAX_STRIDE=64, MAX_WINDOW=256, MAX_CHANNELS=65536, MAX_TICK=0x7fffffff;
// How far a sum may sit from what the account says, as a share of the amounts that entered it.
const LEDGER_SHARE=1e-9;
// How many earlier tries the next one is mixed from. When they get no nearer, at the grain of the numbers themselves,
// the last is taken if it is off by no more than so many times what was asked.
const MEMORY=6, GRAIN=1e4, DUST=2**-50, SPECK=1e-3, PROBE=1024;

const fail=message=>{throw new RangeError('coupling network: '+message);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
const name=(value,label)=>{if(typeof value!=='string'||value.length<1||value.length>96)fail('invalid '+label);return value;};
const gcd=(a,b)=>{while(b!==0)[a,b]=[b,a%b];return a;};
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};

function readSide(side,dt,quantities,index){
  const label='sides['+index+']';
  if(!plain(side))fail('expected '+label);
  const id=name(side.id,label+'.id'), observes=name(side.observes,label+'.observes');
  if(!finite(side.period,1e-6,60))fail('invalid '+label+'.period');
  const stride=Math.round(side.period/dt);
  if(!int(stride,1,MAX_STRIDE)||Math.abs(stride*dt-side.period)>1e-12*side.period)fail(id+' must step a whole number of fine ticks, at most '+MAX_STRIDE);
  // A side of a port exchanges one quantity, which it names by its unit alone.
  let channels=side.exchanges;
  if(channels===undefined){
    const own=[...quantities.values()].filter(({unit,components})=>unit===side.unit&&components===1);
    if(own.length!==1)fail('incompatible exchange units: '+id+' exchanges '+String(side.unit));
    channels={[own[0].name]:side.channels};
  }
  if(!plain(channels)||!Object.keys(channels).length)fail('invalid '+label+'.exchanges');
  for(const [quantity,count] of Object.entries(channels)){
    if(!quantities.has(quantity))fail(id+' exchanges '+quantity+', the network does not');
    if(!int(count,1,MAX_CHANNELS))fail('invalid '+label+'.exchanges.'+quantity);
  }
  if(!plain(side.resolution)||Object.keys(side.resolution).length>16||!Object.values(side.resolution).every(value=>finite(value,-1e12,1e12)))fail('invalid '+label+'.resolution');
  name(side.identity,label+'.identity');
  for(const method of ['initial','view','advance','encode','decode'])if(typeof side[method]!=='function')fail(id+' lacks '+method+'()');
  for(const method of ['amount','supplied','scale','measure','foresee','told'])if(side[method]!==undefined&&typeof side[method]!=='function')fail('invalid '+id+'.'+method);
  if((side.amount===undefined)!==(side.supplied===undefined))fail(id+' must give amount() and supplied() together');
  if(side.last!==undefined&&typeof side.last!=='boolean')fail('invalid '+id+'.last');
  return {side,id,stride,single:side.exchanges===undefined?Object.keys(channels)[0]:null,channels,last:side.last===true,verified:side.amount!==undefined,
    card:{id,observes,period:side.period,stride,exchanges:{...channels},resolution:{...side.resolution},identity:side.identity,...(side.last?{last:true}:{})}};
}
function readLink(link,ids,rows,quantities,index){
  const label='links['+index+']';
  only(link,['between','quantity','quantities','law','after'],label);
  const {between,law,after}=link;
  if(!Array.isArray(between)||between.length!==2||!between.every(id=>ids.has(id))||between[0]===between[1])fail(label+' joins two sides of the network');
  const single=link.quantity!==undefined;
  if(single===(link.quantities!==undefined))fail(label+' names one quantity, or several');
  const names=single?[link.quantity]:link.quantities, ends=between.map(id=>ids.get(id));
  if(!Array.isArray(names)||!names.length||new Set(names).size!==names.length||!names.every(quantity=>quantities.has(quantity)&&ends.every(end=>rows[end].channels[quantity])))fail(label+' passes a quantity that both its sides exchange');
  if(!plain(law)||typeof law.exchange!=='function')fail('expected a law with exchange()');
  name(law.id,'law.id');
  const reads=Array.isArray(law.reads)?[...law.reads]:[law.reads,law.reads];
  if(reads.length!==2)fail('law.reads names one observable, or one for each side');
  reads.forEach((read,k)=>{name(read,'law.reads');if(rows[ends[k]].card.observes!==read)fail('incompatible observables: '+between[k]+' shows '+rows[ends[k]].card.observes+', the law reads '+read);});
  if(after!==undefined&&!between.includes(after))fail(label+'.after names one of its two sides');
  return {ends,names,single,law,after:after===undefined?-1:between.indexOf(after),card:{between:[...between],quantities:[...names],law:law.id,reads,...(after===undefined?{}:{after})}};
}
function readScheme(scheme='explicit'){
  if(typeof scheme==='string')scheme={kind:scheme};
  only(scheme,['kind','tolerance','most','weight'],'scheme');
  const {kind}=scheme;
  if(!['explicit','foreseen','iterated'].includes(kind))fail('a scheme is explicit, foreseen or iterated');
  if(kind!=='iterated'){if(Object.keys(scheme).length>1)fail('only an iterated scheme has a tolerance, a weight and a most');return {kind};}
  const {tolerance=1e-12,most=50,weight=.5}=scheme;
  if(!finite(tolerance,1e-15,.1)||!int(most,1,1000)||!finite(weight,.5,1))fail('invalid iterated scheme');
  return {kind,tolerance,most,weight};
}

/**
 * `advance(expectedTick, {given, windows})` runs one window, the least common multiple of the strides in fine ticks, or
 * several that are published together. Whoever refuses, a side, a law, an account, an iteration that finds no exchange,
 * nothing is published and the same call can be made again. `given[id]` is handed to that side as it is.
 */
export function createCouplingNetwork(config,options={}){
  only(config,['dt','quantities','sides','links','scheme'],'network');
  only(options,['checkpoint','checkpointMigration'],'options');
  const {dt}=config, scheme=readScheme(config.scheme);
  if(!finite(dt,1e-6,1))fail('dt must be 1e-6 to 1 s');
  if(!Array.isArray(config.quantities)||!int(config.quantities.length,1,MAX_NETWORK_QUANTITIES))fail('expected 1 to '+MAX_NETWORK_QUANTITIES+' quantities');
  const quantities=new Map();
  for(const quantity of config.quantities){
    only(quantity,['name','unit','components'],'quantity');
    name(quantity.name,'quantity.name');
    if(!NETWORK_UNITS.includes(quantity.unit))fail('unknown exchange unit '+String(quantity.unit));
    const components=quantity.components??1;
    if(!int(components,1,6)||quantities.has(quantity.name))fail('invalid quantity '+quantity.name);
    quantities.set(quantity.name,{name:quantity.name,unit:quantity.unit,components});
  }
  if(!Array.isArray(config.sides)||!int(config.sides.length,2,MAX_NETWORK_SIDES))fail('expected 2 to '+MAX_NETWORK_SIDES+' sides');
  const rows=config.sides.map((side,index)=>readSide(side,dt,quantities,index)), ids=new Map(rows.map((row,s)=>[row.id,s]));
  if(ids.size!==rows.length)fail('the sides need distinct ids');
  if(!Array.isArray(config.links)||!int(config.links.length,1,MAX_NETWORK_LINKS))fail('expected 1 to '+MAX_NETWORK_LINKS+' links');
  const links=config.links.map((link,index)=>readLink(link,ids,rows,quantities,index));
  const window=rows.reduce((all,{stride})=>all/gcd(all,stride)*stride,1), finals=rows.filter(row=>row.last);
  if(window>MAX_WINDOW)fail('the periods meet only every '+window+' fine ticks; at most '+MAX_WINDOW);
  // What cannot be undone is asked once, when all the others have agreed.
  if(finals.length>1)fail('only one side can be the last');
  if(finals.length&&finals[0].stride!==window)fail(finals[0].id+' cannot be undone: it steps once in a window');
  if(scheme.kind==='iterated'){
    if(finals.length)fail(finals[0].id+' cannot be undone, and an iteration tries more than once');
    if(window!==1)fail('an iterated network steps all its sides together');
    if(links.some(link=>link.after>=0))fail('an iterated exchange is read before and after the step of both sides');
  }
  for(const link of links)if(link.after>=0&&rows[link.ends[link.after]].last)fail('nobody can wait for '+rows[link.ends[link.after]].id+', which comes last');
  const manifest=freeze({format:NETWORK_FORMAT,dt,window,scheme:{...scheme},quantities:[...quantities.values()].map(quantity=>({...quantity})),sides:rows.map(row=>row.card),links:links.map(link=>link.card)});
  const signature=digest(JSON.stringify(manifest));

  const bankOf=row=>Object.fromEntries(Object.entries(row.channels).map(([quantity,count])=>[quantity,new Float64Array(count*quantities.get(quantity).components)]));
  const pending=rows.map(bankOf), into=links.map(({ends,names})=>ends.map(end=>Object.fromEntries(names.map(quantity=>[quantity,new Float64Array(pending[end][quantity].length)]))));
  const clear=bank=>{for(const quantity in bank)bank[quantity].fill(0);};
  const zeros=()=>rows.map(row=>Object.fromEntries(Object.keys(row.channels).map(quantity=>[quantity,Array(quantities.get(quantity).components).fill(0)])));
  let tick=0, committed=rows.map(row=>row.side.initial());
  const ledger={passed:links.map(({names})=>Object.fromEntries(names.map(quantity=>[quantity,Array(quantities.get(quantity).components).fill(0)]))),residual:zeros(),worst:zeros(),iterations:0};
  let disposed=false;
  const alive=()=>{if(disposed)throw new Error('coupling network is disposed');};

  // One evaluation of a law: what each of the two gets in this fine tick, whose sums cancel.
  function ask(link,index,views,time){
    const [a,b]=into[index], {ends,single,names,law}=link;
    clear(a);clear(b);
    const moved=law.exchange(views(ends[0]),views(ends[1]),dt,single?a[names[0]]:a,single?b[names[0]]:b,time), sums=tally(index);
    // Shares that nearly cancel leave a sum no more exact than they are: a law that adds many up says how much that was.
    if(moved!==undefined){
      only(moved,names,'what a law adds up');
      for(const quantity in moved){
        const list=moved[quantity], {components}=quantities.get(quantity);
        if(!Array.isArray(list)||list.length!==components||!list.every(v=>finite(v,0,1e18)))fail('a law adds up a finite amount of '+quantity+' for each component, signs aside');
        for(const bank of sums)bank[quantity].gross=bank[quantity].gross.map((v,c)=>Math.max(v,list[c]));
      }
    }
    for(const quantity of names)sums[0][quantity].sum.forEach((sum,c)=>{
      const other=sums[1][quantity];
      // What one side receives the other gives: an exchange that makes or loses the quantity is refused.
      if(Math.abs(sum+other.sum[c])>LEDGER_SHARE*(sums[0][quantity].gross[c]+other.gross[c]))fail('the exchange is not conservative: '+quantity+' between '+link.card.between.join(' and '));
    });
    return sums;
  }
  // What each of the two sides of a link gets, all channels together, and how much moved to make it up.
  const tally=index=>into[index].map(bank=>{
    const out={};
    for(const quantity in bank){
      const {components}=quantities.get(quantity), list=bank[quantity], sum=Array(components).fill(0), gross=Array(components).fill(0);
      for(let c=0;c<components;c++){
        let all=0, size=0;
        for(let i=c;i<list.length;i+=components){all+=list[i];size+=Math.abs(list[i]);}
        if(!Number.isFinite(size))fail('the law gave a non-finite amount');
        sum[c]=all;gross[c]=size;
      }
      out[quantity]={sum,gross};
    }
    return out;
  });
  // Booked: what each side has had of each quantity, and how much moved to make it up; what each link passed on.
  const zerosOf=passed=>passed.map(row=>Object.fromEntries(Object.entries(row).map(([quantity,list])=>[quantity,list.map(()=>0)])));
  const openBooks=()=>({received:zeros(),gross:zeros(),passed:zerosOf(ledger.passed)});
  function book(books,index,sums){
    sums.forEach((bank,k)=>{
      const s=links[index].ends[k];
      for(const quantity in bank)bank[quantity].sum.forEach((sum,c)=>{
        books.received[s][quantity][c]+=sum;books.gross[s][quantity][c]+=bank[quantity].gross[c];
        if(k===1)books.passed[index][quantity][c]+=sum;
      });
    });
  }
  const step=(row,state,bank,given)=>row.side.advance(state,row.single===null?bank:bank[row.single],given);
  const figures=(row,state,method)=>{
    const told=row.side[method](state), out={};
    for(const quantity in row.channels){
      const value=row.single===null?told[quantity]:told, {components}=quantities.get(quantity);
      if(value===undefined)continue;
      const list=components===1&&typeof value==='number'?[value]:value;
      if(!(Array.isArray(list)||list instanceof Float64Array)||list.length!==components||!Array.from(list).every(v=>finite(v,-1e18,1e18)))fail(row.id+'.'+method+'() is not a finite amount of '+quantity);
      out[quantity]=list;
    }
    return out;
  };
  // Each side's own account: what it holds changed by what it received and by what it says it took from elsewhere.
  // Rounding is told against what the sums were made of, which may cancel: a sheet that spreads has no momentum.
  const known=rows.map(()=>null);
  const accountOf=(row,state)=>{const amount=figures(row,state,'amount');return {state,amount,supplied:figures(row,state,'supplied'),scale:row.side.scale?figures(row,state,'scale'):amount};};
  function settle(row,s,from,state,books,residual,strict){
    if(!row.verified)return;
    const was=known[s]?.state===from?known[s]:accountOf(row,from), is=known[s]=accountOf(row,state);
    for(const quantity in was.amount)for(let c=0;c<was.amount[quantity].length;c++){
      const outside=is.supplied[quantity][c]-was.supplied[quantity][c], left=is.amount[quantity][c]-was.amount[quantity][c]-books.received[s][quantity][c]-outside;
      residual[s][quantity][c]=left;
      if(strict&&Math.abs(left)>LEDGER_SHARE*(Math.abs(was.scale[quantity][c])+Math.abs(is.scale[quantity][c])+books.gross[s][quantity][c]+Math.abs(outside)))fail('the account of '+row.id+' does not close: '+quantity);
    }
  }

  // Step by step: each law sees each side where it is, or, foreseen, where it has got to since its last step.
  const final=rows.findIndex(row=>row.last);
  function run(from,books,given,start){
    // A view is made when a law asks for it, and lasts until its side has moved on, or, foreseen, until it has been given
    // something: the next law then sees that too.
    const staged=[...from], made=rows.map(()=>null), touched=rows.map(()=>false);
    let fine=0;
    const views=s=>made[s]??=(()=>{
      const row=rows[s], since=fine%row.stride, {side}=row;
      return scheme.kind==='foreseen'&&side.foresee&&(since>0||touched[s])?side.foresee(staged[s],row.single===null?pending[s]:pending[s][row.single],since*dt,given[row.id]):side.view(staged[s],given[row.id]);
    })();
    pending.forEach(clear);
    const pass=(link,index,time)=>{
      book(books,index,ask(link,index,views,time));
      // A side that has already gone gives what it gave: it is booked, and nothing more happens to it.
      link.ends.forEach((s,k)=>{if(link.after!==k){
        for(const quantity of link.names){const bank=pending[s][quantity], more=into[index][k][quantity];for(let i=0;i<bank.length;i++)bank[i]+=more[i];}
        if(scheme.kind==='foreseen'&&rows[s].side.foresee){touched[s]=true;made[s]=null;}
      }});
    };
    for(;fine<window;fine++){
      const time=start+fine*dt;
      // A slower side is asked at each tick in turn, with all that it has been given since its last step.
      if(scheme.kind==='foreseen')rows.forEach((row,s)=>{if(row.side.foresee)made[s]=null;});
      links.forEach((link,index)=>{if(link.after<0)pass(link,index,time);});
      for(const [s,row] of rows.entries()){
        if((fine+1)%row.stride!==0||row.last)continue;
        staged[s]=step(row,staged[s],pending[s],given[row.id]);
        made[s]=null;touched[s]=false;clear(pending[s]);
        links.forEach((link,index)=>{if(link.after>=0&&link.ends[link.after]===s)pass(link,index,time);});
      }
    }
    return {staged};
  }
  // All together: the exchange is a share of what the laws say before the step and the rest of what they say after it.
  // The step depends on the exchange: tries are made until one gives itself back, each mixed from the last few so that
  // it is found however hard the sides push back.
  function iterate(from,books,given,start){
    const {tolerance,most,weight}=scheme;
    const flat=()=>{let size=0;for(const banks of into)for(const bank of banks)for(const quantity in bank)size+=bank[quantity].length;return new Float64Array(size);};
    const pour=(target,share)=>{let at=0;for(const banks of into)for(const bank of banks)for(const quantity in bank){const list=bank[quantity];for(let i=0;i<list.length;i++)target[at++]+=share*list[i];}};
    const feel=(source,visit)=>{let at=0;links.forEach((link,index)=>into[index].forEach((bank,k)=>{for(const quantity of link.names){const list=bank[quantity];visit(index,k,quantity,source.subarray(at,at+=list.length));}}));};
    const evaluate=(states,time)=>{const made=[], views=s=>made[s]??=rows[s].side.view(states[s],given[rows[s].id]);links.forEach((link,index)=>ask(link,index,views,time));};
    const first=flat();
    evaluate(from,start);
    pour(first,1);
    // What the laws say once the sides have stepped with this, less this.
    const attempt=guess=>{
      pending.forEach(clear);
      feel(guess,(index,k,quantity,part)=>{const bank=pending[links[index].ends[k]][quantity];for(let i=0;i<bank.length;i++)bank[i]+=part[i];});
      const staged=rows.map((row,s)=>step(row,from[s],pending[s],given[row.id])), found=new Float64Array(first.length);
      evaluate(staged,start+dt);
      pour(found,weight);
      // Measured by what the laws say before and after, which may cancel: two pushes against each other are not nothing.
      let off=0, size=0;
      for(let i=0;i<found.length;i++){const was=(1-weight)*first[i];size+=found[i]*found[i]+was*was;found[i]+=was;}
      const short=found.map((v,i)=>v-guess[i]);
      for(let i=0;i<short.length;i++)off+=short[i]*short[i];
      return {staged,short,miss:off===0?0:Math.sqrt(off/size)};
    };
    // Two that come to agree pass each other next to nothing, and the last digits of what they hold are more than that:
    // an exchange is found as well when it misses no more than those. Where the two push back hard it misses more, and
    // what can be asked is that it be no more than another choice of those digits would make it miss.
    const dust=new Float64Array(first.length), nudge=new Float64Array(first.length), held=rows.map((row,s)=>row.verified?(known[s]?.state===from[s]?known[s]:known[s]=accountOf(row,from[s])).scale:null);
    feel(dust,(index,k,quantity,part)=>{
      const {components}=quantities.get(quantity);
      for(const s of links[index].ends)if(held[s]?.[quantity])for(let i=0;i<part.length;i++)part[i]+=Math.max(DUST,SPECK*tolerance)*Math.abs(held[s][quantity][i%components]);
    });
    // One pushed one way and the other the other: together, they would see nothing of each other.
    feel(nudge,(index,k,quantity,part)=>{part.fill(k?-PROBE:PROBE);});
    nudge.forEach((way,i)=>{nudge[i]=way*dust[i];});
    const rounding=(guess,short)=>{
      if(short.every((v,i)=>Math.abs(v)<=dust[i]))return true;
      if(idle<3)return false;
      // Where no law gives anything, a pinned node, nobody can be nudged.
      const other=attempt(guess.map((v,i)=>v===0&&short[i]===0?v:v+nudge[i])).short;
      let left=0, made=0;
      for(let i=0;i<short.length;i++)if(dust[i]>0){const a=short[i]/dust[i], b=(other[i]-short[i])/dust[i];left+=a*a;made+=b*b;}
      return Math.sqrt(left)<=4/PROBE*Math.sqrt(made);
    };
    let guess=first.slice(), staged=null, tries=0, miss=0, best=Infinity, idle=0;
    const guesses=[], misses=[];
    for(;;){
      const made=attempt(guess), {short}=made;
      ({staged,miss}=made);
      tries++;
      if(miss<best/2){best=miss;idle=0;}else idle++;
      if(miss<=tolerance||(idle>=3&&miss<=GRAIN*tolerance))break;
      if(rounding(guess,short)){miss=0;break;}
      if(tries>=most||Number.isNaN(miss))fail('no exchange is found in '+tries+' tries: it is still '+miss.toExponential(1)+' off');
      guesses.push(guess);misses.push(short);
      if(guesses.length>MEMORY+1){guesses.shift();misses.shift();}
      guess=mixed(guesses,misses);
    }
    // What was exchanged is what the sides were given, to the last digit: it is that which is booked.
    feel(guess,(index,k,quantity,part)=>{into[index][k][quantity].set(part);});
    links.forEach((_,index)=>book(books,index,tally(index)));
    return {staged,tries,miss};
  }

  function advance(expectedTick,stepOptions={}){
    alive();
    if(expectedTick!==tick)fail('stale tick: the network is at '+tick);
    if(tick>=MAX_TICK-MAX_WINDOW)fail('the clock is exhausted');
    only(stepOptions,['given','windows'],'advance options');
    const {given={},windows=1}=stepOptions;
    only(given,rows.map(row=>row.id),'given');
    if(!int(windows,1,MAX_WINDOW))fail('expected 1 to '+MAX_WINDOW+' windows');
    if(final>=0&&windows>1)fail(rows[final].id+' cannot be undone: it goes one window at a time');
    const passed=zerosOf(ledger.passed), residual=zeros(), worst=zeros();
    let states=committed, tries=0, miss=0;
    for(let k=0;k<windows;k++){
      const books=openBooks(), missed=zeros(), done=(scheme.kind==='iterated'?iterate:run)(states,books,given,(tick+k)*window*dt), {staged}=done;
      rows.forEach((row,s)=>{if(!row.last)settle(row,s,states[s],staged[s],books,missed,true);});
      if(final>=0){
        staged[final]=step(rows[final],staged[final],pending[final],given[rows[final].id]);
        // It has stepped, whatever its account says: that is told, and cannot be refused any more.
        settle(rows[final],final,states[final],staged[final],books,missed,false);
      }
      states=staged;tries+=done.tries??0;miss=Math.max(miss,done.miss??0);
      links.forEach(({names},index)=>{for(const quantity of names)books.passed[index][quantity].forEach((amount,c)=>{passed[index][quantity][c]+=amount;});});
      rows.forEach((_,s)=>{for(const quantity in missed[s])missed[s][quantity].forEach((left,c)=>{residual[s][quantity][c]+=left;worst[s][quantity][c]=Math.max(worst[s][quantity][c],Math.abs(left));});});
    }
    // One publication: every state, the clock and the ledger.
    committed=states;
    tick+=windows;
    links.forEach(({names},index)=>{for(const quantity of names)passed[index][quantity].forEach((amount,c)=>{ledger.passed[index][quantity][c]+=amount;});});
    rows.forEach((_,s)=>{for(const quantity in residual[s])residual[s][quantity].forEach((left,c)=>{ledger.residual[s][quantity][c]+=left;ledger.worst[s][quantity][c]=Math.max(ledger.worst[s][quantity][c],worst[s][quantity][c]);});});
    ledger.iterations+=tries;
    const told=Object.fromEntries(rows.flatMap((row,s)=>row.side.told?[[row.id,row.side.told(states[s])]]:[]));
    return {tick,passed,residual:Object.fromEntries(rows.map((row,s)=>[row.id,row.verified?residual[s]:null])),...(tries?{iterations:tries,miss}:{}),...(Object.keys(told).length?{told}:{})};
  }

  const copy=value=>structuredClone(value), find=id=>{const s=ids.get(id);if(s===undefined)fail('unknown side '+String(id));return s;};
  const api={
    manifest,signature,
    get tick(){return tick;},
    /** Seconds since the start: whole windows only. */
    get time(){return tick*window*dt;},
    advance,
    /** One side's committed state as it is: not to be written to. */
    peek(id){alive();return committed[find(id)];},
    /** A detached copy of one side's committed state, in that side's own encoding. */
    side(id){alive();const s=find(id);return rows[s].side.encode(committed[s]);},
    /** Resolution, measures and account of each side, and what each link has passed from its first side to its second. */
    report(){
      alive();
      return {tick,time:tick*window*dt,...(scheme.kind==='iterated'?{iterations:ledger.iterations}:{}),links:links.map(({card},index)=>({...card,passed:copy(ledger.passed[index])})),
        sides:rows.map((row,s)=>({id:row.id,period:row.side.period,stride:row.stride,resolution:{...row.side.resolution},verified:row.verified,
          residual:row.verified?copy(ledger.residual[s]):null,worstResidual:row.verified?copy(ledger.worst[s]):null,...(row.side.measure?{measure:row.side.measure(committed[s])}:{})}))};
    },
    checkpoint(){
      alive();
      return {format:NETWORK_FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(NETWORK_FORMAT),network:signature,tick,sides:rows.map((row,s)=>row.side.encode(committed[s])),ledger:copy(ledger)};
    },
    dispose(){disposed=true;},
  };
  if(options.checkpoint!==undefined){
    const saved=options.checkpoint;
    only(saved,['format','producer','stateCodec','network','tick','sides','ledger'],'checkpoint');
    admitNumericCheckpoint(saved,NETWORK_FORMAT,options.checkpointMigration);
    if(saved.network!==signature)fail('this checkpoint belongs to another network');
    if(!int(saved.tick,0,MAX_TICK)||!Array.isArray(saved.sides)||saved.sides.length!==rows.length)fail('invalid checkpoint');
    only(saved.ledger,['passed','residual','worst','iterations'],'checkpoint.ledger');
    const alike=(value,model)=>Array.isArray(model)?Array.isArray(value)&&value.length===model.length&&value.every((v,i)=>alike(v,model[i])):typeof model==='number'?finite(value,-1e18,1e18)
      :plain(value)&&Object.keys(value).length===Object.keys(model).length&&Object.keys(model).every(key=>alike(value[key],model[key]));
    if(!alike(saved.ledger,ledger))fail('invalid checkpoint ledger');
    // Every side decodes before anything is kept: one that refuses leaves the fresh network as it was.
    const restored=rows.map((row,s)=>row.side.decode(saved.sides[s],options.checkpointMigration));
    committed=restored;tick=saved.tick;Object.assign(ledger,copy(saved.ledger));
  }
  return api;
}

// The next try (Anderson, 1965): the mix of the last few whose misses, mixed the same way, come nearest to nothing. The
// shares add up to one, so what every try conserves the mix conserves.
function mixed(guesses,misses){
  const last=guesses.length-1, size=guesses[last].length, shares=[];
  if(last>0){
    // Least squares on the differences with the last, by Gram and Schmidt: a direction already told is left out.
    const basis=[];
    for(let k=last-1;k>=0;k--){
      const step=misses[last].map((v,i)=>v-misses[k][i]), mix=new Float64Array(last+1);
      mix[last]=1;mix[k]=-1;
      let before=0;for(const v of step)before+=v*v;
      for(const {along,parts} of basis){let on=0;for(let i=0;i<size;i++)on+=step[i]*along[i];for(let i=0;i<size;i++)step[i]-=on*along[i];for(let j=0;j<=last;j++)mix[j]-=on*parts[j];}
      let left=0;for(const v of step)left+=v*v;
      if(!(left>1e-20*before))continue;
      const long=Math.sqrt(left);
      basis.push({along:step.map(v=>v/long),parts:mix.map(v=>v/long)});
    }
    const total=new Float64Array(last+1);
    total[last]=1;
    for(const {along,parts} of basis){let on=0;for(let i=0;i<size;i++)on+=misses[last][i]*along[i];for(let j=0;j<=last;j++)total[j]-=on*parts[j];}
    shares.push(...total);
  }else shares.push(1);
  const next=new Float64Array(size);
  shares.forEach((share,k)=>{if(share!==0)for(let i=0;i<size;i++)next[i]+=share*(guesses[k][i]+misses[k][i]);});
  return next;
}
