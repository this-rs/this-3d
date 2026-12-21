import type {TickReceipt, WorldDocument} from './world.js';
import type {InputCommand, InputVerdict} from './prediction.js';

/** Version carried by every message as `v`. */
export const NET_VERSION: 1;
export const NET_TRACE_FORMAT: 'this.net-trace/1';
export type Refusal = 'version' | 'document' | 'run' | 'evicted' | 'oversize';
export const REFUSALS: readonly Refusal[];

/** What crosses the boundary. Encoded as UTF-8 JSON `{v, k, …}`; never a world checkpoint. */
export type NetMessage =
  | {k: 'hello'; document: string; from: number; run?: string}
  | {k: 'welcome'; run: string; tick: number; first: number; window: number}
  | {k: 'cmd'; run: string; command: InputCommand}
  | {k: 'need'; run: string; from: number; to: number}
  | {k: 'rcpt'; run: string; receipt: TickReceipt}
  | {k: 'refuse'; reason: Refusal};
export type CodecOptions = {/** Bound of an encoded receipt, 256..1048576 bytes (default 65536). */ maxReceiptBytes?: number};
/** Throws on a shape this version does not define or a message over its size bound. */
export function encodeMessage(message: NetMessage, options?: CodecOptions): Uint8Array;
/** Never throws on hostile bytes. */
export function decodeMessage(bytes: Uint8Array, options?: CodecOptions):
  {ok: true; message: NetMessage & {v: 1}} | {ok: false; reason: 'malformed' | 'oversize' | 'version'};
/** SHA-256 (hex) of the document with sorted keys. */
export function documentDigest(source: WorldDocument): Promise<string>;

export type TrafficStats = {
  sent: number; received: number; bytesOut: number; bytesIn: number;
  malformed: number; oversize: number; version: number; foreignRun: number;
  /** Largest encoded message sent, per kind, in bytes. */
  largest: Partial<Record<NetMessage['k'], number>>;
};
export type HostVerdict =
  | InputVerdict | 'welcome' | 'resent' | 'foreign' | 'unwelcomed' | 'closed'
  | 'malformed' | 'oversize' | Refusal;
export type SessionConnection = {
  readonly state: 'new' | 'live' | 'closed';
  /** What was done with the message; never throws on its content. */
  receive(bytes: Uint8Array): HostVerdict;
  close(): void;
};
/**
 * Authoritative side of a session over any byte transport. `run` names this
 * start of the authority; encoded receipts are retained for `history` ticks.
 */
export function createSessionHost(world: any, options: {
  actors: readonly string[];
  /** 1..64 characters of `[A-Za-z0-9_.-]`, new for every start of the authority. */
  run: string;
  document: string;
  /** Largest command lead and resend range, 1..256 (default 32). */
  window?: number;
  /** Retained receipts, window..4096 (default 256). */
  history?: number;
  maxReceiptBytes?: number;
  /** Receipts re-sent to one peer per authority tick, 1..256 (default `window`). */
  resendsPerTick?: number;
  maxPeers?: number;
}): {
  readonly run: string;
  readonly tick: number;
  /** Oldest tick a client can still ask for. */
  readonly firstRetained: number;
  /** `actor` is who this connection may drive; omit it for an observer. */
  connect(id: string, options: {actor?: string; send(bytes: Uint8Array): void}): SessionConnection;
  /** Step the world and send the receipt to every live peer. */
  step(options?: unknown): TickReceipt;
  stats(): TrafficStats & {
    resent: number; throttled: number; foreignActor: number; refused: number; unsendable: number; dropped: number;
    input: {accepted: number; stale: number; early: number; duplicate: number; unknown: number; queued: number};
    peers: number; retained: number;
  };
};

type PredictedClient = {
  readonly status: string; readonly confirmedTick: number;
  input(move?: [number, number] | null, options?: {jump?: boolean}): InputCommand | undefined;
  receive(receipt: TickReceipt): Promise<unknown>;
};
/** Client side of a session, around a predicted client. Call `tick(now)` once per local tick. */
export function createSessionClient(options: {
  client: PredictedClient;
  document: string;
  send(bytes: Uint8Array): void;
  window?: number;
  /** Ticks between two requests for the same receipt and between two greetings (default 4). */
  retry?: number;
  /** Ticks a missing receipt is waited for before the first request (default 3). */
  patience?: number;
  /** Ticks without a message before the link counts as silent (default 30). */
  timeout?: number;
  maxReceiptBytes?: number;
}): {
  readonly status: 'connecting' | 'live' | 'silent' | 'refused';
  /** Why the session ended: a refusal of the host, or the predicted client's own status. */
  readonly reason: string | undefined;
  readonly run: string | undefined;
  /** Newest authority tick this client has heard of. */
  readonly hostTick: number;
  input(move?: [number, number] | null, options?: {jump?: boolean}): InputCommand | undefined;
  receive(bytes: Uint8Array, now: number): Promise<'welcome' | 'receipt' | 'refused' | 'run' | 'malformed' | 'oversize' | 'version'>;
  tick(now: number): 'connecting' | 'live' | 'silent' | 'refused';
  stats(): TrafficStats & {hellos: number; needs: number; asked: number; seen: number};
};

/** -1 lost, d delivered after d ticks, [d1, d2] delivered twice. */
export type InjectionFate = -1 | number | [number, number];
export type InjectionTrace = {format: 'this.net-trace/1'; channels: Record<string, InjectionFate[]>};
export type InjectedLink = {
  send(now: number, bytes: Uint8Array): InjectionFate;
  /** Messages due at `now`, oldest arrival first. */
  deliver(now: number): Uint8Array[];
  readonly waiting: number;
};
/** Draw fates from a seed and write them down. An outage cuts the channels whose name starts with `channel` during [from, to). */
export function recordInjections(profile?: {
  seed?: number; latency?: number; jitter?: number; loss?: number; duplicate?: number;
  outages?: readonly {channel?: string; from: number; to: number}[];
}): {link(name: string): InjectedLink; trace(): InjectionTrace};
/** Replay a trace with no random source. Running past its end throws. */
export function replayInjections(trace: InjectionTrace): {link(name: string): InjectedLink; unused(): number};
