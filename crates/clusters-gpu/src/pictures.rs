//! The pictures that lie on surfaces, as far as somebody looks at them. A frame says which of their pages it looks at; those are read and
//! opened beside it, hung where the next frames find them, and taken down again for others when nobody has looked at them for a while.
use super::{bytes, list, text, whole};
use serde_json::Value;
use std::collections::{BTreeMap, VecDeque};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use this_3d_clusters::pictures::{Beyond, Held, Index, opened};

/// Where the pages of pictures come from.
pub trait Pages: Send + Sync + 'static {
    /// What pictures there are, one after the other: the pages of each follow those of the one before.
    fn pictures(&self) -> &[Held];
    /// What is on a page, as `this_3d_clusters::pictures::opened` has it. It may take its time: no frame waits for it.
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
        opened(&page).map_err(|why| format!("page {which}: {why}"))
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

/// How many pages are on their way at once at the most, and for how many frames one is of use that nobody looks at: each pixel is asked
/// every sixteen frames, and what it says takes some more to come back.
const COMING: usize = 128;
const KEPT: u32 = 24;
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

/// What a frame said of the pages that it looks at, on its way back.
struct Look {
    buffer: wgpu::Buffer,
    /// 0: nothing is in it. 1: a frame writes it, or it is on its way. 2: it is there.
    state: Arc<AtomicU8>,
    count: u32,
}

/// What the frame description says of how a page is hung.
struct Hang {
    most: u32,
    size: [u32; 2],
    groups: [u32; 2],
    each: u64,
    /// The sheet, which of its levels, where it begins among the bytes of a page, how long a row is, and how wide it is.
    parts: Vec<(String, u32, u64, u32, u32)>,
}

/// What pages are hung with: the program that lays them out, with what it is given and the buffer that it writes; the sheets that they hang
/// on; the buffer that says where each hangs, and the one that a frame asks for them in.
pub(super) struct Wall {
    pub pipeline: wgpu::ComputePipeline,
    pub layout: wgpu::BindGroupLayout,
    pub laid: wgpu::Buffer,
    pub sheets: BTreeMap<String, wgpu::Texture>,
    pub leaves: wgpu::Buffer,
    pub asked: wgpu::Buffer,
}

pub(super) struct Gallery {
    source: Arc<dyn Pages>,
    hang: Hang,
    wall: Wall,
    arrived: wgpu::Texture,
    group: wgpu::BindGroup,
    /// Of each page: on which square it hangs, or on none; whether it is on its way; in which frame it was looked at last; how fine it is;
    /// and on which of the four squares of a layer it may hang, that are next to one another as the pages are in the picture: so it is
    /// looked up by the same numbers wherever that is, and is the same to the last bit.
    hangs: Vec<u32>,
    coming: Vec<bool>,
    seen: Vec<u32>,
    level: Vec<u8>,
    corner: Vec<u8>,
    /// Which page has the same places half as fine, and whether a page is not to be had: then that one is of use in its stead.
    above: Vec<u32>,
    torn: Vec<bool>,
    /// Which page hangs on each square, or none.
    squares: Vec<u32>,
    asks: Option<mpsc::Sender<u32>>,
    comes: mpsc::Receiver<(u32, Result<Vec<u8>, String>)>,
    /// Those that have come and wait for a square; and how many are on their way.
    waits: VecDeque<(u32, Vec<u8>)>,
    away: usize,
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
}

impl Gallery {
    pub(super) fn new(
        device: &wgpu::Device,
        frame: &Value,
        wall: Wall,
        squares: u32,
        source: Arc<dyn Pages>,
    ) -> Self {
        let told = &frame["hang"];
        let number = |of: &Value| whole(of) as u32;
        let hang = Hang {
            most: number(&told["most"]),
            size: [number(&told["wide"]), number(&told["high"])],
            groups: [number(&told["groups"][0]), number(&told["groups"][1])],
            each: whole(&told["bytes"]),
            parts: (list(&told["parts"]).iter())
                .map(|part| {
                    (
                        text(&part["sheet"]).to_owned(),
                        number(&part["level"]),
                        whole(&part["at"]),
                        number(&part["row"]),
                        number(&part["wide"]),
                    )
                })
                .collect(),
        };
        let arrived = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("arrived"),
            size: wgpu::Extent3d {
                width: hang.size[0],
                height: hang.size[1] * hang.most,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("hang"),
            layout: &wall.layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(
                        &arrived.create_view(&Default::default()),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wall.laid.as_entire_binding(),
                },
            ],
        });
        let (level, corner): (Vec<u8>, Vec<u8>) = (source.pictures().iter().enumerate())
            .flat_map(|(picture, own)| {
                (0..own.shelf.pages()).map(move |k| {
                    let (level, [x, y]) = own.shelf.page(k);
                    let last = level == own.shelf.large();
                    let corner = if last {
                        picture as u32
                    } else {
                        x & 1 | (y & 1) << 1
                    };
                    (level as u8, (corner & 3) as u8)
                })
            })
            .unzip();
        let many = level.len();
        let above = (source.pictures().iter())
            .flat_map(|own| {
                (0..own.shelf.pages())
                    .map(|k| own.first + own.shelf.above(k).unwrap_or(own.shelf.pages() - 1))
            })
            .collect();
        let (asks, asked) = mpsc::channel::<u32>();
        let (told, comes) = mpsc::channel();
        let asked = Arc::new(Mutex::new(asked));
        let threads = std::thread::available_parallelism().map_or(2, |n| n.get().clamp(2, 8));
        for _ in 0..threads {
            let (asked, told, source) = (asked.clone(), told.clone(), source.clone());
            // Each ends when nobody can ask any more.
            std::thread::spawn(move || {
                while let Ok(which) = { asked.lock().expect("one that asks").recv() } {
                    if told.send((which, source.page(which))).is_err() {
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
            group,
            hangs: vec![NOBODY; many],
            coming: vec![false; many],
            seen: vec![0; many],
            level,
            corner,
            above,
            torn: vec![false; many],
            squares: vec![NOBODY; squares.next_multiple_of(4) as usize],
            asks: Some(asks),
            comes,
            waits: VecDeque::new(),
            away: 0,
            looks,
            lost: Vec::new(),
            lacking: 0,
            crowded: false,
            looked: 0,
            heard: 0,
            finer: FINEST,
            since: 0,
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
        let asks = self.asks.as_ref().expect("somebody who reads them");
        asks.send(which).expect("somebody who reads them");
    }
    /// How many pages are on their way, or have come and do not hang yet.
    pub(super) fn waiting(&self) -> usize {
        self.away + self.waits.len()
    }
    /// How many bytes it takes besides the squares.
    pub(super) fn bytes(&self) -> u64 {
        super::bytes_of(&self.arrived)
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
        while let Ok((which, page)) = self.comes.try_recv() {
            self.away -= 1;
            match page {
                Ok(page) => self.waits.push_back((which, page)),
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
            // They may come back in another order than they went.
            if count >= self.heard {
                (self.looked, self.heard) = (all, count);
            }
            for which in wanted {
                if self.waiting() >= COMING {
                    break;
                }
                if !self.coming[which] {
                    self.ask(which as u32);
                }
            }
        }
    }

    /// Hangs what has come: into a texture, laid out by a program, and from there to the squares that are free, or that nobody has looked
    /// at for a while.
    pub(super) fn hang(
        &mut self,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        common: &wgpu::BindGroup,
        count: u32,
    ) {
        let mut to = Vec::new();
        self.crowded = false;
        for _ in 0..self.waits.len() {
            if to.len() == self.hang.most as usize {
                break;
            }
            let (which, page) = self.waits.pop_front().expect("one that waits");
            // Nobody has looked at it since it was asked for, or since all is told more coarsely: another one is of more use.
            let late = self.heard > self.since && self.seen[which as usize] <= self.since;
            if late || self.is_idle(which, count) {
                self.coming[which as usize] = false;
                continue;
            }
            let since = |square: usize| match self.squares[square] {
                NOBODY => 0,
                own => self.seen[own as usize],
            };
            let first = usize::from(self.corner[which as usize]);
            let mine = (first..self.squares.len()).step_by(4);
            let square = mine
                .min_by_key(|&square| since(square))
                .expect("one of four");
            if self.squares[square] != NOBODY && !self.is_idle(self.squares[square], count) {
                self.waits.push_back((which, page));
                self.crowded = true;
                continue;
            }
            let old = std::mem::replace(&mut self.squares[square], which);
            if old != NOBODY {
                self.hangs[old as usize] = NOBODY;
                queue.write_buffer(&self.wall.leaves, 4 * u64::from(old), &bytes(&[0]));
            }
            self.hangs[which as usize] = square as u32;
            self.coming[which as usize] = false;
            self.seen[which as usize] = self.seen[which as usize].max(count);
            queue.write_buffer(
                &self.wall.leaves,
                4 * u64::from(which),
                &bytes(&[square as u32 + 1]),
            );
            let [width, height] = self.hang.size;
            queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &self.arrived,
                    mip_level: 0,
                    origin: wgpu::Origin3d {
                        x: 0,
                        y: to.len() as u32 * height,
                        z: 0,
                    },
                    aspect: wgpu::TextureAspect::All,
                },
                &page,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(4 * width),
                    rows_per_image: None,
                },
                wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
            );
            to.push(square as u32);
        }
        self.make_room(count);
        if to.is_empty() {
            return;
        }
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("pictures, hang"),
                timestamp_writes: None,
            });
            pass.set_pipeline(&self.wall.pipeline);
            pass.set_bind_group(0, common, &[]);
            pass.set_bind_group(1, &self.group, &[]);
            pass.dispatch_workgroups(self.hang.groups[0], self.hang.groups[1], to.len() as u32);
        }
        for (k, square) in to.iter().enumerate() {
            for (sheet, level, at, row, wide) in &self.hang.parts {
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
                        mip_level: *level,
                        origin: wgpu::Origin3d {
                            x: square % 2 * wide,
                            y: square / 2 % 2 * wide,
                            z: square / 4,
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

    /// Whether a page is of no use any more, or no longer.
    fn is_idle(&self, which: u32, count: u32) -> bool {
        self.seen[which as usize].saturating_add(KEPT) < count
    }
    /// Where there is no room for all that is looked at, all of it is looked at as much more coarsely as that takes; and where there is, as
    /// much more finely again. Half as fine, a picture has a quarter of the pages.
    fn make_room(&mut self, count: u32) {
        let share = self.looked as f32 / self.squares.len() as f32;
        let tried = count.wrapping_sub(self.since) > TRIED;
        if self.heard > self.since && share > FULL && self.finer < COARSEST {
            self.crowded = true;
        } else if !(tried && (self.crowded || share < ROOMY && self.finer > FINEST)) {
            return;
        }
        let least = if self.crowded { 1.2 * GOOD } else { 0. };
        self.finer = (self.finer * (share.max(least) / GOOD).sqrt()).clamp(FINEST, COARSEST);
        self.since = count;
    }

    /// What this frame looks at is sent back, if one of those that carry it is here.
    pub(super) fn look(&mut self, encoder: &mut wgpu::CommandEncoder, count: u32) {
        let mut all = self.looks.iter_mut();
        let Some(own) = all.find(|own| own.state.load(Ordering::Acquire) == 0) else {
            return;
        };
        let asked = &self.wall.asked;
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
