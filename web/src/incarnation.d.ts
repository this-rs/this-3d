import type {Vec3Array} from './index.js';
import type {Intent, Observation, TickReceipt} from './world.js';

export const INCARNATION_FORMAT: 'this.incarnation/1';
export const TICKET_FORMAT: 'this.ticket/1';
export const CAPABILITIES: readonly ['move', 'speak', 'push'];
export type Capability = typeof CAPABILITIES[number];
/** An engine handle. An actor has generation 0; a dynamic body has the generation the world held when it was bound. */
export type BodyHandle = {kind: 'actor' | 'body'; id: string; generation: number};
/** The host's record of who has which body on this branch. `body` is null once released, or when a restored world no longer holds it. */
export type Incarnation = {
  format: typeof INCARNATION_FORMAT; world: string; branch: string; character: string;
  /** Counts the bodies this character has had on this branch, from 1. */
  incarnation: number;
  body: BodyHandle | null; capabilities: Capability[]; boundAt: number;
};
/** Plain, frozen data: it can cross a process boundary and come back. The cast validates it against what it issued. */
export type Ticket = Readonly<{
  format: typeof TICKET_FORMAT; id: number; world: string; branch: string; character: string; incarnation: number;
  body: Readonly<BodyHandle>; observedAt: number; capabilities: readonly Capability[];
}>;
export type CastIntent =
  | {move: [number, number]; ticks?: number; /** An ID seen in the ticket's observation. */ target?: string}
  | {say: {to: string; text: string}}
  | {push: {force?: Vec3Array; torque?: Vec3Array; ticks?: number}}
  | Record<string, never>;
export type CastDecision = {
  ticket?: number; character?: string; incarnation?: number; observedAt?: number; validatedAt: number;
  status: 'queued' | 'rejected' | 'committed' | 'stopped';
  kind?: 'move' | 'say' | 'push' | 'wait';
  /**
   * `invalid-ticket`, `foreign-ticket`, `unknown-ticket`, `forged-ticket`, `already-used`, `superseded`,
   * `stale-incarnation`, `stale-body`, `expired`, `over-budget`, `not-permitted`, `invalid-intent`,
   * `unknown-listener`, `out-of-reach`, and the reasons of `@this-rs/3d/decisions`.
   */
  reason?: string;
  replaced?: number;
};
/** An utterance the host accepted and delivered. It is not part of the world journal. */
export type Said = {kind: 'said'; seq: number; tick: number; from: {character: string; incarnation: number};
  to: {character: string; incarnation: number}; text: string};
export type CastCheckpoint = {format: typeof INCARNATION_FORMAT; world: string; branch: string; tick: number; sequence: number; tickets: number;
  characters: {character: string; incarnation: number; body: BodyHandle | null; capabilities: Capability[]; boundAt: number}[]};
type CastWorld = {
  readonly tick: number;
  actor(id: string): {observe(): Observation; intent(move: [number, number], observedAt: number): Intent};
  pose(id: string): {id: string; position: Vec3Array; rotation: [number, number, number, number]} | undefined;
  rigidBodyReference(id: string): {generation: number} | undefined;
  step(commands?: Intent[], options?: any): TickReceipt;
};
/**
 * Bind host-side character identities to engine bodies on one branch, and take slow decisions
 * through tickets. A controller never receives the world.
 */
export function createCast(world: CastWorld, options: {
  /** 1 to 128 ASCII letters, digits, dots, underscores or hyphens. */
  worldId: string; branch: string;
  /** A ticket older than this is refused (default 300). */
  maxAgeTicks?: number;
  maxPlanTicks?: number;
  /** Optional wall-clock budget of a decision, on `now`. */
  maxMillis?: number;
  now?: () => number;
  /** Where the one world step of a tick goes, a module host for instance. Defaults to `world.step`. */
  step?: (commands: Intent[], options: any) => TickReceipt;
  checkpoint?: CastCheckpoint;
}): {
  readonly tick: number; readonly world: string; readonly branch: string;
  /** Characters whose saved body the restored world no longer holds. */
  readonly missing: string[];
  bind(binding: {character: string; body: {actor: string} | {body: string}; capabilities?: readonly Capability[]}): Incarnation;
  /** A new incarnation under the same identity; tickets and plans of the old one are void. */
  rebind(character: string, body: {actor: string} | {body: string}, options?: {capabilities?: readonly Capability[]}): Incarnation;
  release(character: string): Incarnation;
  incarnation(character: string): Incarnation | undefined;
  incarnations(): Incarnation[];
  begin(character: string): {ticket: Ticket; observation: Observation; heard: Said[]};
  /** Never throws on what a controller sent: a refusal is an event with its reason. */
  submit(ticket: Ticket, intent: CastIntent): CastDecision;
  step(manual?: Intent[], options?: any): {receipt: TickReceipt; decisions: CastDecision[]; events: Said[]};
  events(): Said[];
  checkpoint(): CastCheckpoint;
};
