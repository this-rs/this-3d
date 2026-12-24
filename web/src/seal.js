// What tells a state that was damaged on its way from the one that was written. It is no signature: whoever writes a state can
// write its seal as well.
const encoder = new TextEncoder(), P = [2654435761, 2246822519, 3266489917, 668265263], turned = (word, by) => word << by | word >>> 32 - by;
/** Sixteen letters that stand for these bytes and for this text. One word that is not the same always changes them. */
export function sealOf(bytes, text) {
  let a = 0x9e3779b1, b = 0x85ebca77;
  const take = word => { a = Math.imul(turned(a + Math.imul(word, P[1]) | 0, 13), P[0]); b = Math.imul(turned(b ^ Math.imul(word, P[2]), 17), P[3]); };
  for (const part of [bytes, encoder.encode(text)]) {
    const whole = part.byteLength >> 2, words = part.byteOffset % 4 ? new Uint32Array(part.slice(0, 4 * whole).buffer) : new Uint32Array(part.buffer, part.byteOffset, whole);
    for (let k = 0; k < whole; k++) take(words[k]);
    let last = 0; for (let k = 4 * whole; k < part.byteLength; k++) last = last << 8 | part[k];
    take(last); take(part.byteLength);
  }
  const settle = word => { word = Math.imul(word ^ word >>> 15, P[1]); word = Math.imul(word ^ word >>> 13, P[2]); return ((word ^ word >>> 16) >>> 0).toString(16).padStart(8, '0'); };
  return settle(a) + settle(b);
}
