import type {createWorld, Intent, Observation, TickReceipt} from './world.js';
type World = Pick<Awaited<ReturnType<typeof createWorld>>, 'tick'|'actor'|'step'>;
export type DecisionEvent = {id: number; actor: string; observedAt: number; validatedAt: number;
 status: 'queued'|'rejected'|'committed'|'stopped';reason?: string;replaced?:number};
export function createDecisionScheduler(world: World, options?: {maxAgeTicks?: number; maxPlanTicks?: number;
  maxDrift?: number; targetDrift?: number}): {
    begin(actor: string): {observation: Observation; cancel(): boolean;
      submit(intent: {move: [number,number]; ticks?:number; target?: string}): DecisionEvent};
    step(manual?: Intent[], options?: Parameters<World['step']>[1]): {receipt: TickReceipt; decisions: DecisionEvent[]};
};
