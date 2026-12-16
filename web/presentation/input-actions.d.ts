export type InputDeviceKind = 'keyboard' | 'gamepad' | 'touch';
export interface InputActionBinding<A extends string = string> {
  readonly kind: InputDeviceKind;
  readonly control: string;
  readonly action: A;
}
export type InputActionEvent =
  | { readonly type: 'focus'; readonly focused: boolean }
  | { readonly type: 'digital'; readonly kind: InputDeviceKind; readonly device: string;
      readonly control: string; readonly down: boolean; readonly epoch: number };
export interface InputActionSample<A extends string = string> {
  readonly tick: number;
  readonly epoch: number;
  readonly focused: boolean;
  readonly held: readonly A[];
  readonly pressed: readonly A[];
  readonly released: readonly A[];
  readonly ignored: number;
}
export function createInputActionSampler<A extends string>(
  bindings: readonly InputActionBinding<A>[],
  options?: { readonly initialTick?: number; readonly focused?: boolean },
): { sample(tick: number, events: readonly InputActionEvent[]): InputActionSample<A> };
