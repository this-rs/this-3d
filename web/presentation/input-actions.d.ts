export type InputDeviceKind = 'keyboard' | 'gamepad' | 'touch';
/** A control drives either a named action or a named axis, never both. */
export type InputActionBinding<A extends string = string> =
  | { readonly kind: InputDeviceKind; readonly control: string; readonly action: A; readonly axis?: never; readonly scale?: never }
  | { readonly kind: InputDeviceKind; readonly control: string; readonly axis: string; readonly action?: never;
      /** Contribution of a full deflection, within [-1, 1] and not zero. Default 1. */
      readonly scale?: number };
export type InputActionEvent =
  | { readonly type: 'focus'; readonly focused: boolean }
  | { readonly type: 'digital'; readonly kind: InputDeviceKind; readonly device: string;
      readonly control: string; readonly down: boolean; readonly epoch: number }
  /** A deflection within [-1, 1]. Counts only on a control bound to an axis. */
  | { readonly type: 'analog'; readonly kind: InputDeviceKind; readonly device: string;
      readonly control: string; readonly value: number; readonly epoch: number };
export interface InputActionSample<A extends string = string> {
  readonly tick: number;
  readonly epoch: number;
  readonly focused: boolean;
  readonly held: readonly A[];
  readonly pressed: readonly A[];
  readonly released: readonly A[];
  readonly ignored: number;
  /** Present when a binding declares an axis: every declared axis, in name order, within [-1, 1]. */
  readonly axes?: { readonly [axis: string]: number };
}
export function createInputActionSampler<A extends string>(
  bindings: readonly InputActionBinding<A>[],
  options?: {
    readonly initialTick?: number; readonly focused?: boolean;
    /** Per analog control, 0..0.9: values at or inside it read zero, the rest is rescaled to reach 1. Default 0. */
    readonly deadzone?: number;
    /** Tell an action pressed and let go between two samples as pressed and released, instead of not at all. Default false. */
    readonly pulses?: boolean;
  },
): {
  readonly epoch: number;
  sample(tick: number, events: readonly InputActionEvent[]): InputActionSample<A>;
  /** Replace all bindings; releases everything held and returns the new epoch. An invalid set changes nothing. */
  rebind(bindings: readonly InputActionBinding<A>[]): number;
};
/** Two axes as a planar move clamped to the unit disc; a missing axis is zero. */
export function axesToMove(axes: { readonly [axis: string]: number }, x: string, z: string): [number, number];
