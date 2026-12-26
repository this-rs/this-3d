// Which programs light the pixels of a tile. What only some surfaces have, a picture that lies on them or bones that carry them, takes its time in a
// program at every pixel, whether there is any of it there or not: so a pixel is lit by one that was made with what is there, and with nothing else (`shade.wgsl`).

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(2) var<storage, read> matters: array<Matter>;
// Of each sort how many tiles have pixels of it, as a draw is told, 64 words apart; and which ones, for as many tiles as there are.
@group(1) @binding(3) var<storage, read_write> sorts: array<atomic<u32>>;
@group(1) @binding(4) var<storage, read_write> sorted: array<u32>;

const SKY = 0xffffffffu >> 7u;
const BEYOND = 0xffffffffu;
var<workgroup> shown: array<u32, 64>;
var<workgroup> here: atomic<u32>;

fn sort_of(k: u32) -> u32 {
  if (k == SKY) {
    return 0u;
  }
  let it = drawn[k];
  let own = things[it.thing];
  let at = words[2u * own.mesh];
  let matter = own.matter + (words[at + words[at + 4u] + 16u * it.cluster + 14u] & 0xffffu);
  return sort_named(wears(matters[matter].sides) && number(at + 10u) > 0.0, hangs(it));
}

@compute @workgroup_size(8, 8)
fn sort(@builtin(workgroup_id) tile: vec3<u32>, @builtin(local_invocation_id) local: vec3<u32>, @builtin(local_invocation_index) k: u32) {
  let pixel = SORT_WIDE * tile.xy + local.xy;
  // Read once by all before some go on alone, for the reason that `follow.wgsl` gives.
  let begun = drawn[0].how + bitcast<u32>(matters[0].roughness) + atomicLoad(&sorts[0]) + sorted[0];
  shown[k] = select(BEYOND, textureLoad(seen, min(pixel, view.size - 1u), 0).x >> 7u, all(pixel < view.size));
  workgroupBarrier();
  // Mostly those beside it show the same.
  let own = shown[k];
  if (own != BEYOND && (k == 0u || shown[k - 1u] != own) && !(begun == 0x7fffffffu && view.count == 0u)) {
    atomicOr(&here, 1u << sort_of(own));
  }
  workgroupBarrier();
  if (k == 0u) {
    let tiles = (view.size + SORT_WIDE - 1u) / SORT_WIDE;
    let bits = atomicLoad(&here);
    for (var one = 0u; one < SORTS; one++) {
      if (((bits >> one) & 1u) != 0u) {
        let at = atomicAdd(&sorts[64u * one + 1u], 1u);
        sorted[one * tiles.x * tiles.y + at] = tile.x | (tile.y << 16u);
      }
    }
  }
}
