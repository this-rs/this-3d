//! Finite trees of design questions for the common generator's scale descent.
//! The caller supplies alternatives, their relationships and remaining detail.
//! The generator owns search, proof replay, cuts and rollback. Geometry is
//! still the domain producer's responsibility after a choice has been made.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use this_inert_generator::descent::{Below, Limits, Question, Refusal, Scales, descend};

const MAX_BYTES: usize = 1 << 20;
const MAX_NODES: usize = 4096;
const MAX_DEPTH: usize = 16;
const MAX_RANKS: usize = 256;
const MAX_SAFE: u64 = (1 << 53) - 1;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    question: Node,
    #[serde(default)]
    options: Options,
}

#[derive(Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Options {
    seed: u64,
    each: u64,
    steps: u64,
    parts: usize,
    enough: u32,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            seed: 0,
            each: 250_000,
            steps: 2_000_000,
            parts: MAX_NODES,
            enough: 1,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Node {
    worth: Vec<u32>,
    #[serde(default)]
    apart: Vec<[u32; 2]>,
    #[serde(default)]
    needs: Vec<(u32, Vec<u32>)>,
    #[serde(default)]
    one_of: Vec<Vec<u32>>,
    #[serde(default)]
    children: Vec<Child>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Child {
    left: u32,
    because: Vec<u32>,
    question: Node,
}

impl Node {
    // Serde can also deserialize a struct from a positional array. Keep
    // records named on the wire, including children hidden by a cut.
    fn named(node: &Value, depth: usize) -> bool {
        if depth > MAX_DEPTH || !node.is_object() {
            return false;
        }
        match node.get("children") {
            None => true,
            Some(Value::Array(children)) => children
                .iter()
                .all(|c| Self::named(&c["question"], depth + 1)),
            _ => false,
        }
    }

    // Check *all* references before search, even below an inactive or cut
    // branch. The shape and u32 weights also bound reported sums below 2^53.
    fn valid(&self, count: &mut usize) -> bool {
        *count += 1;
        let rank = |i: &u32| (*i as usize) < self.worth.len();
        *count <= MAX_NODES
            && self.worth.len() <= MAX_RANKS
            && self.apart.iter().all(|[a, b]| a != b && rank(a) && rank(b))
            && self
                .needs
                .iter()
                .all(|(item, options)| rank(item) && options.iter().all(rank))
            && self.one_of.iter().flatten().all(rank)
            && self
                .children
                .iter()
                .all(|c| c.because.iter().all(rank) && c.question.valid(count))
    }
}

// Child indices stay stable even when a sibling is inactive, a finer
// question takes priority, or a rejected branch is replaced.
#[derive(Clone)]
struct Part<'a> {
    node: &'a Node,
    path: Vec<usize>,
}

#[derive(Serialize)]
struct Selection {
    path: Vec<usize>,
    taken: Vec<u32>,
}

struct Tree<'a> {
    root: &'a Node,
    selected: Vec<Selection>,
}

impl<'a> Scales for Tree<'a> {
    type Part = Part<'a>;

    fn question(&mut self, part: &Self::Part) -> Question {
        let q = part.node;
        Question {
            worth: q.worth.iter().map(|&w| i64::from(w)).collect(),
            apart: q.apart.clone(),
            needs: q.needs.clone(),
            one_of: q.one_of.clone(),
        }
    }

    fn settle(&mut self, part: &Self::Part, taken: &[u32]) -> Vec<Below<Self::Part>> {
        self.selected.push(Selection {
            path: part.path.clone(),
            taken: taken.to_vec(),
        });
        let mut next = Vec::new();
        for (index, child) in part.node.children.iter().enumerate() {
            if child.because.iter().all(|i| taken.binary_search(i).is_ok()) {
                let mut path = part.path.clone();
                path.push(index);
                next.push(Below {
                    part: Part {
                        node: &child.question,
                        path,
                    },
                    left: i64::from(child.left),
                    because: child.because.clone(),
                });
            }
        }
        next
    }

    fn unsettle(&mut self, part: &Self::Part, taken: &[u32]) {
        let last = self.selected.pop();
        debug_assert!(last.is_some_and(|s| s.path == part.path && s.taken == taken));
    }
}

fn solve(input: &[u8]) -> Result<Value, Refusal> {
    if input.len() > MAX_BYTES {
        return Err(Refusal::Invalid);
    }
    let data: Value = serde_json::from_slice(input).map_err(|_| Refusal::Invalid)?;
    if !Node::named(&data["question"], 0) || data.get("options").is_some_and(|o| !o.is_object()) {
        return Err(Refusal::Invalid);
    }
    let request: Request = serde_json::from_value(data).map_err(|_| Refusal::Invalid)?;
    let o = request.options;
    if o.seed > MAX_SAFE
        || o.each > 4_000_000
        || o.steps > 16_000_000
        || o.parts > 8192
        || !request.question.valid(&mut 0)
    {
        return Err(Refusal::Invalid);
    }
    let mut limits = Limits {
        seed: o.seed,
        steps: o.steps,
        parts: o.parts,
        enough: i64::from(o.enough),
        ..Limits::default()
    };
    limits.each.steps = o.each;
    let mut tree = Tree {
        root: &request.question,
        selected: Vec::new(),
    };
    // Only the children have a remaining-detail threshold. The root
    // is always asked unless a caller explicitly cuts the whole search.
    let top = Below {
        part: Part {
            node: tree.root,
            path: Vec::new(),
        },
        left: limits.enough.max(1),
        because: Vec::new(),
    };
    let report = descend(&mut tree, vec![top], limits).inspect_err(|_| {
        debug_assert!(tree.selected.is_empty());
    })?;
    let scales: Vec<_> = report
        .scales
        .into_iter()
        .map(|s| {
            json!({
                "parts": s.parts, "proved": s.proved, "taken": s.taken, "worth": s.worth,
                "most": s.most, "letBe": s.let_be, "letBeLeft": s.let_be_left,
                "cut": s.cut, "cutLeft": s.cut_left
            })
        })
        .collect();
    Ok(json!({
        "status": "ok", "parts": tree.selected, "scales": scales,
        "returned": report.returned, "steps": report.steps
    }))
}

/// Run the same checked descent for native callers and the web ABI. A refusal
/// carries no selections, proofs or counters from a partially settled tree.
pub fn descend_json(input: &[u8]) -> Value {
    solve(input).unwrap_or_else(|why| {
        let status = match why {
            Refusal::Invalid => "invalid",
            Refusal::Impossible => "impossible",
            Refusal::Unknown => "unknown",
            Refusal::Exhausted => "exhausted",
        };
        json!({"status":status,"parts":[],"scales":[],"returned":0,"steps":0})
    })
}

// One instance, one transaction at a time. The input buffer is replaced by
// the result. JS copies the bytes before any call can grow linear memory.
#[cfg(all(feature = "web", target_arch = "wasm32"))]
mod web {
    use super::*;
    use std::cell::RefCell;

    thread_local! {
        static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn descent_abi() -> u32 {
        1
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn descent_input(length: usize) -> *mut u8 {
        BUFFER.with_borrow_mut(|b| {
            b.clear();
            if length == 0 || length > MAX_BYTES {
                return std::ptr::null_mut();
            }
            b.resize(length, 0);
            b.as_mut_ptr()
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn descent_solve() -> usize {
        BUFFER.with_borrow_mut(|b| {
            *b = descend_json(b).to_string().into_bytes();
            b.len()
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn descent_output() -> *const u8 {
        BUFFER.with_borrow(|b| b.as_ptr())
    }
}
