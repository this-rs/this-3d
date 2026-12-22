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

## Playing them

`@this-rs/3d/audio-output` plays the cues through Web Audio: one gain a side
for each source, and nothing else.

```js
import {createAudioOutput} from '@this-rs/3d/audio-output';

const output = createAudioOutput(audioContext);     // the host's, started on a gesture
output.attach('bell', bellNode);                    // any AudioNode; silent until its first cue
output.apply(sampleSpatialAudio(listener, sources, {outputAvailable: true}));  // each frame
```

A source is made one channel first, for its place decides what each side
hears. One that has no cue is silent. A level glides to its new value in
`glide` seconds (0.02 unless told otherwise), for a step in the middle of a
sound is heard as a click; `glide: 0` steps. `destination` puts it before a
mixer of the host instead of the speakers.

`node scripts/audio-output.mjs` measures it from the other end. A tone is
played by a real browser into the sound server of the system, what comes out
of it is recorded, and its level on each side is compared with the one that
the sampler worked out: 17 places, eight of which turn a directed source from
the listener to its back, through the inner cone, the outer one and between
them.

| Engine | Largest difference, of full level |
| --- | --- |
| Chrome 158 | 1.0·10⁻⁴ |
| Firefox 162 | 8.9·10⁻⁸ |
| WebKitGTK 2.52.6 | 2.2·10⁻⁷ |

With `--render` the same places go through Chrome's offline renderer, which
needs no sound server and is what every pull request runs (2.4·10⁻⁷); it also
checks that a glide leaves no click, where a step does.

## Limits

No HRTF, occlusion, reverberation or Doppler: left and right only, so a source
ahead and one behind sound the same. No scheduling, no loading or decoding of
sounds. The recording is taken where the system would hand it to a sound card:
no loudspeaker and no ear. Focus and accessible UI are a separate port,
[`@this-rs/3d/ui-anchors`](ui-anchors.md).
