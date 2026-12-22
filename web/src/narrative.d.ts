import type {Intent, Observation, TickReceipt} from './world.js';
import type {CastCheckpoint, CastDecision, CastIntent, Incarnation, Said, Ticket} from './incarnation.js';

export const STORY_FORMAT: 'this.story/1';
export const MEMORY_FORMAT: 'this.memory/1';
export const TURN_FORMAT: 'this.turn/1';
export const MEMORY_CLASSES: readonly ['attested', 'dialogue', 'memory', 'hypothesis'];
export type MemoryClass = typeof MEMORY_CLASSES[number];

export type CharacterProfile = {version: number; name: string; role?: string; voice?: string; goals?: string[]};
export type StorySource = {
  format: typeof STORY_FORMAT; id: string; revision: number;
  /** In order. A fact belongs to one chapter and has one ID in the story. */
  chapters: {id: string; title?: string; facts?: {id: string; text: string}[]}[];
  characters: {id: string; profile: CharacterProfile; /** Canonical facts this character knows. */ knows?: string[]}[];
};
export type Brief = {story: {id: string; revision: number}; chapter: string; character: string; profile: CharacterProfile;
  canon: {id: string; chapter: string; text: string}[]};
/** Game data: a versioned profile per character and the canonical facts of each chapter. */
export function createStory(source: StorySource): {
  readonly id: string; readonly revision: number;
  chapters(): string[]; characters(): string[];
  /** The profile and the canonical facts this character knows in the chapters up to `through` (default: the last). */
  brief(character: string, options?: {through?: string}): Brief;
};

/**
 * One immutable record. `id` is `<space>/<incarnation>/<tick>/<kind>/<ordinal>`: the anchor is the identity,
 * so writing the same event again stores nothing new.
 */
export type MemoryRecord = {
  /** `this.memory/1/<world>/<campaign>/<branch>/<character>`. */
  space: string; class: MemoryClass;
  kind: 'percept' | 'decision' | 'body' | 'said' | 'heard' | 'note';
  incarnation: number; tick: number; ordinal: number;
  /** JSON, at most 16,384 characters. */
  data: string; id: string;
  /** Fixed-width text that sorts a space by tick, incarnation, kind and ordinal. */
  order: string;
};
/** Three methods. `put` keeps an identical record (`kept`) and must refuse another one under the same ID. */
export type MemoryStore = {
  put(record: MemoryRecord): Promise<'stored' | 'kept'>;
  get(id: string): Promise<MemoryRecord | undefined>;
  /** Records of one space and one class with `tick <= through`, newest first (descending `order`), at most `limit`. */
  recent(space: string, through: number, limit: number, cls: MemoryClass): Promise<MemoryRecord[]>;
};
export function createMemoryStore(): MemoryStore & {readonly size: number};
/**
 * Several stores read as one; only `current` is written. For a base a later session can reopen for reading
 * but not for writing: each session writes its own segment over the closed ones. With no `current`, a write fails.
 */
export function createLayeredMemoryStore(layers: {earlier?: readonly Pick<MemoryStore, 'get' | 'recent'>[]; current?: MemoryStore}): MemoryStore;
/** The same store on an `@obrain-db/js` database the host opened. Fixed queries, filtered on the space. */
export function createObrainMemoryStore(db: {execute(query: string, parameters: object): Promise<{toArray(): any[]}> | {toArray(): any[]};
  createNode(labels: string[], properties: object): unknown; checkpoint(): unknown}): MemoryStore;

export type Remembered = {id: string; kind: MemoryRecord['kind']; incarnation: number; tick: number; data: any;
  /** Present and false while the record is still in the outbox. */
  durable?: false;
  /** On a note that cites a record, in a turn context: the record this space still holds, or that it is missing. */
  source?: {id: string; class: MemoryClass; kind: MemoryRecord['kind']; tick: number} | {id: string; missing: true}};
/** `absent`: no store was provisioned. `lost`: the store failed; the outbox keeps what was not sent. `resumed`: an outbox came back from a checkpoint and is not published yet. */
export type MemoryStatus = 'bound' | 'absent' | 'lost' | 'resumed';
export type Recall = {status: MemoryStatus; through: number; pending: number; error?: string} & {[cls in MemoryClass]: Remembered[]};
export type PublishReport = {status: MemoryStatus; published: number; kept: number; pending: number; error?: string;
  /** Records sent again after a failure or a restart. */ resumed?: number};
export type CharacterMemory = {
  readonly space: string;
  status(): MemoryStatus;
  pending(): number;
  counts(): {attested: number; dialogue: number; memory: number; hypothesis: number; published: number; kept: number; unrecorded: number};
  /** Put a record in the outbox, in the tick that produced it. Throws a RangeError when the outbox is full. */
  queue(cls: MemoryClass, kind: MemoryRecord['kind'], anchor: {incarnation: number; tick: number; ordinal?: number}, data: unknown):
    {status: 'queued' | 'kept'; id: string} | {status: 'absent'};
  publish(): Promise<PublishReport>;
  recall(options: {through: number; limit?: number; classes?: readonly MemoryClass[]}): Promise<Recall>;
  /** The record of this space with that ID, from the outbox or the store. */
  source(id: string): Promise<(Remembered & {class: MemoryClass}) | undefined>;
  checkpoint(): {format: typeof MEMORY_FORMAT; space: string; pending: MemoryRecord[]};
};
export type MemoryHostCheckpoint = {format: typeof MEMORY_FORMAT; world: string; campaign: string; branch: string;
  memories: {[character: string]: ReturnType<CharacterMemory['checkpoint']>}};
/** One memory space per listed character, on one branch of one campaign. The store is never handed out. */
export function createMemoryHost(options: {
  world: string; campaign: string; branch: string;
  /** Omit it and every space is `absent`: turns still run, and say so. */
  store?: MemoryStore;
  characters: readonly string[];
  /** Records a space may hold before they are published (default 256). */
  outbox?: number;
  checkpoint?: MemoryHostCheckpoint;
}): {
  readonly world: string; readonly campaign: string; readonly branch: string;
  characters(): string[];
  /** Throws for a character that was not provisioned: there is no default space. */
  open(character: string): CharacterMemory;
  publish(): Promise<{[character: string]: PublishReport}>;
  checkpoint(): MemoryHostCheckpoint;
};

/** What a controller is handed for one turn. Plain JSON within `budget.limit` bytes. */
export type TurnContext = {
  format: typeof TURN_FORMAT; ticket: Ticket; observation: Observation; heard: Said[]; brief: Brief; memory: Recall;
  budget: {bytes: number; limit: number; /** Remembered records dropped to fit. */ trimmed: number};
};
export type TurnAnswer = {intent: CastIntent;
  /** At most four; kept only when the decision is accepted. `source` cites an attested or dialogue record of this turn's context. */
  notes?: {class: 'memory' | 'hypothesis'; text: string; source?: string}[]};
export type TurnMetrics = {turns: number; contextBytes: {last: number; max: number}; trimmed: number;
  decisions: {queued: number; rejected: number; committed: number; stopped: number};
  decisionTicks: {last: number; max: number}; decisionMillis: {last: number; max: number}; notes: number;
  records: ReturnType<CharacterMemory['counts']> | null};
type Cast = {
  readonly world: string; readonly branch: string;
  begin(character: string): {ticket: Ticket; observation: Observation; heard: Said[]};
  submit(ticket: Ticket, intent: CastIntent): CastDecision;
  step(manual?: Intent[], options?: any): {receipt: TickReceipt; decisions: CastDecision[]; events: Said[]};
  incarnation(character: string): Incarnation | undefined;
  checkpoint(): CastCheckpoint;
};
/** The same turn for a rule, a player or a model behind a harness: `turn` → `decide` → `step`. */
export function createNarrativeHost(options: {
  cast: Cast; story: ReturnType<typeof createStory>;
  memory?: ReturnType<typeof createMemoryHost>;
  /** Canonical facts are given up to this chapter (default: all). */
  chapter?: string;
  /** Byte budget of one turn context, 512..65,536 (default 8,192). */
  contextBytes?: number;
  /** Records recalled per class, 1..32 (default 6). */
  recall?: number;
  now?: () => number;
}): {
  turn(character: string): Promise<TurnContext>;
  decide(ticket: Ticket, answer: TurnAnswer): CastDecision;
  step(manual?: Intent[], options?: any): {receipt: TickReceipt; decisions: CastDecision[]; events: Said[]};
  flush(): Promise<{[character: string]: PublishReport}>;
  metrics(): {[character: string]: TurnMetrics};
  /** Two host-side saves to keep next to a world checkpoint. Not one transaction. */
  checkpoint(): {cast: CastCheckpoint; memory: MemoryHostCheckpoint | null};
};
