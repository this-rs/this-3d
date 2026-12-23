//! Which cells of a partitioned world are resident around whoever moves, how
//! finely, under budgets of cells and of bytes: the twin of
//! `web/support/cell-residency.js`, rule by rule. It decides; whoever holds it
//! reads the files (`Pumped::asked`) and steps the world between `due` and
//! `publish`, which is all that a refusal needs.
use super::{Error, invalid};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

pub type Cell = [i32; 2];
/// Of main memory, of graphics memory.
pub type Bytes = [u64; 2];
/// The revision of a cell and its level of detail.
type Version = (u32, usize);
const MAX_LEVELS: usize = 8;

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct MaxBytes {
    ram: Option<u64>,
    gpu: Option<u64>,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile {
    load_radius: Option<i32>,
    levels: Option<Vec<i32>>,
    keep_radius: Option<i32>,
    max_resident: usize,
    max_loading: Option<usize>,
    max_replacing: Option<usize>,
    pub max_publishing: Option<usize>,
    max_retiring: Option<usize>,
    #[serde(default)]
    max_bytes: MaxBytes,
}

impl Profile {
    pub fn is_levelled(&self) -> bool {
        self.levels.is_some()
    }
}

struct Held<R> {
    version: Version,
    bytes: Bytes,
    /// Came, and found no room.
    short: bool,
    resource: R,
}
struct Loading {
    token: u64,
    version: Version,
    bytes: Bytes,
}
struct Row<R> {
    revision: u32,
    distance: i32,
    want: usize,
    finest: usize,
    planned: bool,
    evict: bool,
    withdrawn: bool,
    failed: Option<Version>,
    /// Of this revision, by level, once it has been here.
    weighs: [Option<Bytes>; MAX_LEVELS],
    resident: Option<Held<R>>,
    loading: Option<Loading>,
    ready: Option<Held<R>>,
}
impl<R> Default for Row<R> {
    fn default() -> Self {
        Self {
            revision: 0,
            distance: 0,
            want: 0,
            finest: 0,
            planned: false,
            evict: false,
            withdrawn: false,
            failed: None,
            weighs: [None; MAX_LEVELS],
            resident: None,
            loading: None,
            ready: None,
        }
    }
}
impl<R> Row<R> {
    /// What a version adds to what is published: all of it, or what it is bigger by.
    fn growth(&self, bytes: Bytes) -> Bytes {
        let there = self.resident.as_ref().map_or([0; 2], |held| held.bytes);
        std::array::from_fn(|k| bytes[k].saturating_sub(there[k]))
    }
    /// A cell that shows nothing takes what comes; one that shows something is
    /// only replaced by what is wanted now.
    fn suits(&self, (revision, level): Version) -> bool {
        revision == self.revision && (self.resident.is_none() || level == self.want)
    }
}

/// A file to read. Its answer goes to `arrive` under the same token.
#[derive(Clone, Copy)]
pub struct Request {
    pub token: u64,
    pub cell: Cell,
    pub revision: u32,
    pub level: usize,
}
pub struct Failure {
    pub cell: Cell,
    pub revision: u32,
    pub reason: String,
}
/// What one tick publishes.
pub struct Due {
    pub added: Vec<Cell>,
    pub removed: Vec<Cell>,
}
#[derive(Default)]
pub struct Told {
    pub added: Vec<(Cell, u32, usize)>,
    pub removed: Vec<Cell>,
    pub failed: Vec<Failure>,
}

pub struct Residency<R> {
    cell_size: f64,
    radii: Vec<i32>,
    load: i32,
    keep: i32,
    most: usize,
    max_loading: usize,
    max_replacing: usize,
    max_retiring: Option<usize>,
    limits: [Option<u64>; 2],
    cells: BTreeMap<Cell, Row<R>>,
    residents: Vec<Cell>,
    loadings: Vec<Cell>,
    readies: Vec<Cell>,
    wanted: Vec<Cell>,
    failures: Vec<Failure>,
    foci: Vec<Cell>,
    seen: Vec<Bytes>,
    resident: Bytes,
    token: u64,
    moved: bool,
    stale: bool,
}

/// As the web rounds: a half goes up.
fn rounded(v: f64) -> i32 {
    (v + 0.5).floor() as i32
}
fn forget(set: &mut Vec<Cell>, cell: Cell) {
    set.retain(|other| *other != cell);
}

impl<R> Residency<R> {
    pub fn new(profile: &Profile, cell_size: f64) -> Result<Self, Error> {
        let bad = || invalid("Invalid native cell stream");
        let radii = match (&profile.levels, profile.load_radius) {
            (Some(levels), None) => levels.clone(),
            (None, Some(radius)) => vec![radius],
            _ => return Err(bad()),
        };
        let load = *radii.last().ok_or_else(bad)?;
        let keep = profile.keep_radius.unwrap_or(load + 1);
        let count = |given: Option<usize>, or: usize| given.unwrap_or(or);
        let (max_loading, max_replacing) = (
            count(profile.max_loading, 4),
            count(profile.max_replacing, 1),
        );
        let grows = radii.windows(2).all(|pair| pair[0] < pair[1]);
        if radii.len() > MAX_LEVELS
            || !grows
            || radii[0] < 0
            || load > 24
            || !(load..=32).contains(&keep)
            || !((2 * load as usize + 1).pow(2)..=4096).contains(&profile.max_resident)
            || !(1..=64).contains(&max_loading)
            || !(1..=64).contains(&max_replacing)
            || !(cell_size > 0. && cell_size <= 1e6)
            || profile.max_publishing == Some(0)
            || profile.max_retiring == Some(0)
        {
            return Err(bad());
        }
        Ok(Self {
            cell_size,
            load,
            keep,
            most: profile.max_resident,
            max_loading,
            max_replacing,
            max_retiring: profile.max_retiring,
            limits: [profile.max_bytes.ram, profile.max_bytes.gpu],
            cells: BTreeMap::new(),
            residents: Vec::new(),
            loadings: Vec::new(),
            readies: Vec::new(),
            wanted: Vec::new(),
            failures: Vec::new(),
            foci: vec![[0; 2]],
            seen: vec![[0; 2]; radii.len()],
            radii,
            resident: [0; 2],
            token: 0,
            moved: true,
            stale: true,
        })
    }
    fn limited(&self) -> bool {
        self.limits.iter().any(Option::is_some)
    }
    fn distance(&self, cell: Cell) -> i32 {
        let away = |focus: &Cell| (cell[0] - focus[0]).abs().max((cell[1] - focus[1]).abs());
        self.foci.iter().map(away).min().unwrap_or(i32::MAX)
    }
    /// Nearest first, then by column and row.
    fn order(&self, cell: Cell) -> (i32, Cell) {
        (self.cells[&cell].distance, cell)
    }
    pub fn focus(&mut self, points: &[[f64; 2]]) {
        let next: Vec<Cell> = points
            .iter()
            .map(|p| p.map(|v| rounded(v / self.cell_size)))
            .collect();
        if next != self.foci {
            self.foci = next;
            self.moved = true;
            self.stale = true;
        }
    }
    /// Its source has changed: it is read again, and replaces what is there.
    pub fn invalidate(&mut self, cell: Cell, dropped: &mut Vec<u64>) {
        let distance = self.distance(cell);
        let row = self.cells.entry(cell).or_default();
        row.revision += 1;
        row.distance = distance;
        row.failed = None;
        row.weighs = [None; MAX_LEVELS];
        self.cancel(cell, dropped);
        self.stale = true;
    }
    fn cancel(&mut self, cell: Cell, dropped: &mut Vec<u64>) {
        let Some(row) = self.cells.get_mut(&cell) else {
            return;
        };
        if let Some(loading) = row.loading.take() {
            dropped.push(loading.token);
            forget(&mut self.loadings, cell);
            self.stale = true;
        }
        if row.ready.take().is_some() {
            forget(&mut self.readies, cell);
            self.stale = true;
        }
    }
    fn drop_resident(&mut self, cell: Cell) {
        let Some(row) = self.cells.get_mut(&cell) else {
            return;
        };
        if let Some(held) = row.resident.take() {
            row.evict = false;
            for (total, bytes) in self.resident.iter_mut().zip(held.bytes) {
                *total -= bytes;
            }
            forget(&mut self.residents, cell);
            self.stale = true;
        }
    }
    /// How finely a cell is wanted. Nearer, it is wanted finer at once; farther,
    /// coarser only past the margin that keeps cells.
    fn level_for(&self, row: &Row<R>) -> usize {
        let now = row.resident.as_ref().map(|held| held.version.1);
        let finest = self.radii.iter().position(|r| row.distance <= *r);
        match (finest, now) {
            (None, now) => now.unwrap_or(self.radii.len() - 1),
            (Some(finest), None) => finest,
            (Some(finest), Some(now)) => {
                let margin = self.keep - self.load;
                if finest <= now || row.distance > self.radii[now] + margin {
                    finest
                } else {
                    now
                }
            }
        }
    }
    /// What a version of a cell takes: what it took when it was here, or as much
    /// as the biggest seen of its level.
    fn expected(&self, row: &Row<R>, level: usize) -> Bytes {
        row.weighs[level].unwrap_or(self.seen[level])
    }
    fn survey(&mut self, dropped: &mut Vec<u64>) {
        let mut around = BTreeSet::new();
        for [fi, fj] in self.foci.clone() {
            for i in fi - self.load..=fi + self.load {
                for j in fj - self.load..=fj + self.load {
                    around.insert([i, j]);
                    self.cells.entry([i, j]).or_default();
                }
            }
        }
        for cell in self.cells.keys().copied().collect::<Vec<_>>() {
            let distance = self.distance(cell);
            let row = self.cells.get_mut(&cell).expect("a cell that is listed");
            row.distance = distance;
            if distance <= self.keep {
                continue;
            }
            self.cancel(cell, dropped);
            let row = self.cells.get_mut(&cell).expect("a cell that is listed");
            if row.resident.is_none() {
                row.failed = None;
                if row.revision == 0 {
                    self.cells.remove(&cell);
                }
            }
        }
        let mut wanted: Vec<Cell> = around.into_iter().collect();
        wanted.sort_by_key(|cell| self.order(*cell));
        self.wanted = wanted;
        self.moved = false;
    }
    /// Who has a place, and how fine: everything that is asked for at its
    /// coarsest, nearest first, while it fits; then each as fine as it is near,
    /// nearest first again, with the memory that is left.
    fn plan(&mut self) {
        let held = [&self.residents, &self.loadings, &self.readies];
        for cell in held.into_iter().flatten().copied().collect::<Vec<_>>() {
            let row = &self.cells[&cell];
            let now = row.resident.as_ref().map(|held| held.version.1);
            let want = now.unwrap_or_else(|| self.level_for(row));
            let row = self.cells.get_mut(&cell).expect("a cell that is held");
            row.planned = false;
            row.evict = row.withdrawn;
            row.want = want;
        }
        let (coarsest, limited) = (self.radii.len() - 1, self.limited());
        let limits = self.limits;
        let mut room = limits.map(|most| most.unwrap_or(0) as i64);
        let mut take = |need: [i64; 2]| {
            let fits = (0..2).all(|k| limits[k].is_none() || need[k] <= 0 || need[k] <= room[k]);
            if fits {
                for k in 0..2 {
                    room[k] -= need[k];
                }
            }
            fits
        };
        let signed = |bytes: Bytes| bytes.map(|v| v as i64);
        let mut places = self.most;
        for cell in self.wanted.clone() {
            let row = &self.cells[&cell];
            let (wish, least) = (self.level_for(row), self.expected(row, coarsest));
            let now = row.resident.as_ref().map(|held| held.version.1);
            let row = self.cells.get_mut(&cell).expect("a cell that is wanted");
            (row.want, row.planned) = (wish, false);
            if places == 0 {
                continue;
            }
            if limited {
                if !take(signed(least)) {
                    row.want = now.unwrap_or(wish);
                    continue;
                }
                (row.finest, row.want) = (wish, coarsest);
            }
            row.planned = true;
            places -= 1;
        }
        if !limited {
            return;
        }
        for cell in self.wanted.clone() {
            let row = &self.cells[&cell];
            if !row.planned {
                continue;
            }
            let least = signed(self.expected(row, coarsest));
            let level = (row.finest..coarsest).find(|level| {
                let bytes = signed(self.expected(row, *level));
                take(std::array::from_fn(|k| bytes[k] - least[k]))
            });
            if let Some(level) = level {
                self.cells
                    .get_mut(&cell)
                    .expect("a cell that is wanted")
                    .want = level;
            }
        }
    }
    /// Give up what left the keep radius and ask for what the budgets allow,
    /// nearest first. The tokens of what was given up go to `dropped`.
    pub fn pump(&mut self, dropped: &mut Vec<u64>) -> Vec<Request> {
        let mut asked = Vec::new();
        if !self.stale {
            return asked;
        }
        if self.moved {
            self.survey(dropped);
        }
        self.plan();
        for cell in [&self.loadings[..], &self.readies].concat() {
            let row = &self.cells[&cell];
            let version = match (&row.loading, &row.ready) {
                (Some(loading), _) => loading.version,
                (None, Some(ready)) => ready.version,
                _ => continue,
            };
            // Came, found no room, and has no place in the plan: another may be
            // waiting for it to leave.
            let useless = !row.planned && row.ready.as_ref().is_some_and(|ready| ready.short);
            if !row.suits(version) || useless {
                self.cancel(cell, dropped);
            }
        }
        // Cells that hold anything at all; new cells being prepared; resident cells
        // whose next version is being prepared or waits for its commit; and the
        // memory that is left once all of them are published.
        let limits = self.limits;
        let mut free: [i64; 2] =
            std::array::from_fn(|k| limits[k].unwrap_or(0) as i64 - self.resident[k] as i64);
        let take = |free: &mut [i64; 2], need: Bytes| {
            for k in 0..2 {
                free[k] -= need[k] as i64;
            }
        };
        let (mut occupied, mut arriving, mut replacing) = (self.residents.len(), 0, 0);
        for cell in &self.loadings {
            let row = &self.cells[cell];
            if let Some(loading) = &row.loading {
                take(&mut free, row.growth(loading.bytes));
            }
            if row.resident.is_some() {
                replacing += 1;
            } else {
                occupied += 1;
                arriving += 1;
            }
        }
        for cell in &self.readies {
            let row = &self.cells[cell];
            if let Some(ready) = &row.ready {
                take(&mut free, row.growth(ready.bytes));
            }
            if row.resident.is_some() {
                replacing += 1;
            } else {
                occupied += 1;
            }
        }
        let mut crowd = Vec::new();
        for cell in self.wanted.clone() {
            let row = &self.cells[&cell];
            if row.ready.as_ref().is_some_and(|ready| ready.short) {
                crowd.push((cell, [0; 2], 0));
                continue;
            }
            let version = (row.revision, row.want);
            let current = row
                .resident
                .as_ref()
                .is_some_and(|held| held.version == version);
            if current
                || row.loading.is_some()
                || row.ready.is_some()
                || row.withdrawn
                || row.failed == Some(version)
                || !row.planned
            {
                continue;
            }
            let bytes = if self.limited() {
                self.expected(row, row.want)
            } else {
                [0; 2]
            };
            let (need, there) = (row.growth(bytes), row.resident.is_some());
            let no_slot = if there {
                replacing >= self.max_replacing
            } else {
                arriving >= self.max_loading
            };
            let no_place = !there && occupied >= self.most;
            let no_memory =
                (0..2).any(|k| limits[k].is_some() && need[k] > 0 && need[k] as i64 > free[k]);
            if no_slot || no_place || no_memory {
                if no_place || no_memory {
                    crowd.push((cell, need, usize::from(no_place)));
                }
                continue;
            }
            self.token += 1;
            let token = self.token;
            let row = self.cells.get_mut(&cell).expect("a cell that is wanted");
            row.failed = None;
            row.loading = Some(Loading {
                token,
                version,
                bytes,
            });
            self.loadings.push(cell);
            asked.push(Request {
                token,
                cell,
                revision: version.0,
                level: version.1,
            });
            take(&mut free, need);
            if there {
                replacing += 1;
            } else {
                occupied += 1;
                arriving += 1;
            }
        }
        if !crowd.is_empty() {
            self.make_room(crowd, free, occupied, dropped);
        }
        self.stale = false;
        asked
    }
    /// No room: at the next commit, cells that have no place in the plan leave,
    /// the farthest first.
    fn make_room(
        &mut self,
        crowd: Vec<(Cell, Bytes, usize)>,
        mut free: [i64; 2],
        occupied: usize,
        dropped: &mut Vec<u64>,
    ) {
        let limits = self.limits;
        let mut places = self.most as i64 - occupied as i64;
        let spare = |cell: &&Cell| !self.cells[*cell].planned;
        let mut leaving: Vec<Cell> = self
            .residents
            .iter()
            .filter(spare)
            .filter(|cell| !self.cells[*cell].evict)
            .copied()
            .collect();
        // Taken from the end: the farthest.
        leaving.sort_by_key(|cell| self.order(*cell));
        let coming = self.loadings.iter().chain(&self.readies);
        let mut behind: Vec<Bytes> = coming
            .filter(spare)
            .map(|cell| &self.cells[cell])
            .filter(|row| row.resident.is_none())
            .filter_map(|row| match (&row.loading, &row.ready) {
                (Some(loading), _) => Some(loading.bytes),
                (None, ready) => ready.as_ref().map(|held| held.bytes),
            })
            .collect();
        behind.reverse();
        for (cell, need, place) in crowd {
            let lacks = |places: i64, free: [i64; 2]| {
                places < place as i64
                    || (0..2).any(|k| limits[k].is_some() && free[k] < need[k] as i64)
            };
            let gain = |places: &mut i64, free: &mut [i64; 2], bytes: Bytes| {
                *places += 1;
                for k in 0..2 {
                    free[k] += bytes[k] as i64;
                }
            };
            while lacks(places, free)
                && let Some(victim) = leaving.pop()
            {
                let row = self.cells.get_mut(&victim).expect("a cell that is held");
                row.evict = true;
                if let Some(held) = &row.resident {
                    gain(&mut places, &mut free, held.bytes);
                }
            }
            // What is on its way for the others will leave as well, once it is here.
            while lacks(places, free)
                && let Some(bytes) = behind.pop()
            {
                gain(&mut places, &mut free, bytes);
            }
            if lacks(places, free) {
                if self.cells[&cell].ready.is_some() {
                    self.cancel(cell, dropped);
                }
                continue;
            }
            places -= place as i64;
            for k in 0..2 {
                free[k] -= need[k] as i64;
            }
        }
    }
    fn report(&mut self, cell: Cell, failed: Version, reason: String) {
        if let Some(row) = self.cells.get_mut(&cell) {
            row.failed = Some(failed);
        }
        let revision = failed.0;
        self.failures.push(Failure {
            cell,
            revision,
            reason,
        });
        self.stale = true;
    }
    /// The answer to a request. One that was given up is not installed.
    pub fn arrive(&mut self, request: Request, answer: Result<(R, Bytes), String>) {
        let (cell, version) = (request.cell, (request.revision, request.level));
        let Some(row) = self.cells.get_mut(&cell) else {
            return;
        };
        if row.loading.as_ref().map(|loading| loading.token) != Some(request.token) {
            return;
        }
        row.loading = None;
        forget(&mut self.loadings, cell);
        self.stale = true;
        let over = |bytes: Bytes| {
            let past = |k: usize| self.limits[k].filter(|most| bytes[k] > *most);
            (0..2).find_map(|k| past(k).map(|most| (["ram", "gpu"][k], bytes[k], most)))
        };
        let (resource, bytes) = match answer {
            Ok((resource, bytes)) => match over(bytes) {
                None => (resource, bytes),
                Some((kind, bytes, most)) => {
                    let why = format!(
                        "the cell takes {bytes} bytes of {kind} and all of them may take {most}"
                    );
                    return self.report(cell, version, why);
                }
            },
            Err(why) => return self.report(cell, version, why),
        };
        for (most, now) in self.seen[version.1].iter_mut().zip(bytes) {
            *most = now.max(*most);
        }
        row.weighs[version.1] = Some(bytes);
        row.ready = Some(Held {
            version,
            bytes,
            short: false,
            resource,
        });
        self.readies.push(cell);
    }
    /// What the next tick would publish, with so many births and removals to give.
    pub fn due(&mut self, publish: usize, retire: Option<usize>) -> Due {
        let retire = retire.or(self.max_retiring).unwrap_or(usize::MAX);
        let mut leaving = Vec::new();
        for cell in &self.residents {
            let distance = self.distance(*cell);
            let row = self.cells.get_mut(cell).expect("a cell that is resident");
            row.distance = distance;
            if distance > self.keep || row.evict {
                leaving.push(*cell);
            }
        }
        // The farthest go first, the nearest come first, as many as one tick takes.
        if leaving.len() > retire {
            leaving.sort_by_key(|cell| std::cmp::Reverse(self.order(*cell)));
            leaving.truncate(retire);
        }
        let limits = self.limits;
        let there = |row: &Row<R>, k: usize| {
            let held = row.resident.as_ref();
            held.map_or(0, |held| held.bytes[k] as i64)
        };
        let mut room: [i64; 2] = std::array::from_fn(|k| {
            let gone: i64 = leaving.iter().map(|cell| there(&self.cells[cell], k)).sum();
            limits[k].unwrap_or(0) as i64 - self.resident[k] as i64 + gone
        });
        let more = |row: &Row<R>, gone: bool| -> [i64; 2] {
            std::array::from_fn(|k| {
                let ready = row.ready.as_ref().map_or(0, |ready| ready.bytes[k] as i64);
                ready - if gone { 0 } else { there(row, k) }
            })
        };
        let mut waiting = Vec::new();
        for cell in &self.readies {
            let distance = self.distance(*cell);
            let row = self.cells.get_mut(cell).expect("a cell that is ready");
            row.distance = distance;
            let ready = row.ready.as_ref().map(|ready| ready.version.0);
            if distance <= self.keep && ready == Some(row.revision) {
                let need = more(row, leaving.contains(cell));
                let grows = (0..2).any(|k| limits[k].is_some() && need[k] > 0);
                waiting.push((grows, distance, *cell, need));
            }
        }
        waiting.sort_by_key(|(grows, distance, cell, _)| (*grows, *distance, *cell));
        let mut added = Vec::new();
        for (_, _, cell, need) in waiting {
            if added.len() >= publish {
                break;
            }
            // What is published never takes more memory than is allowed.
            if (0..2).any(|k| limits[k].is_some() && need[k] > 0 && need[k] > room[k]) {
                let row = self.cells.get_mut(&cell).expect("a cell that is ready");
                if let Some(ready) = &mut row.ready {
                    ready.short = true;
                }
                self.stale = true;
                continue;
            }
            for k in 0..2 {
                room[k] -= need[k];
            }
            added.push(cell);
        }
        added.sort();
        leaving.sort();
        // A cell that leaves while its next version arrives is replaced by it.
        leaving.retain(|cell| !added.contains(cell));
        Due {
            added,
            removed: leaving,
        }
    }
    /// What is there of a cell, and what comes in its place.
    pub fn versions(&mut self, cell: Cell) -> (Option<&R>, Option<&mut R>) {
        let Some(row) = self.cells.get_mut(&cell) else {
            return (None, None);
        };
        (
            row.resident.as_ref().map(|held| &held.resource),
            row.ready.as_mut().map(|held| &mut held.resource),
        )
    }
    /// The world has taken it: it is so.
    pub fn publish(&mut self, due: Due) -> Told {
        let mut told = Told {
            failed: std::mem::take(&mut self.failures),
            ..Told::default()
        };
        for cell in due.removed {
            self.drop_resident(cell);
            if let Some(row) = self.cells.get_mut(&cell) {
                row.withdrawn = false;
            }
            told.removed.push(cell);
        }
        for cell in due.added {
            self.drop_resident(cell);
            let row = self.cells.get_mut(&cell).expect("a cell that is ready");
            let Some(held) = row.ready.take() else {
                continue;
            };
            told.added.push((cell, held.version.0, held.version.1));
            for (total, bytes) in self.resident.iter_mut().zip(held.bytes) {
                *total += bytes;
            }
            row.resident = Some(held);
            forget(&mut self.readies, cell);
            self.residents.push(cell);
            self.stale = true;
        }
        // A candidate that is no longer wanted is released, never published.
        for cell in self.readies.clone() {
            let (far, row) = (self.distance(cell) > self.keep, &self.cells[&cell]);
            let ready = row.ready.as_ref().map(|ready| ready.version.0);
            if far || ready != Some(row.revision) {
                self.cancel(cell, &mut Vec::new());
            }
        }
        told
    }
}
