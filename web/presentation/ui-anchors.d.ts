import type {InputActionSample} from './input-actions.js';

export const UI_ANCHOR_FORMAT: 'this.ui-anchors/1';
export type UiRole = 'button' | 'link' | 'checkbox' | 'status' | 'label';
export const UI_ROLES: readonly UiRole[];
/** Smallest accepted target side, CSS pixels. */
export const UI_MIN_TARGET: 24;
export const UI_DEFAULT_TARGET: 44;

export interface UiAnchor {
  /** Unique, 1–64 characters of `[A-Za-z0-9._:-]`. */
  id: string;
  /** World position in metres. */
  position: readonly [number, number, number];
  /** Announced name, 1–120 characters. An anchor without one is refused. */
  label: string;
  /** `button`, `link` and `checkbox` can be focused and activated. Default `label`. */
  role?: UiRole;
  /** Focus order, 0–65535; ties go by identifier. Default 0. */
  order?: number;
  disabled?: boolean;
  /** Whether a checkbox is ticked. Default false; on another role it is refused. */
  checked?: boolean;
  /** Target width and height in CSS pixels, 24–512 each, interactive roles only. Default 44 × 44. */
  target?: readonly [number, number];
}
export interface UiRect {left: number; top: number; width: number; height: number}
export interface ProjectedAnchor {
  id: string; role: UiRole; label: string; order: number; disabled: boolean; interactive: boolean;
  /** Checkboxes only. */
  checked?: boolean;
  /** `behind` the camera or `outside` the frustum: no position, not focusable. */
  state: 'visible' | 'behind' | 'outside';
  /** Client CSS pixels, or null when not visible. */
  x: number | null; y: number | null;
  /** NDC depth, −1 near to +1 far. */
  depth: number | null;
  target?: UiRect;
}
/** `viewProjection` is projection × view, 16 numbers, column-major. At most 256 anchors. */
export function projectAnchors(anchors: readonly UiAnchor[], view: {
  viewProjection: ArrayLike<number>; rect: UiRect;
}): ProjectedAnchor[];

export type FocusCommand = 'next' | 'previous' | 'left' | 'right' | 'up' | 'down' | 'activate';
export type FocusEvent =
  | {type: 'focus'; from: string | null; to: string | null; cause: Exclude<FocusCommand, 'activate'> | 'pointer' | 'direct' | 'unavailable'}
  | {type: 'activate'; id: string};
export interface DescribedAnchor {
  id: string; role: UiRole; label: string; disabled: boolean; hidden: boolean; focused: boolean;
  /** Checkboxes only. */
  checked?: boolean;
}
export interface FocusDescription {
  format: 'this.ui-anchors/1';
  focused: string | null;
  /** Focusable anchors in focus order, with their place in the set. */
  focusOrder: (DescribedAnchor & {position: number; of: number; x: number; y: number; target: UiRect})[];
  /** Announced only: labels, status, disabled or out-of-view anchors. */
  others: DescribedAnchor[];
}
export function createFocusRing(options?: {
  /** Action name of each command. Defaults: `ui.next`, `ui.previous`, `ui.left`, `ui.right`, `ui.up`, `ui.down`, `ui.activate`. */
  actions?: Partial<Record<FocusCommand, string>>;
  /** Whether next/previous wrap around. Default true. */
  wrap?: boolean;
}): {
  readonly focused: string | null;
  update(projected: readonly ProjectedAnchor[]): FocusEvent[];
  apply(sample: Pick<InputActionSample, 'pressed'> & {focused?: boolean}): FocusEvent[];
  pointer(point: {x: number; y: number}): FocusEvent[];
  /** Focus a target by identifier, and activate it unless `activate` is false: how assistive technology goes to one. */
  choose(id: string, options?: {activate?: boolean}): FocusEvent[];
  describe(): FocusDescription;
  snapshot(): {format: 'this.ui-anchors/1'; focused: string | null};
  restore(saved: {format: 'this.ui-anchors/1'; focused: string | null}): void;
};
