// What no host meant to write: a document with one thing in it lost, turned into another, or out of all proportion; and bytes
// that were cut, stretched or flipped. Everything is drawn from a seed, so that what went wrong can be drawn again.
const random = seed => () => ((seed = Math.imul(seed ^ seed >>> 15, seed | 1) + 0x6d2b79f5 | 0) >>> 0) / 2 ** 32;
// Nobody writes in it, or it would be deep no more for those that come after.
const DEEP = (() => { let inner = Object.freeze([]); for (let k = 0; k < 100_000; k++) inner = Object.freeze([inner]); return inner; })();
/** What takes the place of a value, by name. */
const VALUES = {
  nothing: undefined, null: null, true: true, text: 'x', 'empty text': '', 'long text': 'x'.repeat(200_000), proto: '__proto__', 'text of a number': '1',
  zero: 0, 'minus one': -1, half: .5, huge: 1e308, 'out of integers': 2 ** 53, 'not a number': NaN, infinite: -Infinity, 'minus zero': -0,
  'empty list': [], 'empty object': {}, 'list of nothing': [null], 'very deep': DEEP, 'very long': Array(5000).fill(0), 'a function': () => 1, 'a date': new Date(0), 'big integer': 10n,
};
const inside = value => value !== null && typeof value === 'object' && !ArrayBuffer.isView(value) && !(value instanceof Map) && !(value instanceof Set);
/** Every place of a document: the object or the list that holds it, and its name there. */
function placesOf(value, path = [], out = []) {
  if (!inside(value)) return out;
  for (const key of Array.isArray(value) ? value.keys() : Object.keys(value)) { out.push([...path, key]); placesOf(value[key], [...path, key], out); }
  return out;
}
const reach = (value, path) => path.reduce((at, key) => at[key], value);

/** `sample` with a list that is in itself a hundred thousand times, in `count` of its places, from its first to its last. */
export function* deepDocuments(sample, count) {
  const places = placesOf(sample), every = Math.max(1, Math.floor(places.length / count));
  for (let k = 0; k < places.length; k += every) {
    const document = structuredClone(sample), path = places[k];
    reach(document, path.slice(0, -1))[path.at(-1)] = DEEP;
    yield {document, said: `${path.join('.')} is very deep`};
  }
}
/** `count` documents that differ from `sample` in one place, two at times, each with what was done to it. */
export function* hostileDocuments(sample, count, seed = 1) {
  const r = random(seed), places = placesOf(sample), pick = list => list[Math.floor(r() * list.length)];
  for (let k = 0; k < count; k++) {
    const document = structuredClone(sample), said = [];
    for (let edits = r() < .2 ? 2 : 1; edits > 0; edits--) {
      const path = pick(places), name = path.at(-1), kind = r();
      let holder; try { holder = reach(document, path.slice(0, -1)); } catch { continue; }
      if (!inside(holder) || Object.isFrozen(holder) || !(name in holder) || holder[name] === DEEP) continue;
      const own = holder[name];
      if (kind < .62) { const [word, value] = pick(Object.entries(VALUES)); holder[name] = inside(value) && word !== 'very deep' ? structuredClone(value) : value; said.push(`${path.join('.')} is ${word}`); }
      else if (kind < .72) { if (Array.isArray(holder)) holder.splice(name, 1); else delete holder[name]; said.push(`${path.join('.')} is not there`); }
      else if (kind < .8 && !Array.isArray(holder)) { holder[pick(['x', 'constructor', 'toString', '__proto__x', name + ' '])] = 1; said.push(`something else beside ${path.join('.')}`); }
      else if (kind < .88 && Array.isArray(own) && own.length) { let again; try { again = structuredClone(own); } catch { continue; } own.push(...again); said.push(`${path.join('.')} twice over`); }
      else if (typeof own === 'number') { holder[name] = own * pick([-1, 1e-9, 1e3, 1e9, 1.5]); said.push(`${path.join('.')} is ${holder[name]}`); }
      else if (typeof own === 'string') { holder[name] = pick([own + own, own.slice(1), own.toUpperCase(), own + '\u0000']); said.push(`${path.join('.')} reads ${JSON.stringify(holder[name]).slice(0, 40)}`); }
      else { const other = pick(places); holder[name] = structuredClone(reach(sample, other)); said.push(`${path.join('.')} is what ${other.join('.')} is`); }
    }
    if (said.length) yield {document, said: said.join('; ')};
  }
}
/** `count` strings of bytes that differ from `sample`: cut short, longer, with bits that were flipped, bytes that are others, or a part of it moved. */
export function* hostileBytes(sample, count, seed = 1) {
  const r = random(seed), at = () => Math.floor(r() * sample.length);
  for (let k = 0; k < count; k++) {
    const kind = r(); let bytes = Uint8Array.from(sample), said;
    if (kind < .2) { const end = at(); bytes = bytes.slice(0, end); said = 'cut at ' + end; }
    else if (kind < .3) { const more = 1 + Math.floor(r() * 64); bytes = Uint8Array.from({length: sample.length + more}, (_, i) => i < sample.length ? sample[i] : Math.floor(r() * 256)); said = more + ' bytes more'; }
    else if (kind < .7) { const where = r() < .5 ? at() : Math.floor(r() * Math.min(200, sample.length)); bytes[where] ^= 1 << Math.floor(r() * 8); said = 'a bit of byte ' + where; }
    else if (kind < .9) { const where = 4 * Math.floor(at() / 4), word = [0, 0xffffffff, 0x7fffffff, 1][Math.floor(r() * 4)]; for (let i = 0; i < 4 && where + i < bytes.length; i++) bytes[where + i] = word >>> 8 * i; said = `word ${where} is ${word}`; }
    else { const [from, to] = [at(), at()], long = Math.floor(r() * 200); bytes.set(sample.subarray(from, Math.min(from + long, sample.length, from + sample.length - to)), to); said = `${long} bytes of ${from} at ${to}`; }
    yield {bytes, said};
  }
}
const ASTRAY = [
  // Of JavaScript, when something was taken for what it is not.
  /cannot read propert|cannot set propert|cannot destructure|cannot convert|cannot mix bigint|cannot access|reading '/i,
  /is not (?:a function|iterable|a constructor|defined|extensible)|(?:undefined|null) is not|is read-only|reduce of empty/i,
  /invalid (?:typed )?array length|invalid string length|maximum call stack|offset is out|start offset|source is too large|array buffer allocation/i,
  // Of WebAssembly, and of the Rust that it was made of.
  /memory access|unreachable|table index|recursive use|unwrap|null function|divide by zero|null pointer/i,
];
/** Whether an error says that the code went where it was not meant to go, and not that somebody looked and refused. */
export const stumbled = error => !(error instanceof Error) || !error.message || error.name === 'AssertionError' || ASTRAY.some(sign => sign.test(error.message));
