// Of which sort what a pixel shows is, by what its surface has that others have not: a bit for each.

// How many pixels wide the tiles are that the screen is cut into for them, and how many sorts there may be.
const SORT_WIDE = 64u;
const SORTS = 2u;
fn sort_named(pictured: bool) -> u32 {
  return select(0u, 1u, pictured && PICTURES);
}
