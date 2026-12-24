/**
 * How far a picture is from another of the same document, in bytes, rows from the top and `stride` bytes a pixel. What stands at
 * the edge of a face may be a pixel aside: a pixel is `out` by what it is beyond all of those of the reference around it. `aside`
 * is the share of them that would be out by more than `strict` two columns and two rows further on: what the measure is worth.
 */
export function alike(reference, picture, width, {strict = 2, from = 4, to = 4} = {}) {
  const height = reference.length / from / width, apart = [], out = [], moved = [];
  const beyond = (x, y, dx, dy) => {
    let most = 0;
    for (let c = 0; c < 3; c++) {
      let low = 255, high = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(height - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(width - 1, x + 1); i++) { const v = reference[from * (j * width + i) + c]; low = Math.min(low, v); high = Math.max(high, v); }
      const v = picture[to * (Math.min(height - 1, y + dy) * width + Math.min(width - 1, x + dx)) + c];
      most = Math.max(most, low - v, v - high);
    }
    return most;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y * width + x;
    apart.push(Math.max(...[0, 1, 2].map(c => Math.abs(reference[from * at + c] - picture[to * at + c]))));
    out.push(beyond(x, y, 0, 0)); moved.push(beyond(x, y, 2, 2));
  }
  apart.sort((a, b) => a - b);
  const quantile = q => apart[Math.min(apart.length - 1, Math.floor(q * apart.length))], share = list => list.filter(by => by > strict).length;
  return {pixels: apart.length, half: quantile(.5), most99: quantile(.99), beyond: share(out), worst: out.reduce((a, b) => Math.max(a, b), 0), aside: share(moved) / apart.length};
}
