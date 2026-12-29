//! Which of many places are taken, when each needs room: the most that can be, and the best. A question for the solver, asked of one window of the surface after another, each knowing what
//! its neighbours took.

use glam::Vec3;
use std::collections::HashMap;
use this_inert_generator::cdcl_open::Budget;
use this_inert_generator::descent::{Below, Descended, Limits, Question, Refusal, Scales, descend};

/// What of one place is worth in the question.
const PARTS: f32 = 1000.0;

/// What was taken, by rank, and what it took to find it.
pub struct Strewn {
    pub taken: Vec<usize>,
    pub told: Descended,
}

struct Rooms<'a> {
    places: &'a [Vec3],
    worth: &'a [f32],
    room: &'a [f32],
    /// Who is in each window, and those in it that can still be, as they were last asked.
    windows: Vec<Vec<usize>>,
    asked: Vec<usize>,
    taken: Vec<usize>,
}

impl Rooms<'_> {
    fn clash(&self, a: usize, b: usize) -> bool {
        self.places[a].distance(self.places[b]) < 0.5 * (self.room[a] + self.room[b])
    }
}

impl Scales for Rooms<'_> {
    type Part = usize;
    fn question(&mut self, w: &usize) -> Question {
        self.asked = self.windows[*w]
            .iter()
            .copied()
            .filter(|a| !self.taken.iter().any(|b| self.clash(*a, *b)))
            .collect();
        let l = &self.asked;
        let mut q = Question {
            worth: l.iter().map(|a| (self.worth[*a] * PARTS) as i64).collect(),
            ..Question::default()
        };
        for b in 0..l.len() {
            for a in 0..b {
                if self.clash(l[a], l[b]) {
                    q.apart.push([a as u32, b as u32]);
                }
            }
        }
        q
    }
    fn settle(&mut self, _: &usize, taken: &[u32]) -> Vec<Below<usize>> {
        self.taken
            .extend(taken.iter().map(|k| self.asked[*k as usize]));
        Vec::new()
    }
    fn unsettle(&mut self, _: &usize, taken: &[u32]) {
        self.taken.truncate(self.taken.len() - taken.len());
    }
}

/// The places that are taken. `worth`: how much each is wanted (0: not at all); `room`: how far apart two like it stand (metres).
pub fn strew(places: &[Vec3], worth: &[f32], room: &[f32], seed: u64) -> Result<Strewn, Refusal> {
    let wide = 4.5 * room.iter().copied().fold(1e-6, f32::max);
    let mut by: HashMap<[i32; 3], Vec<usize>> = HashMap::new();
    for (i, p) in places.iter().enumerate().filter(|(i, _)| worth[*i] > 0.0) {
        by.entry((*p / wide).floor().as_ivec3().to_array())
            .or_default()
            .push(i);
    }
    let mut keys: Vec<[i32; 3]> = by.keys().copied().collect();
    keys.sort_unstable();
    let windows: Vec<Vec<usize>> = keys.iter().map(|k| by[k].clone()).collect();
    let tops = windows
        .iter()
        .enumerate()
        .map(|(k, w)| Below {
            part: k,
            left: w.iter().map(|i| (worth[*i] * PARTS) as i64).sum(),
            because: Vec::new(),
        })
        .collect();
    let mut rooms = Rooms {
        places,
        worth,
        room,
        windows,
        asked: Vec::new(),
        taken: Vec::new(),
    };
    let told = descend(
        &mut rooms,
        tops,
        Limits {
            seed,
            each: Budget {
                conflicts: 4_000,
                decisions: 100_000,
                propagations: 4_000_000,
                steps: 40_000_000,
            },
            ..Limits::default()
        },
    )?;
    rooms.taken.sort_unstable();
    Ok(Strewn {
        taken: rooms.taken,
        told,
    })
}
