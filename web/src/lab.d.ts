import type {SceneAssetOptions} from './scene-schema.js';
import type {WorldDocument, Observation, TickReceipt} from './world.js';
export const TRIAL_FORMAT: 'this.world.trial/1';
type Awaitable<T> = T | Promise<T>;
type Observer = (observation: Observation) => Awaitable<Observation>;
type Options = {capture?: boolean; signal?: AbortSignal};
type Config = SceneAssetOptions & {
  source: WorldDocument; actor: string; ticks: number;
  policy: (init: {seed: number}) => Awaitable<(observation: Observation, options: {signal?: AbortSignal}) => Awaitable<[number,number] | undefined>>;
  measure?: (observation: Observation, counters: {blocked: number}) => Awaitable<Record<string,number>>;
};
export type Trial = {format: typeof TRIAL_FORMAT; seed: number; actor: string; ticks: number;
  metrics: Record<string,number>; final: Observation; trace?: TickReceipt[]};
export function runTrial(config: Config & {seed: number; observe?: Observer}, options?: Options): Promise<Trial>;
export function runPairedExperiment(config: Config & {seeds: number[]; control?: Observer; treatment: Observer}, options?: Options):
  Promise<{format: 'this.world.experiment/1'; pairs: {seed: number; baseline: Trial; variant: Trial; deltas: Record<string,number>}[]}>;
export function replayTrial(source: WorldDocument, trial: Trial, options?: SceneAssetOptions & {signal?: AbortSignal}): Promise<{matched: boolean; tick: number}>;
