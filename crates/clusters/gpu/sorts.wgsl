// Of which sort what a pixel shows is, by what its surface has that others have not: a bit for each.

// How many pixels wide the tiles are that the screen is cut into for them, and how many sorts there may be.
const SORT_WIDE = 64u;
const SORTS = 4u;
fn sort_named(pictured: bool, bends: bool) -> u32 {
  return select(0u, 1u, pictured && PICTURES) | select(0u, 2u, bends && BENDS);
}
// Whether what is drawn hangs on bones that somebody told of.
fn hangs(it: Drawn) -> bool {
  return (it.how & BENT) != 0u && things[it.thing].bones != 0u;
}
