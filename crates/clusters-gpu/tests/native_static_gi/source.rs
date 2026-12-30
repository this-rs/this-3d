//! Test-only reader for a single source-bound receipt from the existing static
//! GI V2 renderer. No traversal, sample generation, rendering or default changes.
use this_3d_clusters::gi_ledger::{GI_LIMIT, GiCode, GiLedger};

const HEADER: usize = 7_211_012;
const LEDGER: usize = 7_211_028;
const SLOT: usize = 8_259_604;
const ID: usize = 10_356_756;
const TILES: u32 = 65_536;
const STATIC: u32 = 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct SourceKey {
    scene: [u32; 8],
    epoch: u32,
    pixel: [u32; 2],
    source: [u32; 3],
    point: [u32; 3],
    face: u32,
    clip: [u32; 16],
    camera: [u32; 7],
    illumination: [u32; 20],
    environment: [u32; 21],
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Refusal {
    Format,
    StaleScene,
    NotFixedSample,
    NotVisible,
    SourceChanged,
    Fault(u32),
    Token,
    Ledger,
    StaleRequest,
    InvalidCount,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Complete {
    pub(crate) samples: u32,
    pub(crate) direct: [f32; 3],
    pub(crate) indirect: [f32; 3],
}
#[derive(Clone, Debug)]
pub(crate) struct Snapshot {
    pub(crate) source: SourceKey,
    pub(crate) begun: u32,
    pub(crate) finished: u32,
    complete: Option<Complete>,
}
fn word(bytes: &[u8], i: usize) -> Option<u32> {
    let at = i.checked_mul(4)?;
    Some(u32::from_le_bytes(
        bytes.get(at..at.checked_add(4)?)?.try_into().ok()?,
    ))
}
fn words<const N: usize>(w: impl Fn(usize) -> Option<u32>, at: usize) -> Result<[u32; N], Refusal> {
    let mut a = [0; N];
    for (i, x) in a.iter_mut().enumerate() {
        *x = w(at + i).ok_or(Refusal::Format)?;
    }
    Ok(a)
}
/// Read actual Native .seen slot and Drawn 64-byte canonical source row.
fn native_seen(seen: &[u8], drawn: &[u8], pixel: usize) -> Result<[u32; 3], Refusal> {
    let who = word(seen, pixel).ok_or(Refusal::Format)?;
    if who == u32::MAX {
        return Err(Refusal::NotVisible);
    }
    let i = (who >> 7) as usize * 16;
    Ok([
        word(drawn, i + 6).ok_or(Refusal::Format)?,
        word(drawn, i + 7).ok_or(Refusal::Format)?,
        who & 127,
    ])
}
/// Sparse read callback also permits deterministic malformed-buffer unit tests.
/// In the real fixture it points at the SAME glow read used by the existing snapshot.
pub(crate) fn capture(
    glow: impl Fn(usize) -> Option<u32>,
    view: &[u8],
    seen: &[u8],
    drawn: &[u8],
    scene: [u32; 8],
    pixel: [u32; 2],
) -> Result<Snapshot, Refusal> {
    if view.len() != 384 {
        return Err(Refusal::Format);
    }
    let v = |i| word(view, i);
    let [w, h] = words::<2>(v, 36)?;
    let [tx, ty, tile] = words::<3>(v, 92)?;
    let flags = v(40).ok_or(Refusal::Format)?;
    if flags & STATIC == 0
        || flags & 128 == 0
        || flags & 256 == 0
        || flags & (32 | 512) != 0
        || words::<2>(v, 64)? != [0; 2]
        || w == 0
        || h == 0
        || tile == 0
        || tx != w.div_ceil(tile)
        || ty != h.div_ceil(tile)
        || tx.checked_mul(ty).is_none_or(|n| n > TILES)
        || pixel[0] >= w
        || pixel[1] >= h
    {
        return Err(Refusal::NotFixedSample);
    }
    let [x, y] = pixel.map(|p| p / tile);
    let center = [
        (x * tile).saturating_add(tile / 2).min(w - 1),
        (y * tile).saturating_add(tile / 2).min(h - 1),
    ];
    if pixel != center {
        return Err(Refusal::NotFixedSample);
    }
    let n = (w as usize)
        .checked_mul(h as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or(Refusal::Format)?;
    if seen.len() != n {
        return Err(Refusal::Format);
    }
    let p = (pixel[1] as usize) * (w as usize) + pixel[0] as usize;
    let pixel_index = u32::try_from(p).map_err(|_| Refusal::Format)?;
    let at = (y * tx + x) as usize;
    let header = words::<16>(&glow, HEADER)?;
    if header[..4] != [0x444c4947, 2, 32, TILES] || header[4] == 0 || header[5..8] != [0; 3] {
        return Err(Refusal::Format);
    }
    if scene == [0; 8] || header[8..] != scene {
        return Err(Refusal::StaleScene);
    }
    let epoch = header[4];
    let spot = words::<12>(&glow, 12 * at)?;
    let source = native_seen(seen, drawn, p)?;
    if spot[4..7] != source {
        return Err(Refusal::SourceChanged);
    }
    let point = std::array::from_fn(|i| spot[i]);
    if !point.map(f32::from_bits).iter().all(|v| v.is_finite())
        || !f32::from_bits(spot[11]).is_finite()
        || f32::from_bits(spot[11]) <= 0.
    {
        return Err(Refusal::Format);
    }
    let source = SourceKey {
        scene,
        epoch,
        pixel,
        source,
        point,
        face: spot[3],
        clip: words(v, 0)?,
        camera: words(v, 32)?,
        illumination: words(v, 44)?,
        environment: words(v, 68)?,
    };
    let slot = words::<32>(&glow, SLOT + 32 * at)?;
    let raw = words::<16>(&glow, LEDGER + 16 * at)?;
    let id = words::<4>(&glow, ID + 4 * at)?;
    if slot[3] == 8 {
        return Err(Refusal::Fault(slot[31]));
    }
    if raw == [0; 16] {
        if slot != [0; 32] {
            return Err(Refusal::Ledger);
        }
        return Ok(Snapshot {
            source,
            begun: 0,
            finished: 0,
            complete: None,
        });
    }
    let ledger = GiLedger {
        words: std::array::from_fn(|i| std::array::from_fn(|j| raw[4 * i + j])),
    };
    if ledger.check(epoch) != GiCode::Ok {
        return Err(Refusal::Ledger);
    }
    let e = ledger.estimate();
    if e.n > 0 && id[..3] != source.source {
        return Err(Refusal::SourceChanged);
    }
    let complete = match slot[3] {
        0 => {
            if slot != [0; 32] || e.n != e.m {
                return Err(Refusal::Ledger);
            }
            e.complete.then_some(Complete {
                samples: e.n,
                direct: e.direct,
                indirect: e.indirect_partial,
            })
        }
        1 | 2 | 4 | 5 | 6 | 7 => {
            let primary = matches!(slot[3], 4..=6);
            let expected = if primary { e.n } else { e.m };
            if (primary && e.n != e.m)
                || (!primary && e.n != e.m + 1)
                || slot[..3] != [epoch, expected, at as u32]
                || slot[4..7] != source.source
                || slot[7] != pixel_index
                || slot[8..11] != source.point
                || slot[12] != source.face
            {
                return Err(Refusal::Token);
            }
            None // no partial publication even if previous counts were complete
        }
        _ => return Err(Refusal::Format),
    };
    Ok(Snapshot {
        source,
        begun: e.n,
        finished: e.m,
        complete,
    })
}
/// Exact source request, not proximity transfer. A later receipt with a
/// different sample target must be reconsidered, rather than silently reused.
pub(crate) fn consume(
    expected: &SourceKey,
    snapshot: &Snapshot,
    samples: u32,
) -> Result<Option<Complete>, Refusal> {
    if samples == 0 || samples > GI_LIMIT {
        return Err(Refusal::InvalidCount);
    }
    if &snapshot.source != expected {
        return Err(Refusal::StaleRequest);
    }
    Ok(snapshot.complete.filter(|e| e.samples == samples))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    struct Fixture {
        glow: BTreeMap<usize, u32>,
        view: Vec<u8>,
        seen: Vec<u8>,
        drawn: Vec<u8>,
        scene: [u32; 8],
        pixel: [u32; 2],
    }
    fn put(bytes: &mut [u8], i: usize, w: u32) {
        bytes[4 * i..4 * i + 4].copy_from_slice(&w.to_le_bytes());
    }
    impl Fixture {
        fn new() -> Self {
            let mut f = Self {
                glow: BTreeMap::new(),
                view: vec![0; 384],
                seen: vec![0; 16],
                drawn: vec![0; 64],
                scene: [7; 8],
                pixel: [1, 1],
            };
            for (i, w) in [
                (36, 2),
                (37, 2),
                (40, STATIC | 128 | 256),
                (92, 2),
                (93, 2),
                (94, 1),
            ] {
                put(&mut f.view, i, w);
            }
            put(&mut f.seen, 3, 5);
            put(&mut f.drawn, 6, 9);
            put(&mut f.drawn, 7, 17);
            let header = [
                0x444c4947, 2, 32, TILES, 19, 0, 0, 0, 7, 7, 7, 7, 7, 7, 7, 7,
            ];
            f.set(HEADER, &header);
            f.set(
                36,
                &[
                    0.25_f32.to_bits(),
                    0,
                    1.0_f32.to_bits(),
                    123,
                    9,
                    17,
                    5,
                    123,
                    0,
                    0,
                    0,
                    1.0_f32.to_bits(),
                ],
            );
            let mut ledger = GiLedger::new(19);
            assert_eq!(ledger.begin(19, 0, [0.25; 3], [0.; 3]), GiCode::Ok);
            assert_eq!(ledger.finish(19, 0, [0.125; 3], [0.; 3]), GiCode::Ok);
            let raw: Vec<_> = ledger.words.into_iter().flatten().collect();
            f.set(LEDGER + 3 * 16, &raw);
            f.set(ID + 3 * 4, &[9, 17, 5, 0]);
            f
        }
        fn set(&mut self, at: usize, w: &[u32]) {
            for (i, &x) in w.iter().enumerate() {
                self.glow.insert(at + i, x);
            }
        }
        fn read(&self) -> Result<Snapshot, Refusal> {
            capture(
                |i| Some(*self.glow.get(&i).unwrap_or(&0)),
                &self.view,
                &self.seen,
                &self.drawn,
                self.scene,
                self.pixel,
            )
        }
    }
    #[test]
    fn exact_completed_native_ledger_consumer_and_stale_refusals() {
        let mut f = Fixture::new();
        let a = f.read().unwrap();
        assert_eq!((a.begun, a.finished), (1, 1));
        assert_eq!(
            consume(&a.source, &a, 1),
            Ok(Some(Complete {
                samples: 1,
                direct: [0.25; 3],
                indirect: [0.125; 3]
            }))
        );
        assert_eq!(consume(&a.source, &a, 2), Ok(None));
        f.set(36, &[0.5_f32.to_bits()]);
        let moved = f.read().unwrap();
        assert_eq!(consume(&a.source, &moved, 1), Err(Refusal::StaleRequest));
        f.set(36, &[0.25_f32.to_bits()]);
        f.set(39, &[999]);
        assert_eq!(
            consume(&a.source, &f.read().unwrap(), 1),
            Err(Refusal::StaleRequest)
        );
        f.set(39, &[123]);
        put(&mut f.view, 32, 1.0_f32.to_bits());
        assert_eq!(
            consume(&a.source, &f.read().unwrap(), 1),
            Err(Refusal::StaleRequest)
        );
        put(&mut f.view, 32, 0);
        put(&mut f.drawn, 7, 18);
        assert!(matches!(f.read(), Err(Refusal::SourceChanged)));
        put(&mut f.drawn, 7, 17);
        f.scene[0] = 99;
        assert!(matches!(f.read(), Err(Refusal::StaleScene)));
    }
    #[test]
    fn pending_cannot_be_consumed_and_faults_keep_their_code() {
        let mut f = Fixture::new();
        let a = f.read().unwrap();
        let mut pending = [0; 32];
        pending[..4].copy_from_slice(&[19, 1, 3, 4]); // V2_PRIMARY_WAIT
        pending[4..8].copy_from_slice(&[9, 17, 5, 3]);
        pending[8..11].copy_from_slice(&[0.25_f32.to_bits(), 0, 1.0_f32.to_bits()]);
        pending[12] = 123;
        f.set(SLOT + 3 * 32, &pending);
        let b = f.read().unwrap();
        assert_eq!((b.begun, b.finished), (1, 1));
        assert_eq!(consume(&a.source, &b, 1), Ok(None));
        pending[0] = 20;
        f.set(SLOT + 3 * 32, &pending);
        assert!(matches!(f.read(), Err(Refusal::Token)));
        pending[0] = 19;
        pending[3] = 8;
        pending[31] = 6;
        f.set(SLOT + 3 * 32, &pending);
        assert!(matches!(f.read(), Err(Refusal::Fault(6))));
    }
    #[test]
    fn never_reuses_a_tile_for_another_pixel() {
        let mut f = Fixture::new();
        put(&mut f.view, 92, 1);
        put(&mut f.view, 93, 1);
        put(&mut f.view, 94, 2);
        f.pixel = [0, 0]; // fixed point would be [1,1]
        assert!(matches!(f.read(), Err(Refusal::NotFixedSample)));
        f.pixel = [1, 1];
        put(&mut f.seen, 3, u32::MAX);
        assert!(matches!(f.read(), Err(Refusal::NotVisible)));
    }
}
