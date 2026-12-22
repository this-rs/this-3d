import type {SpatialAudioCue} from './spatial-audio.js';

/** Plays what `sampleSpatialAudio` says through Web Audio: one gain a side for each source. The host owns the context and the sounds. */
export function createAudioOutput(context: BaseAudioContext, options?: {
  /** Where the sound goes. Default: the speakers of the context. */
  destination?: AudioNode;
  /** Seconds a level takes to change, all but a hundredth, 0..1. Default 0.02; 0 steps, and clicks. */
  glide?: number;
}): {
  /** Give a source its sound, made one channel. Silent until its first cue; replaces the sound it had. */
  attach(id: string, node: AudioNode): void;
  /** Take a source out; false if there was none. The node goes on. */
  detach(id: string): boolean;
  /** Set the levels. A source without a cue is silent. */
  apply(cues: readonly Pick<SpatialAudioCue, 'id' | 'left' | 'right'>[]): void;
  readonly sources: string[];
  dispose(): void;
};
