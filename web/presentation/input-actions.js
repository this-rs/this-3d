// Device polling, event ordering and submission to the simulation are host-owned.
const MAX_COUNT = 256;
const kinds = new Set(['keyboard', 'gamepad', 'touch']);
const token = value => typeof value === 'string' && value.length <= 64 && /^[a-zA-Z0-9]/.test(value) && !/[^a-zA-Z0-9_.:-]/.test(value);
const natural = value => Number.isSafeInteger(value) && value >= 0;
const controlKey = (kind, control) => kind + '/' + control;
const slotKey = (kind, device, control) => kind + '/' + device + '/' + control;
function checkedList(value, label) {
  if (!Array.isArray(value) || value.length > MAX_COUNT) throw new RangeError(label + ' must be an array of at most ' + MAX_COUNT);
}
function sortedDifference(left, right) {
  return [...left].filter(action => !right.has(action)).sort();
}

const magnitude = value => typeof value === 'number' && Number.isFinite(value) && value >= -1 && value <= 1;

// A binding maps one control either to a named action or to a named axis.
function compile(bindings) {
  checkedList(bindings, 'bindings');
  const map = new Map();
  for (const binding of bindings) {
    const hasAction = binding?.action !== undefined, hasAxis = binding?.axis !== undefined;
    if (!binding || !kinds.has(binding.kind) || !token(binding.control) || hasAction === hasAxis ||
        (hasAction && (!token(binding.action) || binding.scale !== undefined)) ||
        (hasAxis && (!token(binding.axis) || (binding.scale !== undefined && (!magnitude(binding.scale) || binding.scale === 0))))) {
      throw new TypeError('invalid input binding');
    }
    const key = controlKey(binding.kind, binding.control);
    if (map.has(key)) throw new TypeError('duplicate input binding');
    map.set(key, hasAction ? {action: binding.action} : {axis: binding.axis, scale: binding.scale ?? 1});
  }
  return map;
}

/**
 * Sample logical actions and axes on explicit host ticks, without any DOM
 * access. `deadzone` applies to each analog control before axes are summed.
 * With `pulses`, an action pressed and let go between two samples is told as
 * both: a tap during a long frame, or the instant press of a screen reader.
 */
export function createInputActionSampler(bindings, {initialTick = 0, focused = true, deadzone = 0, pulses = false} = {}) {
  if (!natural(initialTick) || typeof focused !== 'boolean' || typeof pulses !== 'boolean') throw new TypeError('invalid initial input state');
  if (typeof deadzone !== 'number' || !(deadzone >= 0 && deadzone <= .9)) throw new RangeError('input deadzone must be within 0..0.9');
  let map = compile(bindings);
  const shaped = value => {
    const size = Math.abs(value);
    return size <= deadzone ? 0 : Math.sign(value) * (size - deadzone) / (1 - deadzone);
  };

  // slots: held digital actions. levels: non-zero contributions to an axis.
  let previousTick = initialTick, epoch = 0, slots = new Map(), levels = new Map(), reported = new Set();
  return Object.freeze({
    get epoch() { return epoch; },
    /**
     * Replace every binding at once. All held controls are released and a
     * new epoch starts, so events stamped before the change are ignored.
     * An invalid set changes nothing. Returns the epoch to stamp events with.
     */
    rebind(next) {
      const compiled = compile(next);
      if (epoch === Number.MAX_SAFE_INTEGER) throw new RangeError('focus epoch exhausted');
      map = compiled;
      slots = new Map();
      levels = new Map();
      return ++epoch;
    },
    sample(tick, events) {
      if (!natural(tick) || tick <= previousTick) throw new RangeError('input tick must increase');
      checkedList(events, 'events');
      let nextEpoch = epoch, nextFocused = focused, ignored = 0;
      const nextSlots = new Map(slots), nextLevels = new Map(levels), struck = new Set();
      const room = slot => {
        if (!nextSlots.has(slot) && !nextLevels.has(slot) && nextSlots.size + nextLevels.size >= MAX_COUNT) throw new RangeError('held input budget exhausted');
      };
      for (const event of events) {
        if (event?.type === 'focus') {
          if (typeof event.focused !== 'boolean') throw new TypeError('invalid focus state');
          if (event.focused === nextFocused) continue;
          if (nextEpoch === Number.MAX_SAFE_INTEGER) throw new RangeError('focus epoch exhausted');
          nextFocused = event.focused;
          nextEpoch++;
          struck.clear();
          nextSlots.clear();
          nextLevels.clear();
        } else if ((event?.type === 'digital' || event?.type === 'analog') && kinds.has(event.kind) && token(event.device) &&
                   token(event.control) && natural(event.epoch) &&
                   (event.type === 'digital' ? typeof event.down === 'boolean' : magnitude(event.value))) {
          const target = map.get(controlKey(event.kind, event.control));
          // An analog control cannot drive an action: there is no threshold here.
          if (!nextFocused || event.epoch !== nextEpoch || target === undefined ||
              (event.type === 'analog' && target.axis === undefined)) {
            ignored++;
            continue;
          }
          const slot = slotKey(event.kind, event.device, event.control);
          if (target.axis !== undefined) {
            const level = (event.type === 'digital' ? (event.down ? 1 : 0) : shaped(event.value)) * target.scale;
            if (level === 0) nextLevels.delete(slot);
            else { room(slot); nextLevels.set(slot, {axis: target.axis, level}); }
          } else if (event.down) {
            room(slot);
            if (pulses && !nextSlots.has(slot)) struck.add(target.action);
            nextSlots.set(slot, target.action);
          } else {
            nextSlots.delete(slot);
          }
        } else {
          throw new TypeError('invalid input event');
        }
      }
      const after = new Set(nextSlots.values());
      // Struck and no longer held, by any control: both edges fell between two samples.
      const brief = [...struck].filter(action => !after.has(action) && !reported.has(action));
      const result = {
        tick, epoch: nextEpoch, focused: nextFocused, held: [...after].sort(),
        pressed: sortedDifference(new Set([...after, ...brief]), reported), released: sortedDifference(new Set([...reported, ...brief]), after), ignored,
      };
      // Axes appear only when a binding declares one. Every declared axis is
      // listed, in name order, as the clamped sum of its live controls.
      const names = [...new Set([...map.values()].filter(target => target.axis !== undefined).map(target => target.axis))].sort();
      if (names.length) {
        const sums = new Map(names.map(name => [name, 0]));
        // Sum in slot order so the result does not depend on event order.
        for (const slot of [...nextLevels.keys()].sort()) {
          const {axis, level} = nextLevels.get(slot);
          sums.set(axis, sums.get(axis) + level);
        }
        result.axes = Object.fromEntries(names.map(name => [name, Math.max(-1, Math.min(1, sums.get(name)))]));
      }
      previousTick = tick;
      epoch = nextEpoch;
      focused = nextFocused;
      slots = nextSlots;
      levels = nextLevels;
      reported = after;
      return result;
    },
  });
}

/**
 * Two sampled axes as a planar move within the unit disc, the shape a world
 * actor intent takes. Missing axes count as zero.
 */
export function axesToMove(axes, x, z) {
  if (axes === null || typeof axes !== 'object' || !token(x) || !token(z)) throw new TypeError('invalid axes or axis name');
  const a = axes[x] ?? 0, b = axes[z] ?? 0;
  if (!magnitude(a) || !magnitude(b)) throw new RangeError('axis value out of range');
  const length = Math.hypot(a, b);
  return length > 1 ? [a / length, b / length] : [a, b];
}
