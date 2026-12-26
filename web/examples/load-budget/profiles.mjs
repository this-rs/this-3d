// The budgets, by profile: milliseconds, bytes and counts, by their place in the report. Each was written before the machine that
// it names had run any of this, from what is left of a sixtieth of a second, 16.7 ms, once a host has done its own work; the only
// figures there were came from a Xeon at 2.1 GHz, which no profile names. A limit that is passed over is a failure to look
// into: `docs/load-budget.md` says what became of each that was, and of the four that were changed since.
//
// How often a page is given a frame says nothing of its graphics processor: `interval` is told, and held to nothing. What the
// graphics processor takes is held where a browser tells it, which only Chrome does; elsewhere it is not qualified.
const each = (values, make) => Object.fromEntries([1, 2, 4].map((scale, k) => [scale, make(values.map(list => Array.isArray(list) ? list[k] : list))]));
// Who ran it is read in the report, and never in the name of the profile that was asked for. A report that does not say its
// platform is that of a machine that is told by the rest; one that says another is refused.
const is = (value, pattern) => typeof value === 'string' && pattern.test(value), node24 = ({node}) => is(node, /^v24\./);
const SOFTWARE = /swiftshader|llvmpipe|software/i;
const macM1 = row => is(row.name, /^GitHub-hosted macos-?26$/) && row.cpu === 'Apple M1 (Virtual)' && row.cores === 3 && row.memoryGB === 7 && node24(row) &&
  (row.platform === undefined || is(row.platform, /^darwin(?: arm64)?$/)) && (row.arch === undefined || row.arch === 'arm64');
const drawnByM1 = engine => row => macM1(row) && is(row.engine, engine) && is(row.drawnBy, /Apple GPU|ANGLE.*Metal Renderer: Apple/) && !SOFTWARE.test(row.drawnBy);
const linux = row => is(row.name, /^GitHub-hosted ubuntu/i) && is(row.platform, /^linux(?: x64)?$/) && (row.arch === 'x64' || row.platform === 'linux x64') && node24(row);
// WebKit says `Apple GPU` of every machine. That one has no graphics processor at all.
const drawnBySoftware = row => is(row.engine, /^(?:chrome|chromium|firefox) /i) && is(row.drawnBy, SOFTWARE) || is(row.engine, /^(?:webkit(?:gtk)?|minibrowser) /i) && is(row.drawnBy, /^Apple GPU$|swiftshader|llvmpipe|software/i);
const M1 = {hardware: 'Apple M1, a Mac that GitHub hosts (macos-26): a virtual machine of three cores and 7 GB'};

// A server: ticks and nothing else, and as many worlds as it holds.
const ticks = (tick95, tick99, start = 250) => each([tick95, tick99, start], ([p95, p99, start]) => ({start, tick: {p95, p99}}));
const headless = (slower = 1) => { const by = list => list.map(value => value * slower); return {
  engine: {start: 600 * slower}, bodies: ticks(by([1.5, 3, 6]), by([4, 6, 10])), rigs: ticks(by([.5, 1, 2]), by([2, 3, 4])), cells: ticks(by([.5, 1, 2]), by([4, 4, 6])), worlds: ticks(by([1.5, 3, 6]), by([4, 6, 10])),
  // Four times the load may cost six times as much, and no more.
  curve: {bodies: {tick: 6}, rigs: {tick: 6}, cells: {tick: 6}, worlds: {tick: 6}}, cycles: {worlds: 0, heapGrowth: 60_000}, memory: {resident: 700e6},
  // Threads: each world to the bit what it is alone, whoever stops or throws beside it; what a tick of one takes of the clock, and
  // how much more of it that is than threads take which only count, on a machine that may be giving its processors to another;
  // and what is held by those that come and go.
  parallel: {differs: 0, others: 0, share: {2: .8, 4: .8}, beyond: {2: 1.5, 4: 1.5}, swell: slower > 1 ? 1.5 : 1.3}}; };

// A page: what a tick takes, what it takes to tell the graphics processor a frame, both of them in a frame, and the first picture.
const page = ({graphics, cold = 1500, start = 600, resident, away = true}) => {
  const load = (tick, submit, work, drawn) => each([tick, submit, work, drawn, start], ([tick, submit, work, drawn, start]) => ({start, tick: {p95: tick}, submit: {p95: submit}, work: {p95: work, p99: 16.7}, ...(graphics && drawn ? {graphics: {p50: drawn}} : {})}));
  // One limit for the graphics processor whatever the scale: a frame has as many pixels, and a processor with little to do goes slower (docs, first run).
  return {bodies: load([2, 3, 6], [3, 4, 6], [6, 8, 12], 6), instances: load(2, [2, 2, 3], [4, 4, 5], 10), rigs: load([2, 2, 3], [4, 5, 8], [6, 8, 12], 9), cells: load([2, 3, 4], [2, 3, 4], [5, 7, 10], 4), worlds: load([2, 4, 8], [3, 5, 8], [6, 9, 14]),
    // The first opening in a browser that has just started, and what that browser takes for a context of its own, held to nothing.
    cold: {start: cold},
    // Asked 60 ms more than it has for 45 frames, asleep for 4 s, without its contexts for 0.6 s: five ticks in a frame at most,
    // no rush afterwards, the first frame back within two, as before within twelve, everything there again, and a world that never knew. `away` is a page
    // that another tab hides for 4 s.
    trouble: {overload: {steps: 5, frames: 12, rush: 1.1, after: {work: {p95: 8}}}, sleep: {first: 5, rush: 1.1, work: 33.4, after: {work: {p95: 8}}}, context: {lost: 0, back: 1500, excess: 0, after: {work: {p95: 8}}}, world: {differs: 0}}, ...(away ? {away: {first: 5, rush: 1.1, after: {work: {p95: 8}}}} : {}),
    cycles: {worlds: 0, objectsGrowth: 0, bufferGrowth: 0, left: {buffers: 0, textures: 0, programs: 0, vertexArrays: 0, bufferBytes: 0}, wasmGrowth: 0, ...(graphics ? {heapGrowth: 200_000} : {})}, ...(resident ? {most: {resident}} : {})};
};

export const PROFILES = Object.freeze({
  'headless-m1': {kind: 'headless', name: 'headless-m1', ...M1, matches: macM1, fixedAt: '2026-12-24', budget: headless()},
  // What a pull request is held to: a shared machine, given three times as much.
  'headless-ci': {kind: 'headless', name: 'headless-ci', hardware: 'GitHub-hosted ubuntu-latest, x64, Node 24, shared', matches: linux, fixedAt: '2026-12-24', budget: {...headless(3), curve: {bodies: {tick: 7}, rigs: {tick: 7}, cells: {tick: 7}, worlds: {tick: 7}}}},
  // What a page is held to without a graphics processor: how many there are of each thing, and no time at all.
  'web-ci': {kind: 'web', name: 'web-ci', hardware: 'GitHub-hosted ubuntu, software rasteriser: counts, and no time', matches: row => linux(row) && drawnBySoftware(row), fixedAt: '2026-12-24', plan: {width: 480, height: 270, rounds: 1, warm: 10, trouble: {stalled: 20, quiet: 20, seen: 20, sleeps: 1}, cycles: 6},
    budget: {trouble: {overload: {steps: 5, rush: 1.1}, sleep: {first: 5, rush: 1.1}, context: {lost: 0, excess: 0}, world: {differs: 0}}, away: {first: 5, rush: 1.1}, cycles: {worlds: 0, objectsGrowth: 0, bufferGrowth: 0, left: {buffers: 0, textures: 0, programs: 0, vertexArrays: 0, bufferBytes: 0}, wasmGrowth: 0}}},
  'web-m1-chrome': {kind: 'web', name: 'web-m1-chrome', ...M1, matches: drawnByM1(/^chrome /i), fixedAt: '2026-12-24', plan: {width: 1280, height: 720, quality: 'standard'}, budget: page({graphics: true, resident: 1.8e9})},
  'web-m1-firefox': {kind: 'web', name: 'web-m1-firefox', ...M1, matches: drawnByM1(/^firefox /i), fixedAt: '2026-12-24', plan: {width: 1280, height: 720, quality: 'standard'}, budget: page({resident: 3e9})},
  'web-m1-safari': {kind: 'web', name: 'web-m1-safari', ...M1, matches: drawnByM1(/^Safari /i), fixedAt: '2026-12-24', plan: {width: 1280, height: 720, quality: 'standard'}, budget: page({})},
  // An application that owns the screen: larger, finer, in the view that the system lends.
  'desktop-m1': {kind: 'desktop', name: 'desktop-m1', ...M1, matches: drawnByM1(/^WKWebView$/), hardware: M1.hardware + ', in the WKWebView of an application', fixedAt: '2026-12-24', plan: {width: 1920, height: 1080, quality: 'high'}, budget: page({cold: 2500, start: 1000, away: false})},
});
