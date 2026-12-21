import type {TickReceipt, WorldDocument, WorldSnapshot, Pose} from './world.js';

/** A local input addressed to the world tick it should be applied at. */
export type InputCommand = {actor: string; tick: number; move: [number, number]; jump?: boolean};
export type InputVerdict = 'accepted' | 'stale' | 'early' | 'duplicate' | 'unknown';
type SteppingWorld = {
  readonly tick: number;
  actor(id: string): {intent(move: [number, number], observedAt: number, options?: {jump?: boolean}): unknown};
  step(commands?: any[], options?: any): TickReceipt;
  journal(): TickReceipt[];
};
/**
 * Authoritative input queue. A command that arrives after its tick is
 * refused, never applied late; at most `actors × maxLead` commands are held.
 */
export function createInputHost(world: SteppingWorld, options: {actors: readonly string[]; maxLead?: number}): {
  readonly tick: number;
  submit(command: InputCommand): InputVerdict;
  /** Apply the commands queued for the current tick; `options` are the world's host step options. */
  step(options?: Parameters<SteppingWorld['step']>[1]): TickReceipt;
  /** A retained receipt for retransmission, or undefined once evicted from the journal. */
  receipt(tick: number): TickReceipt | undefined;
  stats(): {accepted: number; stale: number; early: number; duplicate: number; unknown: number; queued: number};
};

export type PredictedClientStats = {
  predicted: number; confirmed: number; matched: number; rollbacks: number; resimulated: number;
  duplicates: number; stale: number; buffered: number; refusedInputs: number; dropped: number;
  pending: number; held: number;
};
/**
 * Client-side prediction with bounded rollback over two worlds built from the
 * same document. Only commands and receipts are exchanged with the authority.
 */
export function createPredictedClient(options: {
  createWorld(source: WorldDocument, options?: {snapshot?: WorldSnapshot}): Promise<any>;
  source: WorldDocument;
  actor: string;
  /** Largest lead of prediction over confirmation and largest receipt reordering, 1..256 (default 32). */
  window?: number;
}): Promise<{
  readonly status: 'live' | 'desynchronized' | 'disposed';
  /** Predicted tick. */
  readonly tick: number;
  readonly confirmedTick: number;
  readonly lead: number;
  /** Predict one tick; returns the command to send, or undefined when a whole window is unconfirmed. */
  input(move?: [number, number] | null, options?: {jump?: boolean}): InputCommand | undefined;
  /** Accept an authoritative receipt in any order. */
  receive(receipt: TickReceipt): Promise<'live' | 'desynchronized'>;
  /** Ticks known to be missing between confirmation and the newest held receipt. */
  missing(): number[];
  pose(id: string): Pose | undefined;
  confirmedPose(id: string): Pose | undefined;
  confirmedCheckpoint(): WorldSnapshot;
  stats(): PredictedClientStats;
  dispose(): void;
}>;
