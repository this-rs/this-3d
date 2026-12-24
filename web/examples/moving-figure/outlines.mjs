// How far one outline is from another, from pictures of what each covers: so many bytes a pixel, more than nothing where it is.
/**
 * The furthest that a pixel which only one of them covers is from the other, in pixels, and how many of those there are. A pixel
 * beside the other is at one; `most` is where it stops looking.
 */
export function outlinesApart(a, b, width, {most = 64, bytes = 4} = {}) {
  const height = a.length / bytes / width, covers = (mask, x, y) => x >= 0 && y >= 0 && x < width && y < height && mask[bytes * (y * width + x)] > 0;
  let furthest = 0, pixels = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [one, other] = [covers(a, x, y), covers(b, x, y)];
    if (one === other) continue;
    pixels++;
    // To the nearest pixel that is as this one would have to be: rings of squares, until one is nearer than any beyond.
    const mask = one ? b : a; let near = most * most;
    for (let ring = 1; ring * ring < near; ring++) for (let along = -ring; along <= ring; along++) for (const [dx, dy] of [[along, -ring], [along, ring], [-ring, along], [ring, along]]) if (covers(mask, x + dx, y + dy)) near = Math.min(near, dx * dx + dy * dy);
    furthest = Math.max(furthest, Math.sqrt(near));
  }
  return {furthest, pixels};
}
