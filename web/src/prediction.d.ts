import type {TickReceipt, VisibleState, WorldDocument, WorldSnapshot, Pose} from './world.js';

/** A local input addressed to the world tick it should be applied at. */
export type InputCommand = {actor: string; tick: number; move: [number, number]; jump?: boolean};
export type InputVerdict = 'accepted' | 'stale' | 'early' | 'duplicate' | 'unknown';
type SteppingWorld = {
  readonly tick: number;
  actor(id: string): {intent(move: [number, number], observedAt: number, options?: {jump?: boolean}): unknown};
  step(commands?: any[], options?: any): TickReceipt;
  journal(): TickReceipt[];
};
export type InputStats = {accepted: number; stale: number; early: number; duplicate: number; unknown: number; repaired: number; queued: number};
/**
 * Authoritative input queue. A command that arrives after its tick is
 * refused, never applied late; at most `actors × maxLead` commands are held.
 */
export function createInputHost(world: SteppingWorld, options: {actors: readonly string[]; maxLead?: number}): {
  readonly tick: number;
  /** One sent `again` is counted only if it was missing, as `repaired`. */
  submit(command: InputCommand, options?: {again?: boolean}): InputVerdict;
  /** Go on with another world at the same tick; the commands already queued stay. */
  replace(world: SteppingWorld): void;
  /** Apply the commands queued for the current tick; `options` are the world's host step options. */
  step(options?: Parameters<SteppingWorld['step']>[1]): TickReceipt;
  /** A retained receipt for retransmission, or undefined once evicted from the journal. */
  receipt(tick: number): TickReceipt | undefined;
  stats(): InputStats;
};

export type PredictedClientStats = {
  predicted: number; confirmed: number; matched: number; rollbacks: number; resimulated: number;
  duplicates: number; stale: number; buffered: number; refusedInputs: number; dropped: number;
  /** Published states gone through. */
  keyframes: number;
  pending: number; held: number;
};
/**
 * Client-side prediction with bounded rollback over two worlds built from the
 * same document. Only commands and receipts are exchanged with the authority.
 */
export function createPredictedClient(options: {
  createWorld(source: WorldDocument, options?: {snapshot?: WorldSnapshot; visible?: VisibleState}): Promise<any>;
  source: WorldDocument;
  actor: string;
  /** Largest lead of prediction over confirmation and largest receipt reordering, 1..256 (default 32). */
  window?: number;
  /** What the other actors are taken to do until they are heard of: nothing (`still`, the default), or what they did last. */
  others?: 'still' | 'repeat';
}): Promise<{
  readonly status: 'live' | 'desynchronized' | 'disposed';
  /** Predicted tick. */
  readonly tick: number;
  readonly confirmedTick: number;
  readonly lead: number;
  /** Predict one tick; returns the command to send, or undefined when a whole window is unconfirmed. */
  input(move?: [number, number] | null, options?: {jump?: boolean}): InputCommand | undefined;
  /**
   * Accept an authoritative receipt in any order. `key` says that the authority rebuilt its world from its visible
   * state before this tick: the digest of that state, and the function that makes one.
   */
  receive(receipt: TickReceipt, key?: {key: string; digest(state: VisibleState): Promise<string>}): Promise<'live' | 'desynchronized'>;
  /** Go on from a visible state. The next receipt must carry its digest. */
  adopt(state: VisibleState): Promise<'live'>;
  /** Ticks known to be missing between confirmation and the newest held receipt. */
  missing(): number[];
  pose(id: string): Pose | undefined;
  confirmedPose(id: string): Pose | undefined;
  confirmedCheckpoint(): WorldSnapshot;
  confirmedVisible(): VisibleState;
  stats(): PredictedClientStats;
  dispose(): void;
}>;
