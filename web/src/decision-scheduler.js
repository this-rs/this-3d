const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const validMove=v=>Array.isArray(v)&&v.length===2&&Number.isFinite(v[0])&&Number.isFinite(v[1])&&Math.hypot(...v)<=1+1e-9;
const validInt=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;

// Optional host glue for slow controllers. The low-level step still takes
// current-tick commands only. Each closure is bound to the actor and the
// observation that actually went to the controller, never to a supplied ID.
export function createDecisionScheduler(world,{maxAgeTicks=300,maxPlanTicks=60,maxDrift=.5,targetDrift=.4}={}){
  if(!validInt(maxAgeTicks,1,3600)||!validInt(maxPlanTicks,1,600)||
    !Number.isFinite(maxDrift)||maxDrift<0||maxDrift>20||!Number.isFinite(targetDrift)||targetDrift<0||targetDrift>20)
    throw new TypeError('Invalid decision schedule limits');
  const pending=new Map(), active=new Map();
  let nextId=0;
  const event=(row,status,reason)=>({id:row.id,actor:row.actor,observedAt:row.observation.tick,
    validatedAt:world.tick,status,...(reason===undefined?{}:{reason})});
  const rejectReason=(row,plan,{initial})=>{
    if(initial&&world.tick-row.observation.tick>maxAgeTicks)return 'expired';
    if(!initial&&plan.target===undefined)return undefined;
    const current=row.port.observe();
    if(initial&&distance(current.self.position,row.observation.self.position)>maxDrift)return 'actor-moved';
    if(plan.target!==undefined){
      const live=current.visible.find(x=>x.id===plan.target);
      if(!live||distance(live.position,plan.priorTarget)>targetDrift)return 'target-changed';
    }
    return undefined;
  };
  return {
    begin(actor){
      const port=world.actor(actor), observation=port.observe(), row={id:++nextId,actor,port,observation};
      pending.set(actor,row);
      return {
        observation:structuredClone(observation),
        cancel(){
          if(pending.get(actor)!==row)return false;
          pending.delete(actor);return true;
        },
        submit(spec){
          if(pending.get(actor)!==row)return event(row,'rejected','superseded');
          pending.delete(actor);
          if(!spec||!validMove(spec.move)||!validInt(spec.ticks??1,1,maxPlanTicks)||
            (spec.target!==undefined&&typeof spec.target!=='string'))return event(row,'rejected','invalid-intent');
          const seen=spec.target===undefined?undefined:observation.visible.find(x=>x.id===spec.target);
          if(spec.target!==undefined&&!seen)return event(row,'rejected','target-not-observed');
          const plan={move:[...spec.move],remaining:spec.ticks??1,target:spec.target,priorTarget:seen?.position,started:false};
          const reason=rejectReason(row,plan,{initial:true});
          if(reason)return event(row,'rejected',reason);
          const replaced=active.get(actor);
          active.set(actor,{row,plan});
          return {...event(row,'queued'),...(replaced?{replaced:replaced.row.id}:{})};
        },
      };
    },
    step(manual=[],options={}){
      if(!Array.isArray(manual))throw new TypeError('Expected manual commands array');
      const manualIds=new Set(manual.map(c=>c?.actor)), commands=[...manual], prepared=[];
      for(const [actor,entry] of active){
        const {row,plan}=entry;
        const reason=manualIds.has(actor)?'manual-override':rejectReason(row,plan,{initial:!plan.started});
        prepared.push({actor,entry,reason});
        if(!reason)commands.push(row.port.intent(plan.move,world.tick));
      }
      const decisionTick=world.tick;
      const receipt=world.step(commands,options);
      const decisions=[];
      for(const actor of manualIds){
        const waiting=pending.get(actor);
        if(waiting){pending.delete(actor);decisions.push({...event(waiting,'rejected','manual-override'),validatedAt:decisionTick});}
      }
      for(const {actor,entry:{row,plan},reason} of prepared){
        if(reason){
          active.delete(actor);decisions.push({...event(row,plan.started?'stopped':'rejected',reason),validatedAt:decisionTick});
          continue;
        }
        if(!plan.started){plan.started=true;decisions.push({...event(row,'committed'),validatedAt:decisionTick});}
        if(--plan.remaining<=0||receipt.events.some(e=>e.id===actor&&e.blocked)){
          active.delete(actor);
          decisions.push(event(row,'stopped',plan.remaining<=0?'completed':'blocked'));
        }
      }
      return {receipt,decisions};
    },
  };
}
