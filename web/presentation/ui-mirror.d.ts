import type {FocusDescription} from './ui-anchors.js';

/**
 * The elements a focus ring is mirrored into: `<button>`, `<a>`, `<input type="checkbox">`, a live region for a status,
 * a `<span>` for a label. An element stays the same as long as its anchor does.
 */
export function createAnchorMirror(stage: HTMLElement, options: {
  /** Name of the drawing area, announced when focus is on none of its targets. */
  label: string;
  /** Words for a place in the focus order, said after the name. Default `3 of 11`; an empty string says nothing. */
  position?(at: number, of: number): string;
  /**
   * A click, a tap, or a screen reader that activates an element.
   * For `cause === 'pointer'`, use the coordinates with `ring.pointer`;
   * for `'direct'`, use `ring.choose(id)`. PointerEvent.pointerType takes
   * precedence over detail; older MouseEvent clicks use detail as a fallback.
   * This classifies the event, not the ultimate device: assistive software
   * may synthesize a complete pointing event.
   */
  onChoose?(id: string, event: MouseEvent, cause: 'pointer' | 'direct'): void;
  /** Something other than the mirror moved focus there: give it to `ring.choose(id, {activate: false})`. */
  onFocus?(id: string): void;
}): {
  /** Take `ring.describe()`. Returns the identifiers whose element was made, moved or removed. */
  update(description: FocusDescription): string[];
  element(id: string): HTMLElement | undefined;
  /** Removes what it made and leaves the stage as it was. */
  dispose(): void;
};
