// A document that somebody wrote is copied before it is read. One that is in itself a hundred thousand times would have the copy run
// out of stack, and say so in words that are not ours: how deep it goes is looked at first, one level after the other.
const DEEPEST = 64;
const holds = value => value !== null && typeof value === 'object' && !ArrayBuffer.isView(value);
/** A copy that shares nothing with `source`; `what` is what a refusal calls it. */
export function detached(source, what = 'document') {
  const seen = new Set();
  for (let level = holds(source) ? [source] : [], depth = 0; level.length > 0; depth++) {
    if (depth > DEEPEST) throw new TypeError(`Invalid ${what}: it is in itself more than ${DEEPEST} times`);
    const next = [];
    for (const value of level) for (const inner of Array.isArray(value) ? value : Object.values(value)) if (holds(inner) && !seen.has(inner)) { seen.add(inner); next.push(inner); }
    level = next;
  }
  return structuredClone(source);
}
