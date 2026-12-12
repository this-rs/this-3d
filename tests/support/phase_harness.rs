//! Standalone host/wasm harness for trusted qualification packets, NOT a crate
//! or installed ABI. Allocation and packet decoding are outside the kernel.
mod phase_ledger;
use phase_ledger::*;
use std::cmp::Ordering;

fn take<'a>(words: &mut &'a [f64], n: usize) -> &'a [f64] {
    let (a, b) = words.split_at(n);
    *words = b;
    a
}
fn code(e: Error) -> f64 {
    match e {
        Error::Shape => 1.,
        Error::Input => 2.,
        Error::Boundary => 3.,
        Error::Range => 4.,
        Error::Cfl => 5.,
        Error::Inventory => 6.,
        Error::Ledger => 7.,
        Error::Candidate => 8.,
        Error::Budget(k) => 10. + k as f64,
    }
}
fn evaluate(mut words: &[f64]) -> Vec<f64> {
    if take(&mut words, 1)[0] == 1. {
        let mut row = Expansion::default();
        for &v in words {
            if let Err(e) = row.add(v) {
                return vec![code(e)];
            }
        }
        return match row.abs_upper() {
            Err(e) => vec![code(e)],
            Ok(upper) => vec![
                0.,
                match row.sign() {
                    Ordering::Less => -1.,
                    Ordering::Equal => 0.,
                    Ordering::Greater => 1.,
                },
                upper,
            ],
        };
    }
    let dims: [f64; 3] = take(&mut words, 3).try_into().unwrap();
    let dims = dims.map(|x| x as usize);
    let periodic: [f64; 3] = take(&mut words, 3).try_into().unwrap();
    let periodic = periodic.map(|x| x == 1.);
    let [dt, h, max_cfl] = take(&mut words, 3).try_into().unwrap();
    let ceilings = take(&mut words, 6).try_into().unwrap();
    let n: usize = dims.iter().product();
    let mut c = take(&mut words, n).to_vec();
    let speed = std::array::from_fn(|a| take(&mut words, n + n / dims[a]));
    let theta = if words.is_empty() { None } else { Some(words) };
    let p = Inputs {
        dims,
        periodic,
        h,
        dt,
        max_cfl,
        ceilings,
        speed,
        theta,
    };
    let mut report = [-17.; 6];
    let mut faces = vec![Face::default(); 3 * n];
    let mut rows = vec![Row::default(); n];
    let result = apply(
        p,
        &mut c,
        &mut report,
        Scratch {
            faces: &mut faces,
            rows: &mut rows,
            staged: &mut vec![f64::NAN; n],
        },
    );
    let mut out = vec![result.map_or_else(code, |_| 0.)];
    out.extend(report);
    out.extend(c);
    if result.is_ok() {
        for f in faces {
            out.extend([f.phi, f.q]);
        }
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
