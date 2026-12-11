import {engineMotion} from './motion.js';
import {PhysicsWorld, advanceFrame} from './physics-api.js';

const clamp = alpha => Number.isFinite(alpha)?Math.max(0,Math.min(1,alpha)):0;

// Scene and simulation remain separate inputs; a static scene never loads Rapier.
export async function createSceneSimulation(view, specs, {checkpoint, engine=engineMotion}={}) {
  if (!Array.isArray(specs)||!specs.length||specs.length>128) throw new TypeError('Expected 1–128 simulated root nodes');
  const ids=new Set();
  for(const s of specs){
    if (!s||typeof s.id!=='string'||ids.has(s.id)||view.objects.get(s.id)?.parent!==view.scene)
      throw new TypeError('Expected a unique root mesh for each body');
    ids.add(s.id);
  }
  const world = checkpoint ? await PhysicsWorld.restore(checkpoint) : await PhysicsWorld.create();
  try {
    let tracks=new Map();
    for(const s of specs){
      const mesh=view.objects.get(s.id);
      if(!checkpoint)world.addRigidBody(s.id,{...s,position:mesh.position.toArray(),rotation:mesh.quaternion.toArray()});
      const pose=world.getRigidPose(s.id);
      if(!pose)throw new TypeError('Missing simulation body in checkpoint: '+s.id);
      tracks.set(s.id,{prior:pose,current:pose,p:mesh.position.clone(),q:mesh.quaternion.clone()});
    }
    let remainder=0,disposed=false;
    const live=()=>{if(disposed)throw new Error('Simulation disposed')};
    const step=()=>{
      live();
      const {tick}=advanceFrame(world);
      for(const [id,t] of tracks){
        const pose=world.getRigidPose(id);
        if(!pose)continue;
        t.prior=t.current;t.current=pose;
      }
      return tick;
    };
    const sample=(alpha)=>{
      live();
      const t=clamp(alpha);
      for(const [id,q] of tracks){
        const mesh=view.objects.get(id);
        mesh.position.fromArray(q.prior.position).lerp(q.p.fromArray(q.current.position),t);
        mesh.quaternion.fromArray(q.prior.rotation).slerp(q.q.fromArray(q.current.rotation),t);
      }
    };
    sample(1);
    return {
      get tick(){return world.tickCount},
      step,sample,
      advance(elapsed){
        live();
        const frame=engine.fixedFrame(remainder,elapsed);remainder=frame.remainder;
        for(let i=0;i<frame.steps;i++)step();
        sample(frame.alpha);
        return frame;
      },
      checkpoint(){live();return world.checkpoint()},
      dispose(){if(disposed)return;disposed=true;tracks.clear();world.dispose();},
    };
  }catch(error){world.dispose();throw error;}
}
