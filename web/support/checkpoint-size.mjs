// What a world checkpoint weighs: its binary physics state plus the JSON of
// everything else. `JSON.stringify` alone is no measure: it writes a
// Uint8Array as one `"index":value` pair per byte, about nine times its size.
export function checkpointBytes(checkpoint) {
  let binary = 0;
  const rest = JSON.stringify(checkpoint, (key, value) => {
    if (!(value instanceof Uint8Array)) return value;
    binary += value.length;
    return null;
  });
  return {binary, json: new TextEncoder().encode(rest).length, total: binary + new TextEncoder().encode(rest).length};
}
