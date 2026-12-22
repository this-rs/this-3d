// A rigid porous coupon that takes liquid through one face, as a set of
// independent columns normal to that face. Nothing leaves it: no drainage, no
// back-flow, no flow between columns, no gravity inside. Three closures, each
// a stated assumption about one material and none a law for all:
//
//   front         a sharp wet front at depth x, constant suction pc:
//                 x dx/dt = k pc / (mu phi)             (Washburn, Green-Ampt)
//   linear        saturation S(z, t) with a constant diffusivity
//                 D = k pc / (mu phi)
//   brooks-corey  pc(S) = pe S^(-1/lambda), kr(S) = S^((2 + 3 lambda)/lambda),
//                 so D(S) = k pe / (mu phi lambda) S^(2 + 1/lambda)
//
// `demand(dt)` is what each column would take from a face kept wet for dt;
// `advance(dt, supplied)` takes exactly what it is given, never more than that.
import {admitNumericCheckpoint,numericStateCodec} from './checkpoint-migration.js';
import {CHECKPOINT_PRODUCER} from './checkpoint-producer-generated.js';

export const POROUS_FORMAT='this.porous-coupon/1';
export const MAX_COLUMNS=4096, MAX_LAYERS=256, MAX_POROUS_SUBSTEPS=20000, MAX_POROUS_TICK=0x7fffffff;

const fail=message=>{throw new RangeError('porous coupon: '+message);};
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const only=(value,keys,label)=>{
  if(!plain(value))fail('expected '+label);
  for(const key of Object.keys(value))if(!keys.includes(key))fail('unknown field '+label+'.'+key);
};
const digest=text=>{
  let a=0x811c9dc5, b=0x9747b28c;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,0x01000193);b=Math.imul(b^c,0x5bd1e995);b^=b>>>13;}
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
};

function readSpec(spec){
  only(spec,['format','areas','thickness','porosity','permeability','viscosity','closure'],'coupon');
  if(spec.format!==POROUS_FORMAT)fail('expected format '+POROUS_FORMAT);
  const {areas,thickness,porosity,permeability,viscosity,closure}=spec;
  if(!Array.isArray(areas)||!int(areas.length,1,MAX_COLUMNS)||!areas.every(area=>finite(area,1e-12,1e6)))fail('areas: 1 to '+MAX_COLUMNS+' wetted faces of 1e-12 to 1e6 m²');
  if(!finite(thickness,1e-6,10))fail('thickness must be 1e-6 to 10 m');
  if(!finite(porosity,1e-4,.999))fail('porosity must be 1e-4 to 0.999');
  if(!finite(permeability,0,1e-6))fail('permeability must be 0 to 1e-6 m²');
  if(!finite(viscosity,1e-6,1e3))fail('dynamic viscosity must be 1e-6 to 1e3 Pa·s');
  if(!plain(closure))fail('expected a closure');
  if(closure.kind==='front'){
    only(closure,['kind','suction'],'closure');
    if(!finite(closure.suction,0,1e9))fail('suction must be 0 to 1e9 Pa');
    return {areas:[...areas],thickness,porosity,permeability,viscosity,kind:'front',layers:0,rate:permeability*closure.suction/(viscosity*porosity),power:0,closure:{kind:'front',suction:closure.suction}};
  }
  if(closure.kind==='linear'){
    only(closure,['kind','suction','layers'],'closure');
    if(!finite(closure.suction,0,1e9)||!int(closure.layers,2,MAX_LAYERS))fail('linear closure: suction 0 to 1e9 Pa, 2 to '+MAX_LAYERS+' layers');
    return {areas:[...areas],thickness,porosity,permeability,viscosity,kind:'linear',layers:closure.layers,rate:permeability*closure.suction/(viscosity*porosity),power:0,
      closure:{kind:'linear',suction:closure.suction,layers:closure.layers}};
  }
  if(closure.kind==='brooks-corey'){
    only(closure,['kind','entry','lambda','layers'],'closure');
    if(!finite(closure.entry,0,1e9)||!finite(closure.lambda,.1,20)||!int(closure.layers,2,MAX_LAYERS))fail('Brooks-Corey closure: entry 0 to 1e9 Pa, lambda 0.1 to 20, 2 to '+MAX_LAYERS+' layers');
    return {areas:[...areas],thickness,porosity,permeability,viscosity,kind:'brooks-corey',layers:closure.layers,
      rate:permeability*closure.entry/(viscosity*porosity*closure.lambda),power:2+1/closure.lambda,closure:{kind:'brooks-corey',entry:closure.entry,lambda:closure.lambda,layers:closure.layers}};
  }
  return fail('closure.kind must be front, linear or brooks-corey');
}

export function createPorousCoupon(source,options={}){
  only(options,['checkpoint','checkpointMigration'],'options');
  const spec=readSpec(source), {areas,thickness,porosity,kind,layers,rate,power}=spec, columns=areas.length;
  const key=digest(JSON.stringify([spec.areas,thickness,porosity,spec.permeability,spec.viscosity,spec.closure]));
  const front=kind==='front', dz=front?thickness:thickness/layers, width=front?1:layers;
  // `front`: wet depth in metres. Otherwise: saturation of each layer, from the wet face inward.
  let field=new Float64Array(columns*width), received=new Float64Array(columns), tick=0, time=0, disposed=false;
  const alive=()=>{if(disposed)throw new Error('porous coupon is disposed');};
  const diffusivity=power===0?()=>rate:saturation=>rate*Math.pow(saturation,power);
  const stored=(values,column)=>{
    if(front)return areas[column]*porosity*values[column];
    let sum=0;
    for(let j=0;j<layers;j++)sum+=values[column*layers+j];
    return areas[column]*porosity*dz*sum;
  };
  // One column of saturations over `seconds`, the face kept saturated (`wet`) or sealed. Returns the depth of
  // liquid, in metres of saturated pore space, that came in through the face.
  function diffuse(values,offset,seconds,wet,budget){
    if(rate===0)return 0;
    const flux=new Float64Array(layers+1);
    let elapsed=0, entered=0;
    while(elapsed<seconds){
      if(++budget.substeps>MAX_POROUS_SUBSTEPS)fail('a step needs more than '+MAX_POROUS_SUBSTEPS+' substeps');
      // No layer may overshoot: the face counts twice, at half a layer from the first centre.
      const dt=Math.min(seconds-elapsed,.3*dz*dz/rate);
      flux[0]=wet?.5*(rate+diffusivity(values[offset]))*(1-values[offset])/(.5*dz):0;
      for(let j=1;j<layers;j++){
        const a=values[offset+j-1], b=values[offset+j];
        flux[j]=.5*(diffusivity(a)+diffusivity(b))*(a-b)/dz;
      }
      flux[layers]=0;
      for(let j=0;j<layers;j++){
        const value=values[offset+j]+dt/dz*(flux[j]-flux[j+1]);
        values[offset+j]=value>1?1:value<0?0:value;
      }
      entered+=flux[0]*dt;
      elapsed=dt===seconds-elapsed?seconds:elapsed+dt;
    }
    return entered;
  }
  // What a wet face would give over dt, and the field it would leave: kept until the state changes.
  let asked=null;
  function ask(dt){
    if(asked&&asked.dt===dt)return asked;
    const next=field.slice(), demand=new Float64Array(columns), budget={substeps:0};
    for(let column=0;column<columns;column++){
      const before=stored(field,column);
      if(front){
        const depth=field[column];
        next[column]=rate===0?depth:Math.min(Math.sqrt(depth*depth+2*rate*dt),thickness);
      }else diffuse(next,column*layers,dt,true,budget);
      // The demand is what the column would hold more: a clamp at full saturation is part of it.
      demand[column]=Math.max(0,stored(next,column)-before);
    }
    asked={dt,next,demand,substeps:budget.substeps};
    return asked;
  }
  const checkStep=dt=>{if(!finite(dt,1e-9,3600))fail('a step lasts 1e-9 to 3600 s');};

  function restore(saved,mode){
    only(saved,['format','producer','stateCodec','coupon','tick','time','field','received'],'checkpoint');
    admitNumericCheckpoint(saved,POROUS_FORMAT,mode);
    if(saved.coupon!==key)fail('this checkpoint belongs to another coupon');
    const top=front?thickness:1;
    if(!int(saved.tick,0,MAX_POROUS_TICK)||!finite(saved.time,0,Number.MAX_SAFE_INTEGER)||!Array.isArray(saved.field)||saved.field.length!==columns*width||
       !saved.field.every(value=>finite(value,0,top))||!Array.isArray(saved.received)||saved.received.length!==columns||!saved.received.every(value=>finite(value,0,1e12)))fail('invalid checkpoint');
    field=Float64Array.from(saved.field);received=Float64Array.from(saved.received);tick=saved.tick;time=saved.time;asked=null;
  }

  const api={
    signature:key,columns,
    get tick(){return tick;},get time(){return time;},
    /** m³ each column would take over `dt` seconds from a face kept wet. Reading it changes nothing. */
    demand(dt){alive();checkStep(dt);return ask(dt).demand.slice();},
    /** Take exactly `supplied[column]` m³ over `dt` seconds: at most the demand, never less than nothing. */
    advance(dt,supplied){
      alive();checkStep(dt);
      if(tick>=MAX_POROUS_TICK)fail('the clock is exhausted');
      if(!(Array.isArray(supplied)||supplied instanceof Float64Array)||supplied.length!==columns)fail('one supplied volume per column');
      const {next,demand,substeps}=ask(dt), result=field.slice(), budget={substeps};
      for(let column=0;column<columns;column++){
        const given=supplied[column];
        if(!finite(given,0,1e6))fail('a coupon gives nothing back: column '+column+' was handed '+String(given)+' m³');
        if(given>demand[column]*(1+1e-12))fail('column '+column+' was handed more than it can take');
        if(given===demand[column]){
          // All it asked for: the column is the one a wet face would have left.
          result.set(next.subarray(column*width,(column+1)*width),column*width);
        }else if(front)result[column]=Math.min(field[column]+given/(areas[column]*porosity),thickness);
        else{
          // Less than it asked for: the liquid fills the pores from the face inward, then spreads behind a dry face.
          let depth=given/(areas[column]*porosity*dz);
          for(let j=0;j<layers&&depth>0;j++){
            const room=1-result[column*layers+j], taken=Math.min(room,depth);
            result[column*layers+j]+=taken;depth-=taken;
          }
          diffuse(result,column*layers,dt,false,budget);
        }
      }
      // Nothing above touched the published state.
      let total=0;
      for(let column=0;column<columns;column++){received[column]+=supplied[column];total+=supplied[column];}
      field=result;tick++;time+=dt;asked=null;
      return {tick,time,absorbed:total,substeps:budget.substeps,...api.ledger()};
    },
    /** Wet depth (`front`) or saturation by layer, and the m³ each column holds. */
    state(){
      alive();
      const held=Array.from({length:columns},(_,column)=>stored(field,column));
      return front?{tick,time,front:Array.from(field),held}
        :{tick,time,saturation:Array.from({length:columns},(_,column)=>Array.from(field.subarray(column*layers,(column+1)*layers))),held};
    },
    /** m³ held, m³ received since the start, m³ the pores can hold in all; residual is round-off only. */
    ledger(){
      alive();
      let held=0, given=0, capacity=0;
      for(let column=0;column<columns;column++){held+=stored(field,column);given+=received[column];capacity+=areas[column]*porosity*thickness;}
      return {stored:held,received:given,capacity,residual:held-given};
    },
    checkpoint(){
      alive();
      return {format:POROUS_FORMAT,producer:CHECKPOINT_PRODUCER,stateCodec:numericStateCodec(POROUS_FORMAT),coupon:key,tick,time,field:Array.from(field),received:Array.from(received)};
    },
    restore(saved,restoreOptions={}){
      alive();
      only(restoreOptions,['checkpointMigration'],'restore options');
      restore(saved,restoreOptions.checkpointMigration);
    },
    dispose(){disposed=true;},
  };
  if(options.checkpoint!==undefined)restore(options.checkpoint,options.checkpointMigration);
  return api;
}
