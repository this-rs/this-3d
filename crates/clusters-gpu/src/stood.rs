//! What stands in the world, as the programs have it: things, and behind all of them the bones of those that bend. The page has the
//! same in `web/src/virtual-geometry.js`.

use crate::{THING, Thing};

/// Where a thing is, or what a bone does with what it carries, now and in the frame before; and four words more, of a thing alone.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Entry {
    now: [f32; 12],
    before: [f32; 12],
    more: [u32; 4],
}

/// What a file says of the bones that its surface hangs on: how long a step of its grid is, and where what each of them carries is at rest,
/// the middle of a box and half of it, that is less than nothing where nothing hangs on it.
pub(crate) struct Bones {
    step: f32,
    boxes: Vec<[f32; 6]>,
}
impl Bones {
    /// As the last words of a file have them.
    pub(crate) fn read(surface: &[u32]) -> Self {
        let (many, first) = (surface[24] as usize, surface[25] as usize);
        let told = surface.get(first..first + 6 * many).unwrap_or(&[]);
        let boxes = told.as_chunks::<6>().0.iter();
        Self {
            step: f32::from_bits(surface[8]),
            boxes: boxes.map(|own| own.map(f32::from_bits)).collect(),
        }
    }
}

#[derive(Default)]
pub(crate) struct Stood {
    entries: Vec<Entry>,
    /// How many of them are things, and where the bones of each that bends begin: with what holds for all of them together.
    things: usize,
    heads: Vec<usize>,
    /// Whether other things stand there than in the last frame, whether any of them moves, whether any is of another matter or size since it
    /// was told, and whether a frame was drawn of them.
    pub(crate) anew: bool,
    pub(crate) moved: bool,
    pub(crate) changed: bool,
    pub(crate) drawn: bool,
}

/// Three rows of a matrix, and a place that it is applied to.
fn put(rows: &[f32; 12], p: [f32; 3]) -> [f32; 3] {
    let own = |r: usize| rows[4 * r] * p[0] + rows[4 * r + 1] * p[1] + rows[4 * r + 2] * p[2];
    [0, 1, 2].map(|r| own(r) + rows[4 * r + 3])
}

impl Stood {
    /// Nothing, and whatever comes is another world.
    pub(crate) fn new() -> Self {
        Self {
            anew: true,
            ..Self::default()
        }
    }
    pub(crate) fn things(&self) -> u32 {
        self.things as u32
    }
    pub(crate) fn bytes(&self) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(THING * self.entries.len().max(1));
        for own in &self.entries {
            for x in own.now.iter().chain(&own.before) {
                bytes.extend(x.to_le_bytes());
            }
            for word in own.more {
                bytes.extend(word.to_le_bytes());
            }
        }
        bytes.resize(THING * self.entries.len().max(1), 0);
        bytes
    }

    /// What moved in the last frame has come to rest.
    pub(crate) fn settle(&mut self) {
        for own in &mut self.entries {
            own.before = own.now;
        }
        for &head in &self.heads {
            self.entries[head].now[7] = 0.;
            self.entries[head].before[7] = 0.;
        }
        self.moved = false;
    }

    /// Other things, or the same ones elsewhere: a thing is known by its place in the list. `given` are the bones of all that bend, twelve numbers for
    /// each: where it carries what is at rest, along the axes of the surface.
    pub(crate) fn stand(&mut self, things: &[Thing], given: &[[f32; 12]], surfaces: &[Bones]) {
        let mut many = things.len();
        let heads: Vec<usize> = things
            .iter()
            .map(|thing| {
                let own = surfaces.get(thing.surface as usize);
                let own = own.map_or(0, |own| own.boxes.len());
                let Some(first) = thing.bones.filter(|_| own > 0) else {
                    return 0;
                };
                assert!(
                    given.len() >= first as usize + own,
                    "surface {} hangs on {own} bones, and there are not as many",
                    thing.surface
                );
                many += 1 + own;
                many - own - 1
            })
            .collect();
        self.anew |= self.entries.len() != many || self.things != things.len();
        (self.moved, self.changed) = (false, false);
        // A pending declaration still carries the pose of the last encoded frame.
        let (last, drawn) = (std::mem::take(&mut self.entries), self.drawn);
        let last = |at: usize| {
            last.get(at)
                .map(|own| (if drawn { own.now } else { own.before }, own.more))
        };
        let mut entries = Vec::with_capacity(many);
        let mut known = Vec::with_capacity(things.len());
        for (k, (thing, &head)) in things.iter().zip(&heads).enumerate() {
            let more = [
                thing.surface,
                thing.scale.to_bits(),
                thing.matter,
                head as u32,
            ];
            let old = last(k)
                .filter(|(_, was)| !self.anew && was[0] == more[0] && was[3] == more[3])
                .map(|(rows, was)| {
                    // Unfold stores the material's colour, emission and scaled error even at rest.
                    self.changed |= was != more;
                    rows
                });
            let before = thing.before.or(old).unwrap_or(thing.rows);
            self.anew |= old != Some(before);
            self.moved |= before != thing.rows;
            known.push(old.is_some());
            entries.push(Entry {
                now: thing.rows,
                before,
                more,
            });
        }
        for ((thing, &head), known) in things.iter().zip(&heads).zip(known) {
            let Some(first) = thing.bones.filter(|_| head > 0) else {
                continue;
            };
            let own = &surfaces[thing.surface as usize];
            let bones = &given[first as usize..][..own.boxes.len()];
            let place = |at: usize, now: [f32; 12]| Entry {
                now,
                before: last(at).filter(|_| known).map_or(now, |(rows, _)| rows),
                more: [0; 4],
            };
            let (mut low, mut high) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
            let mut bent = false;
            // Each as the programs have it, in steps of the grid of its surface; and before them where all is that they carry, a ball around it in
            // the world and a box along the axes of the surface, and whether any of them moved.
            entries.push(place(head, [0.; 12]));
            for (b, (rows, hung)) in bones.iter().zip(&own.boxes).enumerate() {
                let mut now = *rows;
                for k in [3, 7, 11] {
                    now[k] /= own.step;
                }
                let entry = place(head + 1 + b, now);
                bent |= entry.before != now;
                entries.push(entry);
                let [x, y, z, half @ ..] = *hung;
                if half[0] < 0. {
                    continue;
                }
                let middle = put(rows, [x, y, z]);
                for r in 0..3 {
                    let wide: f32 = (0..3).map(|c| rows[4 * r + c].abs() * half[c]).sum();
                    low[r] = low[r].min(middle[r] - wide);
                    high[r] = high[r].max(middle[r] + wide);
                }
            }
            let [x, y, z] = [0, 1, 2].map(|r| 0.5 * (low[r] + high[r]));
            let [wide, tall, deep] = [0, 1, 2].map(|r| 0.5 * (high[r] - low[r]) + own.step);
            let ball = put(&thing.rows, [x, y, z]);
            let radius = 1.0001 * (wide * wide + tall * tall + deep * deep).sqrt() * thing.scale;
            let moved = f32::from(u8::from(bent));
            let all = &mut entries[head];
            all.now = [
                ball[0], ball[1], ball[2], radius, x, y, z, moved, wide, tall, deep, 0.,
            ];
            if !known {
                all.before = all.now;
            }
            all.before[7] = 0.;
            self.moved |= bent;
        }
        self.entries = entries;
        self.things = things.len();
        self.heads = heads.into_iter().filter(|&head| head > 0).collect();
        self.drawn = false;
    }
}
