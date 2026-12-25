//! The pictures that lie on surfaces, as far as somebody looks at them. A frame says which of their pages it looks at; those are read
//! beside it, opened and hung by the graphics processor where the next frames find them, and taken down again for others when nobody has
//! looked at them for a while.
use super::{bytes, list, text, whole};
use serde_json::Value;
use std::collections::{BTreeMap, VecDeque};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, mpsc};
use this_3d_clusters::pictures::{Beyond, Held, Index};
use this_3d_clusters::waves::is_whole;

/// Where the pages of pictures come from.
pub trait Pages: Send + Sync + 'static {
    /// What pictures there are, one after the other: the pages of each follow those of the one before.
    fn pictures(&self) -> &[Held];
    /// A page as `this_3d_clusters::waves::written` has written it down. It may take its time: no frame waits for it.
    fn page(&self, which: u32) -> Result<Vec<u8>, String>;
}

/// A file of pictures, as the command `clusters` writes it: of all of it only its index is held.
pub struct Album<R> {
    index: Index,
    file: Mutex<R>,
}
impl Album<std::fs::File> {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let path = path.as_ref();
        let file = std::fs::File::open(path).map_err(|why| format!("{}: {why}", path.display()))?;
        Self::new(file).map_err(|why| format!("{}: {why}", path.display()))
    }
}
impl<R: Read + Seek> Album<R> {
    pub fn new(mut file: R) -> Result<Self, String> {
        let mut head = [0; 32];
        let wrong = |why: std::io::Error| why.to_string();
        file.seek(SeekFrom::Start(0)).map_err(wrong)?;
        file.read_exact(&mut head).map_err(wrong)?;
        let mut all = vec![0; Index::long(&head)?];
        file.seek(SeekFrom::Start(0)).map_err(wrong)?;
        file.read_exact(&mut all).map_err(wrong)?;
        Ok(Self {
            index: Index::read(&all)?,
            file: Mutex::new(file),
        })
    }
}
impl<R: Read + Seek + Send + 'static> Pages for Album<R> {
    fn pictures(&self) -> &[Held] {
        &self.index.pictures
    }
    fn page(&self, which: u32) -> Result<Vec<u8>, String> {
        let (at, long) = self.index.pages[which as usize];
        let mut page = vec![0; long as usize];
        let read = {
            let mut file = self.file.lock().map_err(|_| "the file was left open")?;
            (file.seek(SeekFrom::Start(at))).and_then(|_| file.read_exact(&mut page))
        };
        read.map_err(|why| format!("page {which}: {why}"))?;
        Ok(page)
    }
}

/// Several of them: the pictures of the second come after those of the first, and so on.
pub struct Row {
    all: Vec<(u32, Box<dyn Pages>)>,
    held: Vec<Held>,
}
impl Row {
    pub fn new(all: Vec<Box<dyn Pages>>) -> Self {
        let (mut first, mut held) = (0, Vec::new());
        let all = (all.into_iter())
            .map(|own| {
                let begins = first;
                for one in own.pictures() {
                    held.push(Held {
                        first: begins + one.first,
                        ..*one
                    });
                    first += one.shelf.pages();
                }
                (begins, own)
            })
            .collect();
        Self { all, held }
    }
}
impl Pages for Row {
    fn pictures(&self) -> &[Held] {
        &self.held
    }
    fn page(&self, which: u32) -> Result<Vec<u8>, String> {
        let own = self.all.partition_point(|(begins, _)| *begins <= which);
        // One that has no pictures begins where the next one does.
        let (begins, own) = &self.all[own - 1];
        own.page(which - begins)
    }
}

/// What a matter says of its picture: the sides as powers of two, what is beyond them, and that there is one.
pub(super) fn sides(held: &Held) -> u32 {
    let [wide, high] = held.shelf.size.map(u32::ilog2);
    let beyond = held.beyond.map(|own| match own {
        Beyond::Again => 0,
        Beyond::Mirrored => 1,
        Beyond::Last => 2,
    });
    wide | high << 4 | beyond[0] << 8 | beyond[1] << 10 | 1 << 16
}

/// How many are on their way at once: as many as come within so many frames, from the fewest to the most of them, and so many at first. More
/// than that would only stand in the way of those that are asked for next.
const FEWEST: usize = 512;
const FIRST: usize = 1024;
const MOST: usize = 3072;
const WITHIN: u32 = 30;
/// For how many frames one that came is of use though nobody looks at it; and for how many it hangs at the least: from then on that is
/// taken down first which nobody has looked at for the longest.
const KEPT: u32 = 24;
const HANGS: u32 = 4;
/// What share of all that a frame looks at is not there where one sees another place altogether, and until when it is another one.
const NEW: f32 = 0.3;
const SAME: f32 = 0.02;
/// What part of those that may hang in a frame do where one does not: each takes some of the time that others need.
const CALM: f32 = 3. / 8.;
const NOBODY: u32 = u32::MAX;
/// How much finer than a pixel is wide they are looked at, as a share of it, while there is room for all pages of it, and how much coarser
/// at the most where there is not.
pub(super) const FINEST: f32 = 0.4;
const COARSEST: f32 = 8.;
/// How many of the squares may be looked at in one frame; how many should be, whenever it is told how fine all is; and when there is room
/// for more. The others are for what comes and what goes.
const FULL: f32 = 0.9;
const GOOD: f32 = 0.75;
const ROOMY: f32 = 0.6;
/// For how many frames it stays as fine as it is: what a frame looks at is known some frames later.
const TRIED: u32 = 30;
/// And for how many at the most, where it was too much each time that it was told more finely.
const PATIENCE: u32 = 1 << 12;

/// What a frame said of the pages that it looks at, on its way back.
struct Look {
    buffer: wgpu::Buffer,
    /// 0: nothing is in it. 1: a frame writes it, or it is on its way. 2: it is there.
    state: Arc<AtomicU8>,
    count: u32,
}

/// What the frame description says of how pages are hung.
struct Hang {
    /// How many in a frame at the most, how many words they may take together, and how many of these are told of each before them.
    most: usize,
    words: usize,
    table: usize,
    /// How many are opened together, by how many invocations for each, and in how many groups each is laid out.
    together: usize,
    rows: usize,
    by: usize,
    groups: [u32; 2],
    each: u64,
    /// The sheet, where it begins among the bytes of a page, how long a row is, and how many texels wide it is.
    parts: Vec<(String, u64, u32, u32)>,
}

/// What pages are hung with: the programs that open them and that lay them out, with what these are given; the sheets that they hang on; the
/// buffer that says where each hangs, and the one that a frame asks for them in.
pub(super) struct Wall {
    pub open: (wgpu::ComputePipeline, wgpu::BindGroupLayout),
    pub lay: (wgpu::ComputePipeline, wgpu::BindGroupLayout),
    pub laid: wgpu::Buffer,
    pub sheets: BTreeMap<String, wgpu::Texture>,
    pub leaves: wgpu::Buffer,
    pub asked: wgpu::Buffer,
}

/// How many squares there are on a layer, and how many in each of its rows. `gpu/pictures.wgsl` has the same.
pub(super) const ACROSS: u32 = 7;
pub(super) const LAYER: u32 = ACROSS * ACROSS;
/// Which one a page hangs on, as `leaves` has it.
fn told(square: u32) -> u32 {
    let own = square % LAYER;
    (square / LAYER) << 8 | (own / ACROSS) << 4 | (own % ACROSS + 1)
}

/// Which pages are to be read, and in which frame each was asked for, those first that were asked for first; and whether nobody asks any more.
#[derive(Default)]
struct Queue {
    own: Mutex<(VecDeque<(u32, u32)>, bool)>,
    more: Condvar,
}
impl Queue {
    fn own(&self) -> MutexGuard<'_, (VecDeque<(u32, u32)>, bool)> {
        self.own.lock().expect("those who read them")
    }
    /// The next one, as soon as there is one; or none, once nobody asks any more.
    fn next(&self) -> Option<(u32, u32)> {
        let mut own = (self.more)
            .wait_while(self.own(), |(waits, over)| waits.is_empty() && !*over)
            .expect("those who read them");
        if own.1 { None } else { own.0.pop_front() }
    }
}
/// Whoever asks for pages: with it end all that read them.
struct Asks(Arc<Queue>);
impl Asks {
    fn ask(&self, which: u32, frame: u32) {
        self.0.own().0.push_back((which, frame));
        self.0.more.notify_one();
    }
    /// Calls back those that nobody has begun to read, but for those of which `stays` says that they are still of use; and says which.
    fn forget(&self, stays: impl Fn(u32) -> bool) -> Vec<u32> {
        let mut gone = Vec::new();
        self.0.own().0.retain(|&(which, _)| {
            let kept = stays(which);
            if !kept {
                gone.push(which);
            }
            kept
        });
        gone
    }
}
impl Drop for Asks {
    fn drop(&mut self) {
        if let Ok(mut own) = self.0.own.lock() {
            own.1 = true;
        }
        self.0.more.notify_all();
    }
}

pub(super) struct Gallery {
    source: Arc<dyn Pages>,
    hang: Hang,
    wall: Wall,
    /// The pages of a frame as they came, and those that are opened together, each with what says which is the first of them.
    arrived: wgpu::Buffer,
    planes: wgpu::Buffer,
    turns: Vec<wgpu::BindGroup>,
    lay: wgpu::BindGroup,
    /// Of each page: on which square it hangs, or on none; whether it is on its way; in which frame it was looked at last; and how fine it is.
    hangs: Vec<u32>,
    coming: Vec<bool>,
    seen: Vec<u32>,
    level: Vec<u8>,
    /// Which page has the same places half as fine, and whether a page is not to be had: then that one is of use in its stead.
    above: Vec<u32>,
    torn: Vec<bool>,
    /// Which page hangs on each square, or none.
    squares: Vec<u32>,
    asks: Asks,
    comes: mpsc::Receiver<(u32, u32, Result<Vec<u8>, String>)>,
    /// Those that have come and wait for a square; and how many are on their way.
    waits: VecDeque<(u32, Vec<u8>)>,
    away: usize,
    /// Which frame it is; how many may be on their way, by how long those took that came; whether one sees another place than before; of how
    /// many looks at it is still to be learnt how fine all may be there; and up to which frame all of it is there only just.
    frame: u32,
    window: usize,
    elsewhere: bool,
    moved: u32,
    rests: u32,
    looks: Vec<Look>,
    /// Pages that could not be read, and why.
    pub(super) lost: Vec<(u32, String)>,
    /// How many of those that the last look asked for did not hang, and whether there were more than there are squares.
    pub(super) lacking: usize,
    pub(super) crowded: bool,
    /// How many pages the last frame looked at of which that is known, and which one that was.
    looked: usize,
    heard: u32,
    /// How much finer than a pixel is wide they are looked at, and since which frame.
    pub(super) finer: f32,
    since: u32,
    /// As fine as they may be, and for how many frames that stays so; as fine as they were when there last was room for a while; and how many
    /// pages were looked at then.
    least: f32,
    patience: u32,
    good: f32,
    calm: Option<usize>,
}

impl Gallery {
    pub(super) fn new(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        frame: &Value,
        wall: Wall,
        squares: u32,
        source: Arc<dyn Pages>,
    ) -> Self {
        let how = &frame["hang"];
        let pressed = wall.sheets["colors"].format() != wgpu::TextureFormat::Rgba8UnormSrgb;
        let own = &how[if pressed { "pressed" } else { "plain" }];
        let number = |name: &str| whole(&how[name]) as usize;
        let hang = Hang {
            most: number("most"),
            words: number("words"),
            table: number("table"),
            together: number("together"),
            rows: number("rows"),
            by: number("by"),
            groups: [0, 1].map(|k| whole(&how["groups"][k]) as u32),
            each: whole(&own["bytes"]),
            parts: (list(&own["parts"]).iter())
                .map(|part| {
                    let sheet = text(&part["sheet"]).to_owned();
                    let wide = whole(&part["wide"]) as u32;
                    (sheet, whole(&part["at"]), whole(&part["row"]) as u32, wide)
                })
                .collect(),
        };
        let buffer = |label, size, usage| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(label),
                size,
                usage: usage | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        };
        let storage = wgpu::BufferUsages::STORAGE;
        let arrived = buffer("arrived", 4 * hang.words as u64, storage);
        let planes = buffer(
            "planes",
            4 * whole(&how["planes"]) * hang.together as u64,
            storage,
        );
        let group = |layout: &wgpu::BindGroupLayout, held: &[&wgpu::Buffer]| {
            let entries: Vec<_> = (held.iter().zip(0..))
                .map(|(own, binding)| wgpu::BindGroupEntry {
                    binding,
                    resource: own.as_entire_binding(),
                })
                .collect();
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("hang"),
                layout,
                entries: &entries,
            })
        };
        let turns = (0..hang.most as u32)
            .step_by(hang.together)
            .map(|first| {
                let turn = buffer("which come first", 16, wgpu::BufferUsages::UNIFORM);
                queue.write_buffer(&turn, 0, &bytes(&[first, 0, 0, 0]));
                group(&wall.open.1, &[&arrived, &planes, &wall.leaves, &turn])
            })
            .collect();
        let lay = group(&wall.lay.1, &[&planes, &wall.laid]);
        let level: Vec<u8> = (source.pictures().iter())
            .flat_map(|own| (0..own.shelf.pages()).map(|k| own.shelf.page(k).0 as u8))
            .collect();
        let many = level.len();
        let above = (source.pictures().iter())
            .flat_map(|own| {
                (0..own.shelf.pages())
                    .map(|k| own.first + own.shelf.above(k).unwrap_or(own.shelf.pages() - 1))
            })
            .collect();
        let asked = Arc::<Queue>::default();
        let (told, comes) = mpsc::channel();
        let threads = std::thread::available_parallelism().map_or(2, |n| n.get().clamp(2, 8));
        for _ in 0..threads {
            let (asked, told, source) = (asked.clone(), told.clone(), source.clone());
            std::thread::spawn(move || {
                while let Some((which, frame)) = asked.next() {
                    let page = source.page(which).and_then(|page| {
                        let whole = is_whole(&page);
                        (whole.then_some(page))
                            .ok_or_else(|| format!("page {which}: it is not whole"))
                    });
                    if told.send((which, frame, page)).is_err() {
                        break;
                    }
                }
            });
        }
        let words = many.div_ceil(32).max(4) as u64;
        let looks = (0..3)
            .map(|_| Look {
                buffer: device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("what is looked at"),
                    size: 4 * words,
                    usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                }),
                state: Arc::new(AtomicU8::new(0)),
                count: 0,
            })
            .collect();
        Self {
            source,
            hang,
            wall,
            arrived,
            planes,
            turns,
            lay,
            hangs: vec![NOBODY; many],
            coming: vec![false; many],
            seen: vec![0; many],
            level,
            above,
            torn: vec![false; many],
            squares: vec![NOBODY; squares.next_multiple_of(LAYER) as usize],
            asks: Asks(asked),
            comes,
            waits: VecDeque::new(),
            away: 0,
            frame: 0,
            window: FIRST,
            elsewhere: false,
            moved: 0,
            rests: 0,
            looks,
            lost: Vec::new(),
            lacking: 0,
            crowded: false,
            looked: 0,
            heard: 0,
            finer: FINEST,
            since: 0,
            least: FINEST,
            patience: TRIED,
            good: 0.,
            calm: None,
        }
    }
    pub(super) fn pictures(&self) -> &[Held] {
        self.source.pictures()
    }
    /// The last page of each picture, that has all its small levels: it is asked for before any frame looks at one, and stays.
    pub(super) fn begin(&mut self) {
        let last: Vec<u32> = (self.pictures().iter())
            .map(|own| own.first + own.shelf.pages() - 1)
            .collect();
        for which in last {
            self.seen[which as usize] = NOBODY;
            self.ask(which);
        }
    }
    fn ask(&mut self, which: u32) {
        self.coming[which as usize] = true;
        self.away += 1;
        self.asks.ask(which, self.frame);
    }
    /// How many pages are on their way, or have come and do not hang yet.
    pub(super) fn waiting(&self) -> usize {
        self.away + self.waits.len()
    }
    /// How many bytes it takes besides the squares.
    pub(super) fn bytes(&self) -> u64 {
        let turns = 16 * self.turns.len() as u64;
        self.arrived.size()
            + self.planes.size()
            + turns
            + (self.looks.iter())
                .map(|own| own.buffer.size())
                .sum::<u64>()
    }
    /// How many hang.
    pub(super) fn hanging(&self) -> usize {
        self.squares.iter().filter(|&&own| own != NOBODY).count()
    }

    /// What the frames before said is read, as far as it is back, and what they looked at asked for.
    pub(super) fn listen(&mut self, device: &wgpu::Device) {
        // Nothing of it can be lost: a device that is gone says so to whoever draws.
        let _ = device.poll(wgpu::PollType::Poll);
        while let Ok((which, asked, page)) = self.comes.try_recv() {
            self.away -= 1;
            match page {
                Ok(page) => {
                    let soon = self.frame.wrapping_sub(asked) <= WITHIN;
                    let own = (self.window + 2 * usize::from(soon)) - usize::from(!soon);
                    self.window = own.clamp(FEWEST, MOST);
                    self.waits.push_back((which, page));
                }
                // It is not asked for again: what is coarser stays in its place.
                Err(why) => {
                    self.torn[which as usize] = true;
                    self.lost.push((which, why));
                }
            }
        }
        for k in 0..self.looks.len() {
            if self.looks[k].state.load(Ordering::Acquire) != 2 {
                continue;
            }
            let count = self.looks[k].count;
            let mut wanted = Vec::new();
            let mut all = 0;
            {
                let told = self.looks[k]
                    .buffer
                    .slice(..)
                    .get_mapped_range()
                    .expect("a buffer that is there");
                for (word, bits) in told.as_chunks::<4>().0.iter().enumerate() {
                    let mut bits = u32::from_le_bytes(*bits);
                    while bits != 0 {
                        let mut which = 32 * word + bits.trailing_zeros() as usize;
                        bits &= bits - 1;
                        if which >= self.hangs.len() {
                            continue;
                        }
                        while self.torn[which] && self.above[which] as usize != which {
                            which = self.above[which] as usize;
                        }
                        all += 1;
                        self.seen[which] = self.seen[which].max(count);
                        if self.hangs[which] == NOBODY && !self.torn[which] {
                            wanted.push(which);
                        }
                    }
                }
            }
            self.looks[k].buffer.unmap();
            self.looks[k].state.store(0, Ordering::Release);
            // The coarser first: there are few of them, and they are of use to many.
            wanted.sort_by_key(|&which| (std::cmp::Reverse(self.level[which]), which));
            wanted.dedup();
            self.lacking = wanted.len();
            // Another place, and not the same one that is looked at as finely as it was not before.
            let lacks = wanted.len() as f32 / (all as f32).max(1.);
            if lacks > NEW && !self.elsewhere && (self.heard > self.since || self.heard == 0) {
                self.moved = 2;
            }
            self.elsewhere = lacks > if self.elsewhere { SAME } else { NEW };
            if self.elsewhere {
                // What was asked for before and is not looked at there would only stand in the way.
                let seen = &self.seen;
                for which in self.asks.forget(|which| seen[which as usize] >= count) {
                    self.coming[which as usize] = false;
                    self.away -= 1;
                }
            }
            // They may come back in another order than they went.
            if count >= self.heard {
                (self.looked, self.heard) = (all, count);
            }
            for which in wanted {
                if self.waiting() >= self.window {
                    break;
                }
                if !self.coming[which] {
                    self.ask(which as u32);
                }
            }
        }
    }

    /// The squares that are free, or that nobody has looked at for a while, those last that are of the least use.
    fn free(&self) -> Vec<u32> {
        let since = |own: u32| match own {
            NOBODY => Some(0),
            own => (self.is_idle(own, HANGS)).then(|| self.seen[own as usize].saturating_add(1)),
        };
        let mut free: Vec<(u32, u32)> = (self.squares.iter().zip(0..))
            .filter_map(|(&own, square)| Some((since(own)?, square)))
            .collect();
        free.sort_unstable_by(|a, b| b.cmp(a));
        free.into_iter().map(|(_, square)| square).collect()
    }
    /// Hangs what has come: some pages at once are opened by a program, laid out by another one, and copied from there to their squares.
    pub(super) fn hang(
        &mut self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        common: &wgpu::BindGroup,
        count: u32,
    ) {
        let (mut to, mut table, mut free) = (Vec::new(), Vec::new(), None);
        let mut at = self.hang.table * (self.hang.most + 1);
        self.crowded = false;
        self.frame = count;
        let most = if self.elsewhere || self.heard == 0 {
            self.hang.most
        } else {
            (self.hang.most as f32 * CALM) as usize
        };
        while to.len() < most {
            let Some((which, page)) = self.waits.pop_front() else {
                break;
            };
            // Nobody has looked at it since it was asked for, or since all is told more coarsely: another one is of more use.
            let late = self.heard > self.since && self.seen[which as usize] <= self.since;
            if late || self.is_idle(which, KEPT) {
                self.coming[which as usize] = false;
                continue;
            }
            let ends = at + page.len() / 4;
            let square = if ends > self.hang.words {
                None
            } else {
                let square = free.get_or_insert_with(|| self.free()).pop();
                self.crowded = square.is_none();
                square
            };
            let Some(square) = square else {
                self.waits.push_front((which, page));
                break;
            };
            let old = std::mem::replace(&mut self.squares[square as usize], which);
            if old != NOBODY {
                self.hangs[old as usize] = NOBODY;
            }
            self.hangs[which as usize] = square;
            self.coming[which as usize] = false;
            self.seen[which as usize] = self.seen[which as usize].max(count);
            queue.write_buffer(&self.arrived, 4 * at as u64, &page);
            table.extend([at as u32, ends as u32, which, told(square), old]);
            (at, _) = (ends, to.push(square));
        }
        self.make_room(count);
        if to.is_empty() {
            return;
        }
        // One that begins nowhere comes last.
        table.resize(table.len() + self.hang.table, 0);
        queue.write_buffer(&self.arrived, 0, &bytes(&table));
        for (some, turn) in to.chunks(self.hang.together).zip(&self.turns) {
            {
                let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                    label: Some("pictures, hang"),
                    timestamp_writes: None,
                });
                pass.set_bind_group(0, common, &[]);
                pass.set_pipeline(&self.wall.open.0);
                pass.set_bind_group(1, turn, &[]);
                let rows = some.len() * self.hang.rows;
                pass.dispatch_workgroups(rows.div_ceil(self.hang.by) as u32, 1, 1);
                pass.set_pipeline(&self.wall.lay.0);
                pass.set_bind_group(1, &self.lay, &[]);
                let [x, y] = self.hang.groups;
                pass.dispatch_workgroups(x, y, some.len() as u32);
            }
            for (k, square) in some.iter().enumerate() {
                for (sheet, at, row, wide) in &self.hang.parts {
                    let own = square % LAYER;
                    encoder.copy_buffer_to_texture(
                        wgpu::TexelCopyBufferInfo {
                            buffer: &self.wall.laid,
                            layout: wgpu::TexelCopyBufferLayout {
                                offset: k as u64 * self.hang.each + at,
                                bytes_per_row: Some(*row),
                                rows_per_image: None,
                            },
                        },
                        wgpu::TexelCopyTextureInfo {
                            texture: &self.wall.sheets[sheet],
                            mip_level: 0,
                            origin: wgpu::Origin3d {
                                x: own % ACROSS * wide,
                                y: own / ACROSS * wide,
                                z: square / LAYER,
                            },
                            aspect: wgpu::TextureAspect::All,
                        },
                        wgpu::Extent3d {
                            width: *wide,
                            height: *wide,
                            depth_or_array_layers: 1,
                        },
                    );
                }
            }
        }
    }

    /// Whether nobody has looked at a page for so long, as far as that is known.
    fn is_idle(&self, which: u32, long: u32) -> bool {
        self.seen[which as usize].saturating_add(long) < self.heard
    }
    /// Where there is no room for all that is looked at, all of it is looked at as much more coarsely as that takes; and where there is, as
    /// much more finely again. Half as fine, a picture has a quarter of the pages; but not all by the same step, and so as fine as it was too
    /// much it is not told again for a while, twice as long each time, as long as about as many are looked at.
    fn make_room(&mut self, count: u32) {
        // The last page of each picture has its square for good.
        let room = self.squares.len().saturating_sub(self.pictures().len());
        let share = self.looked as f32 / room.max(1) as f32;
        // At another place it stays so until all of it has been there for a while.
        if self.elsewhere {
            self.rests = count + TRIED;
        }
        let tried = count > self.since.max(self.rests) + TRIED;
        let full = self.heard > self.since && share > FULL;
        self.crowded |= full && self.finer < COARSEST;
        if tried && self.calm.is_none() {
            self.calm = Some(self.looked);
            if !self.crowded {
                self.good = self.finer;
            }
        }
        if (self.calm).is_some_and(|calm| self.looked.abs_diff(calm) > calm / 4 + 16) {
            (self.least, self.good, self.patience) = (FINEST, 0., TRIED);
            self.calm = Some(self.looked);
        }
        if count.wrapping_sub(self.since) > self.patience {
            self.least = FINEST;
        }
        let mut next = self.finer;
        if self.moved > 0 && self.heard > self.since {
            // Another place: how many pages it has is known by the first frame that looks at it, and about how many there are if it is told
            // more coarsely or more finely; and by the next one whether that is so.
            self.moved -= 1;
            let (much, few) = if self.moved > 0 {
                (0.5 * (FULL + GOOD), ROOMY)
            } else {
                (FULL, 0.5 * ROOMY)
            };
            let least = if share > FULL {
                1.1 * self.finer
            } else {
                FINEST
            };
            (self.least, self.good, self.patience) = (least, 0., 4 * TRIED);
            if !(few..=much).contains(&share) {
                next *= (share / GOOD).sqrt();
            }
        } else if self.crowded && (full || tried) {
            self.patience = (2 * self.patience).min(PATIENCE);
            if self.good > self.finer {
                (self.least, next) = (self.good, self.good);
            } else {
                self.least = 1.1 * self.finer;
                next *= (share.max(1.2 * GOOD) / GOOD).sqrt();
            }
        } else if tried && self.finer > FINEST {
            // As finely as can be where there seems to be room for that, so that a place is seen the same whichever way one came.
            let there = if share * (self.finer / FINEST).powi(2) < FULL {
                FINEST
            } else if share < ROOMY {
                next * (share / GOOD).sqrt()
            } else {
                next
            };
            next = there.max(self.least).min(self.finer);
        }
        next = next.clamp(FINEST, COARSEST);
        let same =
            next == self.finer || next < self.finer && next > (0.95 * self.finer).max(FINEST);
        if same {
            return;
        }
        (self.finer, self.since, self.calm) = (next, count, None);
    }

    /// What this frame looks at is sent back, if one of those that carry it is here.
    pub(super) fn look(&mut self, encoder: &mut wgpu::CommandEncoder, count: u32) {
        let mut all = self.looks.iter_mut();
        let asked = &self.wall.asked;
        let Some(own) = all.find(|own| own.state.load(Ordering::Acquire) == 0) else {
            // Until one is, it says what all frames looked at meanwhile, but none that looked more finely or less.
            if self.since == count {
                encoder.clear_buffer(asked, 0, None);
            }
            return;
        };
        encoder.copy_buffer_to_buffer(asked, 0, &own.buffer, 0, own.buffer.size());
        encoder.clear_buffer(asked, 0, None);
        own.count = count;
        own.state.store(1, Ordering::Release);
        let state = own.state.clone();
        encoder.map_buffer_on_submit(&own.buffer, wgpu::MapMode::Read, .., move |told| {
            state.store(if told.is_ok() { 2 } else { 3 }, Ordering::Release);
        });
    }
}
