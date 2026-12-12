//! Allocating test harness adapter only; never part of the producer.
use super::{phase_ledger as cert, phase_producer::*};
pub struct Owned {
    pub arcs: Vec<Arc>,
    pub head: Vec<u32>,
    pub prev: Vec<u32>,
    pub heap: Vec<u32>,
    pub position: Vec<u32>,
    pub dist: Vec<i64>,
    pub potential: Vec<i64>,
    pub settled: Vec<u8>,
    pub k: Vec<u64>,
    pub h: Vec<u64>,
    pub demand: Vec<u64>,
    pub source: Vec<u32>,
    pub phi: Vec<f64>,
    pub q: Vec<f64>,
    pub theta: Vec<f64>,
    pub face_arc: Vec<u32>,
    pub outer: Vec<f64>,
    pub faces: Vec<cert::Face>,
    pub rows: Vec<cert::Row>,
    pub staged: Vec<f64>,
}
impl Owned {
    pub fn new(n: usize) -> Self {
        Self {
            arcs: vec![Arc::default(); 10 * n],
            head: vec![0; n + 2],
            prev: vec![0; n + 2],
            heap: vec![0; n + 2],
            position: vec![0; n + 2],
            dist: vec![0; n + 2],
            potential: vec![0; n + 2],
            settled: vec![0; n + 2],
            k: vec![0; n],
            h: vec![0; n],
            demand: vec![0; n],
            source: vec![0; n],
            phi: vec![0.; 3 * n],
            q: vec![0.; 3 * n],
            theta: vec![0.; 3 * n],
            face_arc: vec![0; 3 * n],
            outer: vec![0.; n],
            faces: vec![cert::Face::default(); 3 * n],
            rows: vec![cert::Row::default(); n],
            staged: vec![0.; n],
        }
    }
    pub fn workspace(&mut self) -> Workspace<'_> {
        Workspace {
            arcs: &mut self.arcs,
            head: &mut self.head,
            prev: &mut self.prev,
            heap: &mut self.heap,
            position: &mut self.position,
            dist: &mut self.dist,
            potential: &mut self.potential,
            settled: &mut self.settled,
            k: &mut self.k,
            h: &mut self.h,
            demand: &mut self.demand,
            source: &mut self.source,
            phi: &mut self.phi,
            q: &mut self.q,
            theta: &mut self.theta,
            face_arc: &mut self.face_arc,
            outer: &mut self.outer,
            certificate: cert::Scratch {
                faces: &mut self.faces,
                rows: &mut self.rows,
                staged: &mut self.staged,
            },
        }
    }
    pub fn truncate(&mut self, kind: usize) {
        match kind {
            1 => {
                self.arcs.pop();
            }
            2 => {
                self.head.pop();
            }
            3 => {
                self.prev.pop();
            }
            4 => {
                self.heap.pop();
            }
            5 => {
                self.position.pop();
            }
            6 => {
                self.dist.pop();
            }
            7 => {
                self.potential.pop();
            }
            8 => {
                self.settled.pop();
            }
            9 => {
                self.k.pop();
            }
            10 => {
                self.h.pop();
            }
            11 => {
                self.demand.pop();
            }
            12 => {
                self.source.pop();
            }
            13 => {
                self.phi.pop();
            }
            14 => {
                self.q.pop();
            }
            15 => {
                self.theta.pop();
            }
            16 => {
                self.face_arc.pop();
            }
            17 => {
                self.outer.pop();
            }
            18 => {
                self.faces.pop();
            }
            19 => {
                self.rows.pop();
            }
            20 => {
                self.staged.pop();
            }
            _ => {}
        }
    }
}
