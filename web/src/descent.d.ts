/** A finite tree of alternatives. Ranks are zero-based within each question.
 * Up to 256 alternatives per node, 4096 nodes, 16 edges in a path and
 * 1 MiB for the JSON request. All scores and detail amounts are u32. */
export interface Question {
  /** Non-negative value of each alternative. Maximise at the current scale. */
  worth: readonly number[];
  /** A pair cannot both be taken. */
  apart?: readonly (readonly [number, number])[];
  /** Taking the first rank requires at least one rank in the second list. */
  needs?: readonly (readonly [number, readonly number[]])[];
  /** At least one rank in each list must be chosen. */
  oneOf?: readonly (readonly number[])[];
  /** A child opens only if all parent ranks in because are taken. An
   * impossible child rules out that combination and triggers backtracking. */
  children?: readonly {
    left: number;
    because: readonly number[];
    question: Question;
  }[];
}
export interface DescentOptions {
  /** Safe non-negative integer, default 0. */
  seed?: number;
  /** Search steps per question, default 250000, at most 4000000. */
  each?: number;
  /** Total search steps including retries, default 2000000, at most 16000000. */
  steps?: number;
  /** Settlements including retries, default 4096, at most 8192. */
  parts?: number;
  /** Leave a child alone when its remaining detail is less than this u32. Default 1. */
  enough?: number;
}
export interface DescentScale {
  /** Number settled, number proved optimal, and total ranks taken on this scale. */
  parts: number;
  proved: number;
  taken: number;
  /** Attained value and upper bound for these settlements. */
  worth: number;
  most: number;
  /** Deferred by the detail threshold, and the sum of their remaining detail. */
  letBe: number;
  letBeLeft: number;
  /** Deferred by resource limits, and the sum of their remaining detail. */
  cut: number;
  cutLeft: number;
}
export interface DescentResult {
  /** 'ok' can include cuts or unproved optima. On refusal all settlements
   * have been undone, both lists are empty and no counters are available. */
  status: 'ok' | 'invalid' | 'impossible' | 'unknown' | 'exhausted';
  /** Root path is []. Each subsequent entry in a path indexes children. */
  parts: {path: number[]; taken: number[]}[];
  scales: DescentScale[];
  /** Number of child refusals returned to the parent. Zero on refusal. */
  returned: number;
  /** Search and proof steps charged by the native solver. Zero on refusal. */
  steps: number;
}
export type Descend = (question: Question, options?: DescentOptions) => DescentResult;
/** Uses an existing instance of generation.wasm, with no fetch or JS solver. */
export function bindDescent(api: WebAssembly.Exports): Descend;
