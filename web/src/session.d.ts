import type {Vec3Array} from './index.js';
import type {TickReceipt, VisibleState, WorldDocument} from './world.js';
import type {InputCommand, InputStats, InputVerdict} from './prediction.js';

/** Version carried by every message. */
export const NET_VERSION: 2;
export const NET_TRACE_FORMAT: 'this.net-trace/1';
export type Refusal = 'version' | 'document' | 'run' | 'evicted' | 'oversize';
export const REFUSALS: readonly Refusal[];
/** Readable JSON, or the same values in fewer bytes. A peer is answered in the form it writes. */
export type Codec = 'json' | 'compact';
export const CODECS: readonly Codec[];

/**
 * One entity of a view, in millimetres and ten-thousandths of a quaternion. By name, with the tick of its birth and
 * where it is; or by its rank among the entities of the base, in order of ID, with how much it moved and turned.
 * The four numbers of the turn are left out when it is upright, or has not turned.
 */
export type ViewRow =
  | [id: string, generation: number, x: number, y: number, z: number, ...turn: [] | [number, number, number, number]]
  | [rank: number, dx: number, dy: number, dz: number, ...turned: [] | [number, number, number, number]];
/** What crosses the boundary: `{v, k, …}`; never a world checkpoint. `at` is the clock of who asked, said back by the answer. */
export type NetMessage =
  | {k: 'hello'; document: string; from: number; run?: string; at?: number}
  | {k: 'welcome'; run: string; tick: number; first: number; window: number; at?: number}
  | {k: 'cmd'; run: string; command: InputCommand; before?: InputCommand[]}
  | {k: 'need'; run: string; from: number; to: number; at?: number}
  | {k: 'rcpt'; run: string; receipt: TickReceipt; key?: string; at?: number}
  | {k: 'state'; run: string; document: string; state: VisibleState}
  | {k: 'view'; run: string; tick: number; base?: number; rows: ViewRow[]; gone?: number[]}
  | {k: 'seen'; run: string; tick: number}
  | {k: 'refuse'; reason: Refusal};
export type CodecOptions = {
  codec?: Codec;
  /** Bound of an encoded receipt or view, 256..1048576 bytes (default 65536). */
  maxReceiptBytes?: number;
  /** Bound of an encoded state, 256..16777216 bytes (default `maxReceiptBytes`). */
  maxStateBytes?: number;
};
/** Throws on a shape this version does not define or a message over its size bound. */
export function encodeMessage(message: NetMessage, options?: CodecOptions): Uint8Array;
/** Never throws on hostile bytes. Either form is read; `codec` is there when it was the compact one. */
export function decodeMessage(bytes: Uint8Array, options?: CodecOptions):
  {ok: true; message: NetMessage & {v: 2}; codec?: 'compact'} | {ok: false; reason: 'malformed' | 'oversize' | 'version'};
/** SHA-256 (hex) of the document with sorted keys. */
export function documentDigest(source: WorldDocument): Promise<string>;
/** SHA-256 (hex) of a visible state, told the same way. */
export function stateDigest(state: VisibleState): Promise<string>;

export type TrafficStats = {
  sent: number; received: number; bytesOut: number; bytesIn: number;
  malformed: number; oversize: number; version: number; foreignRun: number;
  /** Largest encoded message sent, per kind, in bytes. */
  largest: Partial<Record<NetMessage['k'], number>>;
};
export type HostVerdict =
  | InputVerdict | 'welcome' | 'resent' | 'seen' | 'ignored' | 'foreign' | 'unwelcomed' | 'closed'
  | 'malformed' | 'oversize' | Refusal;
export type SessionConnection = {
  readonly state: 'new' | 'live' | 'closed';
  /** What was done with the message; never throws on its content. */
  receive(bytes: Uint8Array): HostVerdict;
  /** Where a viewer looks on the ground, `[x, z]` in metres, whatever its actor does. */
  look(at: [number, number]): void;
  close(): void;
};
export type SessionAreas = {
  /** Side of a square cell of the ground, 1..1000 m (default 8). */
  cell?: number;
  /** Cells around that of the viewer that concern it, 0..8 (default 1: nine cells). */
  reach?: number;
  /** How far past them, in cells, what it already sees is still told, 0..1 (default 0.25). */
  keep?: number;
  /** Ticks of rows retained to tell differences, 2..256 (default 64). */
  kept?: number;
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
  /** Bound of a published state (default 1048576). */
  maxStateBytes?: number;
  /** Receipts re-sent to one peer per authority tick, 1..256 (default `window`). */
  resendsPerTick?: number;
  /** At most 256 (default 64). */
  maxPeers?: number;
  /** Make a world of this document from a visible state: `visible => createWorld(source, {visible})`. Lets `keyframe()` publish. */
  rebuild?(state: VisibleState): Promise<any>;
  /** Serve viewers. Needs `entities`: the IDs they may be told of, asked for at each tick when it is a function. */
  areas?: SessionAreas;
  entities?: readonly string[] | (() => Iterable<string>);
}): {
  readonly run: string;
  readonly tick: number;
  /** The world of the authority: another one after each keyframe. */
  readonly world: any;
  /** Oldest tick a client can still ask for. */
  readonly firstRetained: number;
  /** Tick of the last published state, by which one can come in while the receipts after it are retained. */
  readonly keyTick: number | undefined;
  /** `actor` is who this connection may drive; omit it for an observer. A `view` peer is told what lies around it, not the receipts. */
  connect(id: string, options: {actor?: string; view?: boolean; send(bytes: Uint8Array): void}): SessionConnection;
  /** Step the world and send the receipt, or the view, to every live peer. */
  step(options?: unknown): TickReceipt;
  /** Publish the visible state of this tick and go on from it, in a world rebuilt from it. Not while the world moves. */
  keyframe(): Promise<{tick: number; digest: string}>;
  stats(): TrafficStats & {
    resent: number; throttled: number; foreignActor: number; refused: number; unsendable: number; dropped: number;
    /** States published, and clients that came in by one. */
    keyframes: number; entered: number;
    views: number;
    input: InputStats;
    peers: number; retained: number;
  };
};

type PredictedClient = {
  readonly status: string; readonly confirmedTick: number;
  input(move?: [number, number] | null, options?: {jump?: boolean}): InputCommand | undefined;
  receive(receipt: TickReceipt, key?: {key: string; digest(state: VisibleState): Promise<string>}): Promise<unknown>;
  /** Only needed to come into a run by a published state. */
  adopt?(state: VisibleState): Promise<unknown>;
};
/** Client side of a session, around a predicted client. Call `tick(now)` once per local tick. */
export function createSessionClient(options: {
  client: PredictedClient;
  document: string;
  send(bytes: Uint8Array): void;
  /** As far as the predicted client looks ahead (default 32). */
  window?: number;
  /** Receipts kept while an earlier one is missing, window..4096 (default four windows). */
  buffer?: number;
  /** Ticks between two requests for the same receipt and between two greetings. Left out, they follow the link. */
  retry?: number;
  /** Ticks a missing receipt is waited for before the first request. Left out, as long as late ones have taken. */
  patience?: number;
  /** Ticks without a message before the link counts as silent (default 30). */
  timeout?: number;
  /** Commands told again with each new one, 0..4 (default 0). */
  repeats?: number;
  codec?: Codec;
  maxReceiptBytes?: number;
  maxStateBytes?: number;
}): {
  readonly status: 'connecting' | 'live' | 'silent' | 'refused';
  /** Why the session ended: a refusal of the host, a `state` that is not one, or the predicted client's own status. */
  readonly reason: string | undefined;
  readonly run: string | undefined;
  /** Newest authority tick this client has heard of. */
  readonly hostTick: number;
  /** Ticks between a request and its answer, smoothed; undefined before the first one. */
  readonly roundTrip: number | undefined;
  readonly patience: number;
  input(move?: [number, number] | null, options?: {jump?: boolean}): InputCommand | undefined;
  receive(bytes: Uint8Array, now: number): Promise<'welcome' | 'early' | 'state' | 'stale' | 'receipt' | 'refused' | 'run' | 'malformed' | 'oversize' | 'version'>;
  tick(now: number): 'connecting' | 'live' | 'silent' | 'refused';
  stats(): TrafficStats & {hellos: number; needs: number; requested: number; adopted: number; asked: number; seen: number; kept: number};
};

export type ViewedEntity = {id: string; /** Tick of its birth, 0 if authored. */ generation: number; position: Vec3Array; rotation: [number, number, number, number]};
/** Client of a `view` connection: what lies around it, to the millimetre, and nothing about the rest. It simulates nothing. */
export function createViewClient(options: {
  document: string;
  send(bytes: Uint8Array): void;
  timeout?: number;
  /** `compact` by default. */
  codec?: Codec;
  maxReceiptBytes?: number;
}): {
  readonly status: 'connecting' | 'live' | 'silent' | 'refused';
  readonly reason: string | undefined;
  readonly run: string | undefined;
  /** Tick of the newest view, or −1. */
  readonly viewTick: number;
  /** The newest view, by ID. */
  entities(): ViewedEntity[];
  entity(id: string): ViewedEntity | undefined;
  /** Drive the actor of this connection; false before the welcome. */
  command(command: InputCommand): boolean;
  receive(bytes: Uint8Array, now: number): 'welcome' | 'view' | 'late' | 'lacking' | 'refused' | 'run' | 'malformed' | 'oversize' | 'version';
  tick(now: number): 'connecting' | 'live' | 'silent' | 'refused';
  stats(): TrafficStats & {hellos: number; applied: number; late: number; lacking: number; held: number};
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
