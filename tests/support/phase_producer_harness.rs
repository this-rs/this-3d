//! Trusted packet harness, separate from the allocation-free producer.
mod phase_ledger;
mod phase_producer;
mod producer_storage;
use phase_producer::*;
use producer_storage::Owned;
fn take<'a>(w: &mut &'a [f64], n: usize) -> &'a [f64] {
    let (a, b) = w.split_at(n);
    *w = b;
    a
}
fn status(e: Error) -> (f64, f64) {
    match e {
        Error::Certificate(e) => (
            match e {
                phase_ledger::Error::Shape => 1.,
                phase_ledger::Error::Input => 2.,
                phase_ledger::Error::Boundary => 3.,
                phase_ledger::Error::Range => 4.,
                phase_ledger::Error::Cfl => 5.,
                phase_ledger::Error::Inventory => 6.,
                phase_ledger::Error::Ledger => 7.,
                phase_ledger::Error::Candidate => 8.,
                phase_ledger::Error::Budget(k) => 10. + k as f64,
            },
            0.,
        ),
        Error::Shape => (20., 0.),
        Error::Workspace => (21., 0.),
        Error::Input => (22., 0.),
        Error::Overflow => (23., 0.),
        Error::Index => (24., 0.),
        Error::Augmentations => (25., 0.),
        Error::GraphWork => (26., 0.),
        Error::HeapWork => (27., 0.),
        Error::AuditWork => (28., 0.),
        Error::Infeasible => (29., 0.),
        Error::Nonprogress => (30., 0.),
        Error::Audit => (31., 0.),
        Error::ThetaImage(f) => (32., f as f64),
        Error::Reconstruction => (33., 0.),
        Error::Injected => (34., 0.),
    }
}
fn evaluate(mut words: &[f64]) -> Vec<f64> {
    let dims: [f64; 3] = take(&mut words, 3).try_into().unwrap();
    let dims = dims.map(|x| x as usize);
    let periodic: [f64; 3] = take(&mut words, 3).try_into().unwrap();
    let periodic = periodic.map(|x| x == 1.);
    let [dt, h, max_cfl] = take(&mut words, 3).try_into().unwrap();
    let ceilings = take(&mut words, 6).try_into().unwrap();
    let [eta, aug, graph, heap, audit, fault, short] = take(&mut words, 7).try_into().unwrap();
    let n: usize = dims.iter().product();
    let mut c = take(&mut words, n).to_vec();
    let speed = std::array::from_fn(|a| take(&mut words, n + n / dims[a]));
    assert!(words.is_empty());
    let fault = match fault as usize {
        1 => Fault::Index,
        2 => Fault::Overflow,
        3 => Fault::Primal,
        4 => Fault::Residual,
        5 => Fault::Reconstruction,
        6 => Fault::Late,
        _ => Fault::None,
    };
    let caps = Caps {
        augmentations: aug as u32,
        graph: graph as u64,
        heap: heap as u64,
        audit: audit as u64,
        fault,
    };
    let mut owned = Owned::new(n);
    owned.truncate(short as usize);
    let mut stats = Stats::default();
    let mut report = [-17.; 6];
    let result = produce(
        phase_ledger::Inputs {
            dims,
            periodic,
            speed,
            dt,
            h,
            max_cfl,
            theta: None,
            ceilings,
        },
        &mut c,
        &mut report,
        eta,
        owned.workspace(),
        caps,
        &mut stats,
    );
    let (code, detail) = result.map_or_else(status, |_| (0., 0.));
    let mut out = vec![code, detail];
    out.extend(report);
    out.extend(c);
    out.extend([
        stats.augmentations as f64,
        stats.graph as f64,
        stats.heap as f64,
        stats.audit as f64,
        stats.products as f64,
        stats.heap_peak as f64,
        f64::from_bits(stats.flow),
        f64::from_bits(stats.cost as u64),
        f64::from_bits((stats.cost >> 64) as u64),
        stats.certificate_calls as f64,
        payload_bytes(n).unwrap() as f64,
    ]);
    // Emit diagnostic network evidence for successful solves and nonimage cases.
    if code == 0. || code == 32. {
        out.extend(&owned.phi);
        out.extend(&owned.q);
        out.extend(&owned.theta);
        out.extend(
            owned
                .face_arc
                .iter()
                .map(|&id| f64::from_bits(owned.arcs[owned.arcs[id as usize].rev as usize].cap)),
        );
        out.extend(
            owned
                .source
                .iter()
                .map(|&id| f64::from_bits(owned.arcs[owned.arcs[id as usize].rev as usize].cap)),
        );
        out.extend(owned.potential.iter().map(|&v| f64::from_bits(v as u64)));
    }
    out
}
#[cfg(not(target_arch = "wasm32"))]
fn main() {
    let dirs = std::env::args_os()
        .skip(1)
        .map(std::path::PathBuf::from)
        .collect::<Vec<_>>();
    for file in std::fs::read_dir(&dirs[0]).unwrap() {
        let file = file.unwrap();
        let data = std::fs::read(file.path()).unwrap();
        let input = data
            .chunks_exact(8)
            .map(|x| f64::from_le_bytes(x.try_into().unwrap()))
            .collect::<Vec<_>>();
        let output: Vec<_> = evaluate(&input)
            .into_iter()
            .flat_map(f64::to_le_bytes)
            .collect();
        std::fs::write(dirs[1].join(file.file_name()), output).unwrap();
    }
}
#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;
    use std::cell::RefCell;
    thread_local! {static WORDS:RefCell<Vec<f64>>=const{RefCell::new(Vec::new())};}
    #[unsafe(no_mangle)]
    pub extern "C" fn reserve_input(words: usize) -> *mut f64 {
        WORDS.with_borrow_mut(|v| {
            v.resize(words, 0.);
            v.as_mut_ptr()
        })
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn evaluate_input() -> usize {
        WORDS.with_borrow_mut(|v| {
            *v = evaluate(v);
            v.len()
        })
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn result_ptr() -> *const f64 {
        WORDS.with_borrow(|v| v.as_ptr())
    }
}
