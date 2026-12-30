// How a picture is taken, where nobody says how: a photographer looks at what there is, opens the lens until its middle tones are
// middling, tells the film what white is there, and has the lens that there are, in which each lamp spills a little over all of the
// picture. All of it is read from the light of
// the frame itself before any of that is shown, on a grid of the same size whatever the screen.

// Which curve of tones it is, of those that `show.wgsl` has.
const PHOTOGRAPH = 6u;
const PHOTOGRAPH_HDR = 7u;
const ACROSS = 160u;
const DOWN = 90u;
const CELLS = 14400u;
struct Eye {
  // What each of the three colours is multiplied by; and for how many frames it has looked at this.
  gain: vec3<f32>,
  long: f32,
  // Which frame that was: after another one than the last it begins anew.
  frame: vec4<u32>,
  // Of each cell its light, and how much of that there is, in doublings; and then what a lens spreads of all of them over it. (Behind that there
  // is room for what it spreads near, farther and all over, before they are put together.)
  cells: array<vec4<f32>, 57600>,
}
