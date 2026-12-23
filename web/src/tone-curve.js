// How light becomes the colours of a screen, worked out on the processor: the curves of Three's tone mappings, for the one
// colour that no shader of Three's takes through them, that of an empty background. crates/optics/src/air.rs has the same.
const mix = (a, b, t) => a + (b - a) * t, dot = (row, c) => row[0] * c[0] + row[1] * c[1] + row[2] * c[2], times = (rows, c) => rows.map(row => dot(row, c));
// Stephen Hill's fit of the reference rendering and output transforms.
const ACES_IN = [[.59719, .35458, .04823], [.07600, .90834, .01566], [.02840, .13383, .83777]], ACES_OUT = [[1.60475, -.53108, -.07367], [-.10208, 1.10813, -.00605], [-.00327, -.07276, 1.07602]];
// Troy Sobotka's AgX, by the polynomial of Benjamin Wrensch and the primaries of Rec. 2020.
const WIDE = [[.6274, .3293, .0433], [.0691, .9195, .0113], [.0164, .0880, .8956]], NARROW = [[1.6605, -.5876, -.0728], [-.1246, 1.1329, -.0083], [-.0182, -.1006, 1.1187]];
const AGX_IN = [[.856627153315983, .0951212405381588, .0482516061458583], [.137318972929847, .761241990602591, .101439036467562], [.11189821299995, .0767994186031903, .811302368396859]];
const AGX_OUT = [[1.1271005818144368, -.11060664309660323, -.016493938717834573], [-.1413297634984383, 1.157823702216272, -.016493938717834257], [-.14132976349843826, -.11060664309660294, 1.2519364065950405]];
const CURVES = {
  linear: c => c, reinhard: c => c.map(v => v / (1 + v)),
  // A sixth over a tenth brighter, for a room that is not dark.
  aces: c => times(ACES_OUT, times(ACES_IN, c.map(v => v / .6)).map(v => (v * (v + .0245786) - .000090537) / (v * (.983729 * v + .4329510) + .238081))),
  neutral(c) {
    const low = Math.min(...c), kept = c.map(v => v - (low < .08 ? low - 6.25 * low * low : .04)), peak = Math.max(...kept), start = .8 - .04;
    if (peak < start) return kept;
    const left = 1 - start, lower = 1 - left * left / (peak + left - start), grey = 1 - 1 / (.15 * (peak - lower) + 1);
    return kept.map(v => mix(v * lower / peak, lower, grey));
  },
  agx(c) {
    const curve = times(AGX_IN, times(WIDE, c)).map(v => {
      const x = Math.min(1, Math.max(0, (Math.log2(Math.max(v, 1e-10)) + 12.47393) / 16.499999));
      return 15.5 * x ** 6 - 40.14 * x ** 5 + 31.96 * x ** 4 - 6.868 * x ** 3 + .4298 * x * x + .1191 * x - .00232;
    });
    return times(NARROW, times(AGX_OUT, curve).map(v => Math.max(0, v) ** 2.2));
  },
};
/** Linear light through the curve that `environment` asks for, linear still. Without one an exposure changes nothing. */
export function toneCurve({toneMapping: name = 'none', exposure = 1} = {}, light) {
  return name === 'none' ? light : CURVES[name](light.map(v => v * exposure));
}
