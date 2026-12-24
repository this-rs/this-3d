//! What an edit that is refused has cost by then: a request, a subdivision or a shape beyond the budget is turned away before
//! the memory that it would take is asked for, and nothing of it is handed back.
use serde_json::{Value, json};
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use this_3d_mesh_edit::{Error, Face, Limits, Mesh, subdivide, subdivide_loop, wire};

/// The bytes that are held now, and the most that were since it was last asked.
struct Counted;
static HELD: AtomicUsize = AtomicUsize::new(0);
static MOST: AtomicUsize = AtomicUsize::new(0);
unsafe impl GlobalAlloc for Counted {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        MOST.fetch_max(
            HELD.fetch_add(layout.size(), Relaxed) + layout.size(),
            Relaxed,
        );
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, at: *mut u8, layout: Layout) {
        HELD.fetch_sub(layout.size(), Relaxed);
        unsafe { System.dealloc(at, layout) }
    }
}
#[global_allocator]
static MEMORY: Counted = Counted;

/// What `work` returns, and the most memory that it held beyond what there was.
fn spent<T>(work: impl FnOnce() -> T) -> (T, usize) {
    let before = HELD.load(Relaxed);
    MOST.store(before, Relaxed);
    let made = work();
    (made, MOST.load(Relaxed) - before)
}

/// A square of `n` by `n` cells, two triangles each.
fn sheet(n: u32) -> Mesh {
    let at = |x: u32, z: u32| z * (n + 1) + x;
    let positions = (0..=n).flat_map(|z| (0..=n).map(move |x| [f64::from(x), 0., f64::from(z)]));
    let cells = (0..n).flat_map(|z| (0..n).map(move |x| (x, z)));
    let face = |vertices| Face {
        vertices,
        uv: None,
        material: None,
    };
    Mesh {
        positions: positions.collect(),
        faces: cells
            .flat_map(|(x, z)| {
                let [a, b, c, d] = [at(x, z), at(x + 1, z), at(x, z + 1), at(x + 1, z + 1)];
                [face([a, c, b]), face([b, c, d])]
            })
            .collect(),
    }
}

// One test: the allocator counts for the whole process, and two of them at a time would count one another.
#[test]
fn what_is_beyond_the_budget_is_refused_before_its_memory_is_asked_for() {
    let mesh = sheet(40);
    assert_eq!(mesh.faces.len(), 3200);
    let budget = Limits {
        max_vertices: 240_000,
        max_faces: 240_000,
    };

    // 204,800 triangles are made; 819,200 are not, and cost no more than reading the 3,200 that were given.
    let (fine, made) = spent(|| subdivide(&mesh, 3, budget).unwrap());
    assert_eq!(fine.faces.len(), 204_800);
    drop(fine);
    let (_, read) = spent(|| subdivide(&mesh, 0, budget).unwrap());
    for levels in [4, 8, 9, u32::MAX] {
        let (answer, cost) = spent(|| subdivide(&mesh, levels, budget).err());
        assert_eq!(answer, Some(Error::Budget), "{levels} levels");
        assert!(
            cost <= read,
            "{levels} levels refused for {cost} bytes, {read} to read"
        );
        let (answer, cost) = spent(|| subdivide_loop(&mesh, levels, &[], budget).err());
        assert_eq!(answer, Some(Error::Budget), "{levels} smoothed levels");
        assert!(cost <= read, "{levels} smoothed: {cost}, {read} to read");
    }
    assert!(
        made > 40 * read,
        "{made} bytes for what is made, {read} to read"
    );

    // The same by the interface that a page and a tool talk to.
    let run = |request: &Value| {
        let bytes = serde_json::to_vec(request).unwrap();
        let (answer, cost) = spent(|| wire::edit_mesh_json(&bytes));
        (answer.map(|_| ()), cost)
    };
    let ball = |segments: u64, more: Value| {
        let mut ops = vec![json!({"op": "sphere", "segments": segments, "rings": segments / 2})];
        ops.extend(more.as_array().unwrap().iter().cloned());
        json!({"version": 1, "operation": {"kind": "apply_stack", "ops": ops}})
    };
    let (answer, made) = run(&ball(
        96,
        json!([{"op": "triangulate"}, {"op": "subdivide", "levels": 2}]),
    ));
    answer.unwrap();
    // The ball itself has to be made before its cuts are counted: that is all.
    for (what, request, most) in [
        (
            "a ball of a billion facets",
            ball(1_000_000_000, json!([])),
            4096,
        ),
        (
            "a cut too many",
            ball(
                96,
                json!([{"op": "triangulate"}, {"op": "subdivide", "levels": 5}]),
            ),
            made / 50,
        ),
        (
            "a limit of the host",
            json!({"version": 1, "limits": {"max_vertices": 100, "max_faces": 100}, "operation": {"kind": "apply_stack", "ops": [{"op": "sphere", "segments": 512, "rings": 256}]}}),
            4096,
        ),
    ] {
        let (answer, cost) = run(&request);
        assert!(answer.is_err(), "{what}");
        assert!(
            cost < most,
            "{what}: refused for {cost} bytes, {made} for what is made"
        );
    }
    // Numbers that are none, and text that is too long, are refused as they are read.
    let endless = br#"{"version":1,"mesh":{"positions":[[0,0,0],[1e999,0,0],[0,0,1]],"faces":[{"vertices":[0,1,2]}]},"operation":{"kind":"subdivide","levels":8}}"#;
    let (answer, cost) = spent(|| wire::edit_mesh_json(endless));
    assert!(
        answer.is_err() && cost < 16_384,
        "{cost} bytes for a number without end"
    );
    let long = vec![b' '; wire::MAX_REQUEST_BYTES + 1];
    let (answer, cost) = spent(|| wire::edit_mesh_json(&long));
    assert!(
        answer.is_err() && cost < 1024,
        "{cost} bytes for a request that is too long"
    );
}
