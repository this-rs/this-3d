# Spatial audio cue sampling

`@this-rs/3d/spatial-audio` is an optional presentation port. It has no
dependencies, browser context, hardware detection, autoplay, network access,
world mutation, or clip mixer. A host owns the listener, source positions,
media and device lifecycle, and decides when to apply these cues.

```js
import { sampleSpatialAudio } from '@this-rs/3d/spatial-audio';
const listener = { position: [0,0,0], forward: [0,0,-1], up: [0,1,0] };
const sources = [{ id: 'bell', position: [3,0,-4], gain: .8,
  referenceDistance: 1, maxDistance: 100 }];
const cues = sampleSpatialAudio(listener, sources, {
  outputAvailable: true, // host-supplied; use false without a device
  maxVoices: 8,
});
```

All positions and distances are in metres, within ±1,000,000 per axis.
Forward and up are usable nonparallel vectors. Right follows forward × up
in the right-handed world; a source directly above, below, behind or in
front adds no left/right bias. Colocation maps to center. Pan is the dot
product of the normalized listener-to-source direction and normalized right.

The linear amplitude is `gain * referenceDistance / max(referenceDistance,d)`,
not intensity. Below the reference distance the gain is clamped, and at
and beyond the exclusive `maxDistance` the host receives silence. The
stereo factors are `sqrt((1-pan)/2)` and `sqrt((1+pan)/2)`, so the sum of
channel powers equals the attenuated amplitude squared.

A source may point somewhere: `forward` and
`cone: {innerDegrees, outerDegrees, outerGain}`. Seen from the source, the
angle between `forward` and the listener decides a factor on the amplitude:
1 within `innerDegrees` (a whole angle), `outerGain` (0 by default) beyond
`outerDegrees`, linear in the angle between. The cue reports it as
`directivity`; a source without a cone has no such field. A listener on the
source itself hears factor 1.

At most 64 sources per snapshot. IDs must be unique. For a requested
voice quota, loudness after distance attenuation ranks active cues,
breaking ties by ascending ID (code-unit order). Output remains in
input order. Disconnected, muted, missing-device, out-of-range and
over-budget cues return exactly zero on both channels. A host can also
leave disconnected IDs out of the next snapshot; the sampler has no
persistent slots. No sound is played by the sampler.

This is the audio-cue portion only. Adapter-owned sources,
scheduling/playback, HRTF, occlusion, Doppler and output-driver integration
are not implied; focus and accessible UI are a separate port, `@this-rs/3d/ui-anchors`. The host
must smooth gain or apply fades at the cutoff if it needs click-free output.
