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

/** Sample digital logical actions on explicit host ticks, without any DOM access. */
export function createInputActionSampler(bindings, {initialTick = 0, focused = true} = {}) {
  if (!natural(initialTick) || typeof focused !== 'boolean') throw new TypeError('invalid initial input state');
  checkedList(bindings, 'bindings');
  const map = new Map();
  for (const binding of bindings) {
    if (!binding || !kinds.has(binding.kind) || !token(binding.control) || !token(binding.action)) {
      throw new TypeError('invalid input binding');
    }
    const key = controlKey(binding.kind, binding.control);
    if (map.has(key)) throw new TypeError('duplicate input binding');
    map.set(key, binding.action);
  }

  let previousTick = initialTick, epoch = 0, slots = new Map();
  return Object.freeze({
    sample(tick, events) {
      if (!natural(tick) || tick <= previousTick) throw new RangeError('input tick must increase');
      checkedList(events, 'events');
      let nextEpoch = epoch, nextFocused = focused, ignored = 0;
      const nextSlots = new Map(slots);
      for (const event of events) {
        if (event?.type === 'focus') {
          if (typeof event.focused !== 'boolean') throw new TypeError('invalid focus state');
          if (event.focused === nextFocused) continue;
          if (nextEpoch === Number.MAX_SAFE_INTEGER) throw new RangeError('focus epoch exhausted');
          nextFocused = event.focused;
          nextEpoch++;
          nextSlots.clear();
        } else if (event?.type === 'digital' && kinds.has(event.kind) && token(event.device) &&
                   token(event.control) && typeof event.down === 'boolean' && natural(event.epoch)) {
          const action = map.get(controlKey(event.kind, event.control));
          if (!nextFocused || event.epoch !== nextEpoch || action === undefined) {
            ignored++;
            continue;
          }
          const slot = slotKey(event.kind, event.device, event.control);
          if (event.down) {
            if (!nextSlots.has(slot) && nextSlots.size >= MAX_COUNT) throw new RangeError('held input budget exhausted');
            nextSlots.set(slot, action);
          } else {
            nextSlots.delete(slot);
          }
        } else {
          throw new TypeError('invalid input event');
        }
      }
      const before = new Set(slots.values()), after = new Set(nextSlots.values());
      const result = {
        tick, epoch: nextEpoch, focused: nextFocused, held: [...after].sort(),
        pressed: sortedDifference(after, before), released: sortedDifference(before, after), ignored,
      };
      previousTick = tick;
      epoch = nextEpoch;
      focused = nextFocused;
      slots = nextSlots;
      return result;
    },
  });
}
