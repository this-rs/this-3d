//! Pictures of any size that lie on a surface, cut into pages: a view asks for those that its pixels look at, as finely as they look at
//! them, and for nothing else. See `docs/virtual-geometry.md`.
use std::io::{self, Seek, SeekFrom, Write};

/// How many texels of a page are its own, across and down; how many more there are on each side of them, for whoever looks between two
/// or along many; and how wide it is with both.
pub const OWN: u32 = 128;
pub const RIM: u32 = 8;
pub const WIDE: u32 = OWN + 2 * RIM;
/// What a page tells of its texels, one beside the other: their colour; which way they lean and how rough they are; and how much of a
/// metal they are, how much of the light from all around gets to them, and how far the bumps agree that are too small for them.
pub const SHEETS: u32 = 3;
/// The largest level that lies on one page with all those that are smaller, and where each of them begins there, with its rim.
pub const SMALL: u32 = 64;
pub const NOOKS: [[u32; 2]; 7] = [
    [0, 0],
    [80, 0],
    [80, 48],
    [112, 48],
    [112, 72],
    [80, 80],
    [98, 92],
];
/// The largest side that there is a number for.
pub const LARGEST: u32 = 1 << 15;

/// `PICS`, and the edition of what follows.
pub const MAGIC: u32 = 0x5343_4950;
pub const EDITION: u32 = 1;
/// How many words come first, and how many are told of each picture and of each page.
pub const HEAD: usize = 8;
pub const PICTURE: usize = 5;
pub const PAGE: usize = 2;

/// What there is beyond the sides of a picture.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Beyond {
    /// The same once more.
    #[default]
    Again,
    /// The same as in a mirror.
    Mirrored,
    /// The last texel, for ever.
    Last,
}
impl Beyond {
    fn at(self, x: i64, wide: i64) -> usize {
        let at = match self {
            Self::Again => x.rem_euclid(wide),
            Self::Mirrored => {
                let twice = x.rem_euclid(2 * wide);
                twice.min(2 * wide - 1 - twice)
            }
            Self::Last => x.clamp(0, wide - 1),
        };
        at as usize
    }
}

/// Maps of one size that lie on a surface by the same places, row after row from the top. Each has three numbers for a texel, or is
/// empty where the surface is the same all over.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Picture {
    /// Across and down, each a power of two.
    pub size: [u32; 2],
    pub beyond: [Beyond; 2],
    /// Red, green and blue, as a screen is told of them.
    pub color: Vec<[u8; 3]>,
    /// Which way it leans: along the picture, up it, and out of it, each from less than nothing to one.
    pub bumps: Vec<[u8; 3]>,
    /// How much of the light from all around gets there, how rough it is, and how much of a metal.
    pub grain: Vec<[u8; 3]>,
}

/// Why a picture is not cut.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refused {
    /// The sides of a picture are powers of two, up to `LARGEST`.
    Size([u32; 2]),
    /// A map has another number of texels than its picture.
    Map(&'static str),
    /// There are more pages than there are numbers for.
    TooMany,
}
impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Size([x, y]) => write!(
                f,
                "a picture is as wide and as high as powers of two up to {LARGEST}, and not {x} by {y}"
            ),
            Self::Map(name) => {
                write!(
                    f,
                    "{name} has not as many texels as the picture that it is of"
                )
            }
            Self::TooMany => write!(f, "there are more pages than there are numbers for"),
        }
    }
}
impl std::error::Error for Refused {}

/// Where the pages of a picture are among its own: level after level from the finest, each row after row; and last the one that all small
/// levels share.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Shelf {
    pub size: [u32; 2],
}
impl Shelf {
    pub fn new(size: [u32; 2]) -> Result<Self, Refused> {
        let good = |side: u32| side.is_power_of_two() && side <= LARGEST;
        if !size.into_iter().all(good) {
            return Err(Refused::Size(size));
        }
        Ok(Self { size })
    }
    /// How many levels there are, down to a single texel; and how many of them have pages of their own.
    pub fn levels(&self) -> u32 {
        self.size[0].max(self.size[1]).ilog2() + 1
    }
    pub fn large(&self) -> u32 {
        self.levels().saturating_sub(SMALL.ilog2() + 1)
    }
    pub fn size_of(&self, level: u32) -> [u32; 2] {
        self.size.map(|side| (side >> level).max(1))
    }
    pub fn pages_of(&self, level: u32) -> [u32; 2] {
        self.size_of(level).map(|side| side.div_ceil(OWN))
    }
    /// How many pages come before those of a level, and how many there are in all.
    pub fn before(&self, level: u32) -> u32 {
        (0..level.min(self.large()))
            .map(|k| self.pages_of(k).iter().product::<u32>())
            .sum()
    }
    pub fn pages(&self) -> u32 {
        self.before(self.large()) + 1
    }
    /// Which page this is: its level, and where it is there; for the last one, the largest of the small levels.
    pub fn page(&self, mut which: u32) -> (u32, [u32; 2]) {
        for level in 0..self.large() {
            let [wide, high] = self.pages_of(level);
            if which < wide * high {
                return (level, [which % wide, which / wide]);
            }
            which -= wide * high;
        }
        (self.large(), [0, 0])
    }
    /// The one that has the same places half as fine: that which is looked at where this one is not to be had. The last one has none.
    pub fn above(&self, which: u32) -> Option<u32> {
        let (level, at) = self.page(which);
        let up = level + 1;
        (level < self.large()).then(|| {
            let [x, y] = if up < self.large() {
                at.map(|k| k / 2)
            } else {
                [0, 0]
            };
            self.before(up) + y * self.pages_of(up)[0] + x
        })
    }
}

/// What is told of a texel, as numbers of which there is a mean: its colour as light; how much of a metal it is, how much light gets
/// to it from all around; its roughness, as what the slopes of its facets scatter by; and which way it leans.
type Texel = [f32; 9];
/// The same for keeping: 16 bits for each, and of the slopes the root, for those of what is smooth are next to nothing.
type Kept = [u16; 9];
const SLOPES: usize = 5;

pub(crate) fn light_of(told: u8) -> f32 {
    let x = f32::from(told) / 255.;
    if x <= 0.040_45 {
        x / 12.92
    } else {
        ((x + 0.055) / 1.055).powf(2.4)
    }
}
pub(crate) fn told_of(light: f32) -> f32 {
    if light <= 0.003_130_8 {
        light * 12.92
    } else {
        1.055 * light.powf(1. / 2.4) - 0.055
    }
}
pub(crate) fn byte(x: f32) -> u8 {
    (x.clamp(0., 1.) * 255. + 0.5) as u8
}
fn keep(texel: Texel) -> Kept {
    std::array::from_fn(|k| {
        let x = match k {
            SLOPES => texel[k].max(0.).sqrt(),
            0..SLOPES => texel[k],
            _ => texel[k] * 0.5 + 0.5,
        };
        (x.clamp(0., 1.) * 65535. + 0.5) as u16
    })
}
fn kept(from: &Kept) -> Texel {
    std::array::from_fn(|k| {
        let x = f32::from(from[k]) / 65535.;
        match k {
            SLOPES => x * x,
            0..SLOPES => x,
            _ => x * 2. - 1.,
        }
    })
}

/// A picture with what every byte of it stands for, so that nothing is worked out twice.
struct Finest<'a> {
    of: &'a Picture,
    light: Box<[f32; 256]>,
}
impl Finest<'_> {
    fn texel(&self, x: usize, y: usize) -> Texel {
        let at = y * self.of.size[0] as usize + x;
        let share = |x: u8| f32::from(x) / 255.;
        let [r, g, b] =
            (self.of.color.get(at)).map_or([1.; 3], |c| c.map(|x| self.light[x as usize]));
        let [hollow, rough, metal] = self.of.grain.get(at).map_or([1.; 3], |c| c.map(share));
        let [u, v, out] = (self.of.bumps.get(at)).map_or([0., 0., 1.], |c| {
            let n = c.map(|x| share(x) * 2. - 1.);
            let long = n.iter().map(|x| x * x).sum::<f32>().sqrt();
            if long > 1e-3 {
                n.map(|x| x / long)
            } else {
                [0., 0., 1.]
            }
        });
        [r, g, b, metal, hollow, rough.powi(4), u, v, out]
    }
}
/// A level: the picture itself, or what is left of it.
enum Level<'a> {
    Finest(Finest<'a>),
    Less(Vec<Kept>, usize),
}
impl Level<'_> {
    fn texel(&self, x: usize, y: usize) -> Texel {
        match self {
            Self::Finest(own) => own.texel(x, y),
            Self::Less(all, wide) => kept(&all[y * wide + x]),
        }
    }
    /// The next one: each texel is the mean of the four that it takes the place of.
    fn halved(&self, [wide, high]: [u32; 2], threads: usize) -> Level<'static> {
        let to = [wide, high].map(|side| (side / 2).max(1) as usize);
        let mut all = vec![[0; 9]; to[0] * to[1]];
        let (right, down) = (usize::from(wide > 1), usize::from(high > 1));
        in_rows(&mut all, to[0], threads, |y, row| {
            for (x, texel) in row.iter_mut().enumerate() {
                let mut sum = [0.; 9];
                for k in 0..4 {
                    let one = self.texel(
                        (1 + right) * x + (k & 1) * right,
                        (1 + down) * y + (k >> 1) * down,
                    );
                    for (to, x) in sum.iter_mut().zip(one) {
                        *to += x * 0.25;
                    }
                }
                *texel = keep(sum);
            }
        });
        Level::Less(all, to[0])
    }
}
fn in_rows<T: Send>(
    all: &mut [T],
    wide: usize,
    threads: usize,
    make: impl Fn(usize, &mut [T]) + Sync,
) {
    let rows = (all.len() / wide).div_ceil(threads.max(1)).max(1);
    std::thread::scope(|scope| {
        for (k, some) in all.chunks_mut(rows * wide).enumerate() {
            let make = &make;
            scope.spawn(move || {
                for (y, row) in some.chunks_mut(wide).enumerate() {
                    make(k * rows + y, row);
                }
            });
        }
    });
}

/// How a page is written down.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Written {
    /// As a JPEG of this quality, up to 100, with every colour as fine as the light.
    Jpeg(u8),
    /// As a PNG: to the last bit, and some five times as long.
    Png,
}
#[derive(Clone, Copy, Debug)]
pub struct Options {
    pub written: Written,
    /// How many work at once; 0 is as many as there are processors.
    pub threads: usize,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            written: Written::Jpeg(95),
            threads: 0,
        }
    }
}

/// The three sheets of a page, side by side, three bytes for each texel.
const ACROSS: usize = (SHEETS * WIDE) as usize;
fn put(page: &mut [[u8; 3]], x: u32, y: u32, texel: Texel) {
    let [r, g, b, metal, hollow, slopes, u, v, out] = texel;
    let long = (u * u + v * v + out * out).sqrt();
    let lean = |x: f32| byte(if long > 1e-6 { x / long } else { 0. } * 0.5 + 0.5);
    let at = |sheet: u32| y as usize * ACROSS + (sheet * WIDE + x) as usize;
    page[at(0)] = [r, g, b].map(|x| byte(told_of(x)));
    page[at(1)] = [lean(u), lean(v), byte(slopes.max(0.).powf(0.25))];
    page[at(2)] = [byte(metal), byte(hollow), byte(long)];
}
fn page_of(level: &Level, size: [u32; 2], beyond: [Beyond; 2], page: [u32; 2]) -> Vec<[u8; 3]> {
    let mut all = vec![[0; 3]; ACROSS * WIDE as usize];
    fill(
        &mut all,
        level,
        size,
        beyond,
        page.map(|k| i64::from(k * OWN)),
        [0, 0],
        WIDE,
    );
    all
}
/// Texels of a level, from `first` on, on a part of a page that is so many wide with its rim.
fn fill(
    all: &mut [[u8; 3]],
    level: &Level,
    size: [u32; 2],
    beyond: [Beyond; 2],
    first: [i64; 2],
    to: [u32; 2],
    wide: u32,
) {
    let at = |k: usize, i: u32| {
        beyond[k].at(first[k] + i64::from(i) - i64::from(RIM), i64::from(size[k]))
    };
    for y in 0..wide {
        for x in 0..wide {
            put(all, to[0] + x, to[1] + y, level.texel(at(0, x), at(1, y)));
        }
    }
}

fn written(page: &[[u8; 3]], how: Written) -> io::Result<Vec<u8>> {
    let mut to = Vec::new();
    let bytes = page.as_flattened();
    match how {
        Written::Jpeg(quality) => {
            let mut own = jpeg_encoder::Encoder::new(&mut to, quality.clamp(1, 100));
            own.set_sampling_factor(jpeg_encoder::SamplingFactor::R_4_4_4);
            own.encode(
                bytes,
                ACROSS as u16,
                WIDE as u16,
                jpeg_encoder::ColorType::Rgb,
            )
            .map_err(io::Error::other)?;
        }
        Written::Png => {
            let mut own = png::Encoder::new(&mut to, ACROSS as u32, WIDE);
            own.set_color(png::ColorType::Rgb);
            own.set_depth(png::BitDepth::Eight);
            let mut own = own.write_header().map_err(io::Error::other)?;
            own.write_image_data(bytes).map_err(io::Error::other)?;
        }
    }
    Ok(to)
}
/// What is on a page: four bytes for each texel, the last of them 255, row after row of the three sheets side by side.
pub fn opened(page: &[u8]) -> Result<Vec<u8>, String> {
    let wrong =
        |[x, y]: [usize; 2]| format!("a page is {ACROSS} by {WIDE} texels, and not {x} by {y}");
    let good = |size: [usize; 2]| size == [ACROSS, WIDE as usize];
    let four = |all: &[u8]| -> Vec<u8> {
        (all.as_chunks::<3>().0.iter())
            .flat_map(|&[r, g, b]| [r, g, b, 255])
            .collect()
    };
    if page.starts_with(b"\x89PNG") {
        let read = png::Decoder::new(io::Cursor::new(page)).read_info();
        let mut read = read.map_err(|error| error.to_string())?;
        let size = [read.info().width as usize, read.info().height as usize];
        if !good(size) || read.output_color_type() != (png::ColorType::Rgb, png::BitDepth::Eight) {
            return Err(wrong(size));
        }
        let mut all = vec![0; 3 * ACROSS * WIDE as usize];
        read.next_frame(&mut all)
            .map_err(|error| error.to_string())?;
        return Ok(four(&all));
    }
    let mut read =
        zune_jpeg::JpegDecoder::new(zune_jpeg::zune_core::bytestream::ZCursor::new(page));
    let all = read.decode().map_err(|error| error.to_string())?;
    let size = read.dimensions().map_or([0; 2], |(x, y)| [x, y]);
    if !good(size) || all.len() != 3 * size[0] * size[1] {
        return Err(wrong(size));
    }
    Ok(four(&all))
}

/// What came of it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cut {
    pub pages: u32,
    pub bytes: u64,
}

/// Cuts pictures into pages, and writes them in the order in which they were given. The file is as `docs/virtual-geometry.md` has it.
pub fn cut(
    pictures: &[Picture],
    options: Options,
    to: &mut (impl Write + Seek),
) -> Result<Cut, CutError> {
    let threads = match options.threads {
        0 => std::thread::available_parallelism().map_or(1, usize::from),
        some => some,
    };
    let (mut head, mut first) = (vec![0_u32; HEAD], 0_u32);
    let mut shelves = Vec::new();
    for own in pictures {
        let shelf = Shelf::new(own.size)?;
        let texels = own.size[0] as usize * own.size[1] as usize;
        for (name, many) in [
            ("color", own.color.len()),
            ("bumps", own.bumps.len()),
            ("grain", own.grain.len()),
        ] {
            if many != 0 && many != texels {
                return Err(Refused::Map(name).into());
            }
        }
        // The mean of it is told once it is known.
        head.extend([own.size[0], own.size[1], first, told_beyond(own.beyond), 0]);
        first = first.checked_add(shelf.pages()).ok_or(Refused::TooMany)?;
        shelves.push(shelf);
    }
    let table = head.len();
    let begin = to.stream_position()?;
    let mut at = (4 * (table + PAGE * first as usize)) as u64;
    let mut pages = Vec::with_capacity(PAGE * first as usize);
    to.seek(SeekFrom::Start(begin + at))?;
    for (which, (own, shelf)) in pictures.iter().zip(&shelves).enumerate() {
        let mut level = Level::Finest(Finest {
            of: own,
            light: Box::new(std::array::from_fn(|k| light_of(k as u8))),
        });
        for k in 0..shelf.large() {
            let (size, [wide, high]) = (shelf.size_of(k), shelf.pages_of(k));
            // Some rows of pages at a time: what is written down is not held any longer.
            let mut from = 0;
            while from < wide * high {
                let many = (wide * high - from).min(32 * threads as u32);
                let mut some: Vec<io::Result<Vec<u8>>> =
                    (0..many).map(|_| Ok(Vec::new())).collect();
                in_rows(&mut some, 1, threads, |i, one| {
                    let which = from + i as u32;
                    one[0] = written(
                        &page_of(&level, size, own.beyond, [which % wide, which / wide]),
                        options.written,
                    );
                });
                for one in some {
                    lay(to, &mut at, &mut pages, &one?)?;
                }
                from += many;
            }
            level = level.halved(size, threads);
        }
        // And all that are small on one.
        let mut all = vec![[0; 3]; ACROSS * WIDE as usize];
        for k in shelf.large()..shelf.levels() {
            let (size, small) = (shelf.size_of(k), shelf.levels() - 1 - k);
            let nook = NOOKS[(SMALL.ilog2() - small) as usize];
            fill(
                &mut all,
                &level,
                size,
                own.beyond,
                [0, 0],
                nook,
                (1 << small) + 2 * RIM,
            );
            if small == 0 {
                head[HEAD + PICTURE * which + 4] = u32::from_le_bytes(mean_of(level.texel(0, 0)));
                break;
            }
            level = level.halved(size, 1);
        }
        lay(to, &mut at, &mut pages, &written(&all, options.written)?)?;
    }
    head[..HEAD].copy_from_slice(&[
        MAGIC,
        EDITION,
        pictures.len() as u32,
        first,
        table as u32,
        0,
        0,
        0,
    ]);
    let end = begin + at;
    to.seek(SeekFrom::Start(begin))?;
    for word in head.iter().chain(&pages) {
        to.write_all(&word.to_le_bytes())?;
    }
    to.seek(SeekFrom::Start(end))?;
    Ok(Cut {
        pages: first,
        bytes: at,
    })
}
fn mean_of([r, g, b, metal, ..]: Texel) -> [u8; 4] {
    let [r, g, b] = [r, g, b].map(|x| byte(told_of(x)));
    [r, g, b, byte(metal)]
}
fn told_beyond(beyond: [Beyond; 2]) -> u32 {
    beyond[0] as u32 | (beyond[1] as u32) << 2
}
/// One page more: where it begins, in words of the file, and how many bytes it has.
fn lay(
    to: &mut impl Write,
    at: &mut u64,
    pages: &mut Vec<u32>,
    own: &[u8],
) -> Result<(), CutError> {
    pages.push(u32::try_from(*at / 4).map_err(|_| Refused::TooMany)?);
    pages.push(own.len() as u32);
    to.write_all(own)?;
    let more = own.len().next_multiple_of(4) - own.len();
    to.write_all(&[0; 3][..more])?;
    *at += (own.len() + more) as u64;
    Ok(())
}
#[derive(Debug)]
pub enum CutError {
    Refused(Refused),
    File(io::Error),
}
impl From<Refused> for CutError {
    fn from(why: Refused) -> Self {
        Self::Refused(why)
    }
}
impl From<io::Error> for CutError {
    fn from(why: io::Error) -> Self {
        Self::File(why)
    }
}
impl std::fmt::Display for CutError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Refused(why) => why.fmt(f),
            Self::File(why) => why.fmt(f),
        }
    }
}
impl std::error::Error for CutError {}

/// What a file says of its pictures, before any page of it is read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Index {
    pub pictures: Vec<Held>,
    /// Where each page begins, in bytes, and how many it has.
    pub pages: Vec<(u64, u32)>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Held {
    pub shelf: Shelf,
    pub beyond: [Beyond; 2],
    /// Which page of the file is its first.
    pub first: u32,
    /// Its colour on the whole, as a screen is told of it, and how much of a metal it is: what is seen of it before any page has come.
    pub mean: [u8; 4],
}
impl Index {
    /// How many bytes of a file it is in, by the first 32 of them.
    pub fn long(head: &[u8]) -> Result<usize, String> {
        let word = |k: usize| {
            let own = head
                .get(4 * k..4 * k + 4)
                .ok_or("the file ends before it should")?;
            Ok::<_, String>(u32::from_le_bytes([own[0], own[1], own[2], own[3]]))
        };
        if word(0)? != MAGIC {
            return Err("this is not a file of pictures".into());
        }
        if word(1)? != EDITION {
            return Err(format!(
                "this file of pictures is of edition {}, and {EDITION} is read",
                word(1)?
            ));
        }
        let (pictures, pages, table) = (word(2)? as usize, word(3)? as usize, word(4)? as usize);
        if table != HEAD + PICTURE * pictures {
            return Err("its pages are not told where they should be".into());
        }
        Ok(4 * (table + PAGE * pages))
    }
    pub fn read(bytes: &[u8]) -> Result<Self, String> {
        let long = Self::long(bytes)?;
        let own = bytes.get(..long).ok_or("the file ends before it should")?;
        let words: Vec<u32> = own
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| u32::from_le_bytes(*b))
            .collect();
        let table = words[4] as usize;
        let mut first = 0;
        let mut pictures = Vec::new();
        for own in words[HEAD..table].as_chunks::<PICTURE>().0 {
            let shelf = Shelf::new([own[0], own[1]]).map_err(|why| why.to_string())?;
            let kind = |k: u32| match own[3] >> k & 3 {
                0 => Ok(Beyond::Again),
                1 => Ok(Beyond::Mirrored),
                2 => Ok(Beyond::Last),
                _ => Err("what is beyond a picture is not known"),
            };
            if own[2] != first {
                return Err("the pages of a picture do not follow those of the one before".into());
            }
            pictures.push(Held {
                shelf,
                beyond: [kind(0)?, kind(2)?],
                first,
                mean: own[4].to_le_bytes(),
            });
            first = (first.checked_add(shelf.pages()))
                .ok_or("it has more pages than there are numbers for")?;
        }
        if first != words[3] {
            return Err("it has not as many pages as its pictures do".into());
        }
        let pages = (words[table..].as_chunks::<PAGE>().0.iter())
            .map(|&[at, long]| (4 * u64::from(at), long))
            .collect();
        Ok(Self { pictures, pages })
    }
}
