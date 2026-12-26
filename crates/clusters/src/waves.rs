//! A page of a picture as it is written down: by waves, as a JPEG is, but so that a graphics processor opens it by itself. Each row of
//! blocks of each plane is told on its own, so that many are read at once; and no table is needed to read them, for how long a number is
//! goes by those before it. `gpu/open.wgsl` does what `opened` does here, and `docs/virtual-geometry.md` says how it goes.

/// How many texels a page has across and down, and how wide a block is.
pub const WIDE: usize = super::pictures::WIDE as usize;
pub const BLOCK: usize = 8;
/// What is told of a texel, from 0 to 255: red, green and blue; how much of a metal it is; which way it leans, along the picture and up it;
/// how rough it is; how far the bumps spread that are too small for it; and how much of the light from all around gets there.
pub type Told = [f32; PLANES];
pub const PLANES: usize = 9;
/// Of the colour the light comes first, and then how much redder it is than blue, and greener than both.
const LIGHT: usize = 0;
/// The last one is told half as fine.
const HOLLOW: usize = PLANES - 1;
/// How coarse the numbers of each plane are, as many times the step of its page; the higher waves more so than the lower.
const COARSE: [f32; PLANES] = [1., 2., 1.5, 1.5, 1., 1., 1.5, 1.5, 1.];
/// A number that is short of the next one by more than this is the one below it.
const SHORT: f32 = 0.6;
/// What a page begins with, as halves of a word: which planes are told by waves, and the step; and what each of the others is all over.
/// Then, for each row of blocks of those that are, where it begins, in halves of a word too.
pub const HEAD: usize = 12;
/// Of a step, and of a value: how many parts it is told in, and what is added so that none is less than nothing.
pub const PARTS: f32 = 64.;
pub const MORE: f32 = 512.;
/// The least step there is: with a smaller one there are waves too high for the numbers that there are.
const LEAST: f32 = PARTS / 8.;
/// A number that goes over so many ones is told as it is.
const ONES: u32 = 14;

/// What is taken for nothing: half of all, but for what is left of a colour.
fn middle(plane: usize) -> f32 {
    if plane == 1 || plane == 2 { 0. } else { 128. }
}
/// How many blocks a plane has in a row, and how many rows.
pub fn blocks_of(plane: usize) -> usize {
    WIDE / BLOCK / if plane == HOLLOW { 2 } else { 1 }
}
/// Where the waves of a block come one after the other: by how fast they go, across and down together.
fn place(k: usize) -> [usize; 2] {
    let at = if k < 36 { k } else { 63 - k };
    let mut row = 0;
    while (row + 1) * (row + 2) / 2 <= at {
        row += 1;
    }
    let across = at - row * (row + 1) / 2;
    let own = [across, row - across];
    if k < 36 { own } else { own.map(|x| 7 - x) }
}
fn weight([across, down]: [usize; 2]) -> f32 {
    1. + (across + down) as f32 / 8.
}
/// How high the wave `k` is at the place `at` of eight.
fn wave(k: usize, at: usize) -> f32 {
    let long = if k == 0 { 0.125_f64.sqrt() } else { 0.5 };
    (long * (std::f64::consts::PI / 16. * ((2 * at + 1) * k) as f64).cos()) as f32
}
fn waves() -> [[f32; 8]; 8] {
    std::array::from_fn(|k| std::array::from_fn(|at| wave(k, at)))
}
type Block = [f32; BLOCK * BLOCK];
/// What waves a block is made of; and back.
fn split(of: &Block, waves: &[[f32; 8]; 8]) -> Block {
    let mut rows = [0.; 64];
    for y in 0..8 {
        for k in 0..8 {
            rows[y * 8 + k] = (0..8).map(|x| of[y * 8 + x] * waves[k][x]).sum();
        }
    }
    std::array::from_fn(|at| {
        (0..8)
            .map(|y| rows[y * 8 + at % 8] * waves[at / 8][y])
            .sum()
    })
}
fn joined(of: &Block, waves: &[[f32; 8]; 8]) -> Block {
    let mut rows = [0.; 64];
    for v in 0..8 {
        for x in 0..8 {
            rows[v * 8 + x] = (0..8).map(|k| of[v * 8 + k] * waves[k][x]).sum();
        }
    }
    std::array::from_fn(|at| {
        (0..8)
            .map(|v| rows[v * 8 + at % 8] * waves[v][at / 8])
            .sum()
    })
}

/// How many bits a number is long.
fn long(x: u32) -> u32 {
    x.max(1).ilog2()
}
/// What the numbers before say of how long the next one is; whoever writes and whoever reads goes by the same. All are sixteen times what
/// they stand for.
struct Before {
    first: bool,
    /// How far a block is from the one before it on the whole; how many waves a block has; and how high its first ones are.
    apart: u32,
    many: u32,
    high: u32,
}
impl Before {
    fn new() -> Self {
        Self {
            first: true,
            apart: 64,
            many: 128,
            high: 32,
        }
    }
    fn for_mean(&self) -> u32 {
        if self.first {
            8
        } else {
            long((self.apart + 8) >> 4)
        }
    }
    fn mean(&mut self, own: u32) {
        if !self.first {
            self.apart = (self.apart + 16 * own) >> 1;
        }
        self.first = false;
    }
    fn for_many(&self) -> u32 {
        long((self.many * 3 + 32) >> 6).saturating_sub(1)
    }
    fn many(&mut self, own: u32) {
        self.many = (self.many + 16 * own) >> 1;
    }
}
/// How long a number of waves is that are not there, before the next one of `left` that are, among so many places.
fn for_none(places: u32, left: u32) -> u32 {
    long(places).saturating_sub(long(left + 1) + 2)
}
fn for_high(before: u32) -> u32 {
    if before < 15 {
        0
    } else {
        long((before * 11 + 128) >> 8)
    }
}

/// Bits, from the lowest of the first byte on.
#[derive(Default)]
struct Writer {
    all: Vec<u16>,
    own: u64,
    many: u32,
}
impl Writer {
    fn bits(&mut self, x: u32, many: u32) {
        self.own |= u64::from(x) << self.many;
        self.many += many;
        while self.many >= 16 {
            self.all.push(self.own as u16);
            self.own >>= 16;
            self.many -= 16;
        }
    }
    /// The upper part of a number by as many ones, and a nought; the lower `long` bits as they are.
    fn number(&mut self, x: u32, long: u32) {
        let ones = x >> long;
        if ones < ONES {
            self.bits((1 << ones) - 1, ones + 1);
            self.bits(x & ((1 << long) - 1), long);
        } else {
            self.bits((1 << ONES) - 1, ONES);
            self.bits(x.min(0xffff), 16);
        }
    }
    fn end(&mut self) {
        if self.many > 0 {
            self.all.push(self.own as u16);
            (self.own, self.many) = (0, 0);
        }
    }
}
struct Reader<'a> {
    all: &'a [u16],
    at: usize,
}
impl Reader<'_> {
    fn bits(&mut self, many: u32) -> u32 {
        let word = |k: usize| u64::from(self.all.get(k).copied().unwrap_or(0));
        let first = self.at / 16;
        let own = word(first) | word(first + 1) << 16 | word(first + 2) << 32;
        let told = own >> (self.at % 16) & ((1 << many) - 1);
        self.at += many as usize;
        told as u32
    }
    fn number(&mut self, long: u32) -> u32 {
        let ones = (!self.bits(ONES)).trailing_zeros().min(ONES);
        self.at -= (ONES - ones) as usize;
        if ones == ONES {
            return self.bits(16);
        }
        self.at += 1;
        ones << long | self.bits(long)
    }
}
/// Numbers with a sign as numbers without: 0, 1, -1, 2, -2 and so on.
fn folded(x: i32) -> u32 {
    if x > 0 {
        2 * x as u32 - 1
    } else {
        2 * x.unsigned_abs()
    }
}
fn unfolded(x: u32) -> i32 {
    if x & 1 == 1 {
        x.div_ceil(2) as i32
    } else {
        -((x / 2) as i32)
    }
}

/// The planes of a page: the colour turned into light and what is left of it, and the last one half as fine.
fn planes_of(page: &[Told]) -> [Vec<f32>; PLANES] {
    std::array::from_fn(|plane| match plane {
        LIGHT => (page.iter())
            .map(|t| 0.25 * (t[0] + 2. * t[1] + t[2]))
            .collect(),
        1 => page.iter().map(|t| t[0] - t[2]).collect(),
        2 => page.iter().map(|t| t[1] - 0.5 * (t[0] + t[2])).collect(),
        HOLLOW => (0..WIDE * WIDE / 4)
            .map(|k| {
                let (x, y) = (2 * (k % (WIDE / 2)), 2 * (k / (WIDE / 2)));
                (0..4)
                    .map(|k| 0.25 * page[(y + k / 2) * WIDE + x + k % 2][HOLLOW])
                    .sum()
            })
            .collect(),
        _ => page.iter().map(|t| t[plane]).collect(),
    })
}
fn half(value: f32) -> u16 {
    ((value + MORE) * PARTS + 0.5).clamp(0., 65535.) as u16
}

/// A page, `WIDE` texels across and down, as it is written down; the smaller `step` is, the nearer it is to what it was, and the longer.
pub fn written(page: &[Told], step: f32) -> Vec<u8> {
    let (planes, waves) = (planes_of(page), waves());
    let mut step = (step * PARTS).round().clamp(LEAST, 65535.) / PARTS;
    loop {
        if let Some(own) = with_step(&planes, step, &waves) {
            return own.iter().flat_map(|half| half.to_le_bytes()).collect();
        }
        // There is no number for how long it is.
        step = ((step * 1.5 * PARTS).ceil()).min(65535.) / PARTS;
    }
}
fn with_step(planes: &[Vec<f32>; PLANES], step: f32, waves: &[[f32; 8]; 8]) -> Option<Vec<u16>> {
    let mut head = [0; HEAD];
    let (mut begins, mut all) = (Vec::new(), Writer::default());
    head[1] = (step * PARTS) as u16;
    for (which, plane) in planes.iter().enumerate() {
        let (low, high) = (plane.iter()).fold((f32::MAX, f32::MIN), |(low, high), x| {
            (low.min(*x), high.max(*x))
        });
        // The same all over, but for what nobody can see.
        if high - low < 0.5 {
            head[2 + which] = half(0.5 * (low + high));
            continue;
        }
        head[0] |= 1 << which;
        let (many, step) = (blocks_of(which), step * COARSE[which]);
        for row in 0..many {
            begins.push(all.all.len());
            let (mut before, mut last) = (Before::new(), 0);
            for block in 0..many {
                let own: Block = std::array::from_fn(|k| {
                    plane[(row * 8 + k / 8) * many * 8 + block * 8 + k % 8] - middle(which)
                });
                let own = split(&own, waves);
                let numbers: [i32; 64] = std::array::from_fn(|k| {
                    let at = place(k);
                    let own = own[at[1] * 8 + at[0]] / (step * weight(at));
                    let short = if k == 0 { 0.5 } else { SHORT };
                    let most = (own.abs() + 1. - short).floor().min(32000.) as i32;
                    if own < 0. { -most } else { most }
                });
                let apart = folded(numbers[0] - last);
                last = numbers[0];
                all.number(apart, before.for_mean());
                before.mean(apart);
                let mut left = numbers[1..].iter().filter(|x| **x != 0).count() as u32;
                all.number(left, before.for_many());
                before.many(left);
                let (mut at, mut high) = (0, before.high);
                for (k, &own) in numbers.iter().enumerate().skip(1) {
                    if own == 0 {
                        continue;
                    }
                    let places = 63 - at as u32 - left;
                    if places > 0 {
                        all.number((k - at - 1) as u32, for_none(places, left));
                    }
                    let most = own.unsigned_abs() - 1;
                    all.number(most, for_high(high));
                    all.bits(u32::from(own < 0), 1);
                    if at == 0 {
                        before.high = (before.high + 16 * most) >> 1;
                    }
                    high = (high + 16 * most) >> 1;
                    (at, left) = (k, left - 1);
                }
            }
            all.end();
        }
    }
    let first = HEAD + begins.len();
    let long = (first + all.all.len()).next_multiple_of(2);
    if long > 0xffff {
        return None;
    }
    let begins = begins.into_iter().map(|at| (first + at) as u16);
    let mut own: Vec<u16> = head.into_iter().chain(begins).chain(all.all).collect();
    own.resize(long, 0);
    Some(own)
}

/// Whether so many bytes can be a page: where the rows of its planes begin is asked for, and nothing that they say.
pub fn is_whole(page: &[u8]) -> bool {
    let half = |k: usize| usize::from(page[2 * k]) | usize::from(page[2 * k + 1]) << 8;
    if !page.len().is_multiple_of(4) || page.len() < 2 * HEAD || half(0) >> PLANES != 0 {
        return false;
    }
    let rows: usize = (0..PLANES)
        .filter(|plane| half(0) >> plane & 1 == 1)
        .map(blocks_of)
        .sum();
    let mut last = HEAD + rows;
    page.len() >= 2 * last
        && half(1) > 0
        && (HEAD..HEAD + rows).all(|k| {
            let good = half(k) >= last && 2 * half(k) < page.len();
            last = half(k);
            good
        })
}
/// What is told on a page of each texel, row after row. A graphics processor does the same by `gpu/open.wgsl`.
pub fn opened(page: &[u8]) -> Result<Vec<Told>, String> {
    if !is_whole(page) {
        return Err("it is not whole".into());
    }
    let halves: Vec<u16> = (page.as_chunks::<2>().0.iter())
        .map(|own| u16::from_le_bytes(*own))
        .collect();
    let (waves, step) = (waves(), f32::from(halves[1]) / PARTS);
    let mut rows = HEAD;
    let planes: [Vec<f32>; PLANES] = std::array::from_fn(|which| {
        let many = blocks_of(which);
        if halves[0] >> which & 1 == 0 {
            let same = f32::from(halves[2 + which]) / PARTS - MORE;
            return vec![same; many * many * 64];
        }
        let mut plane = vec![0.; many * many * 64];
        let step = step * COARSE[which];
        for row in 0..many {
            let mut from = Reader {
                all: &halves,
                at: 16 * usize::from(halves[rows + row]),
            };
            let (mut before, mut last) = (Before::new(), 0);
            for block in 0..many {
                let mut own = [0.; 64];
                let apart = from.number(before.for_mean());
                before.mean(apart);
                last += unfolded(apart);
                own[0] = last as f32 * step;
                let mut left = from.number(before.for_many()).min(63);
                before.many(left);
                let (mut at, mut high) = (0, before.high);
                while left > 0 {
                    let places = (63 - at as u32).saturating_sub(left);
                    let none = if places > 0 {
                        from.number(for_none(places, left))
                    } else {
                        0
                    };
                    let most = from.number(for_high(high));
                    let sign = if from.bits(1) == 1 { -1. } else { 1. };
                    if at == 0 {
                        before.high = (before.high + 16 * most) >> 1;
                    }
                    high = (high + 16 * most) >> 1;
                    at = (at + 1 + none as usize).min(63);
                    left -= 1;
                    let to = place(at);
                    own[to[1] * 8 + to[0]] = sign * (most + 1) as f32 * step * weight(to);
                }
                for (k, x) in joined(&own, &waves).into_iter().enumerate() {
                    plane[(row * 8 + k / 8) * many * 8 + block * 8 + k % 8] = x + middle(which);
                }
            }
        }
        rows += many;
        plane
    });
    Ok((0..WIDE * WIDE)
        .map(|k| {
            let light = planes[LIGHT][k] - 0.5 * planes[2][k];
            let blue = light - 0.5 * planes[1][k];
            let hollow = planes[HOLLOW][k / WIDE / 2 * (WIDE / 2) + k % WIDE / 2];
            let own = |plane: usize| planes[plane][k];
            [
                blue + planes[1][k],
                light + planes[2][k],
                blue,
                own(3),
                own(4),
                own(5),
                own(6),
                own(7),
                hollow,
            ]
            .map(|x| x.clamp(0., 255.))
        })
        .collect())
}
