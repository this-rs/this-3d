//! Places to be in, from a few numbers: vaulted halls ([`halls`]) and caves ([`cave`]).
//!
//! A place has one shape. Physics takes its solids or its surface from it, whoever looks for a way takes its floor and its
//! clearance, and the picture ([`dress`]) is laid on the same numbers: what is seen is what is bumped into. Nothing here draws,
//! plays or knows of an engine: a [`dress::Dressing`] says what stands where, and [`glb`] writes it for whatever reads glTF.
//!
//! The same numbers give the same place on every machine: its shape only adds, multiplies, divides and takes roots, but for the
//! arches of the vaults.

pub mod age;
pub mod bond;
pub mod book;
pub mod bouture;
pub mod cave;
pub mod chair;
pub mod design_choice;
pub mod dress;
pub mod furnish;
pub mod glb;
pub mod halls;
pub mod interior;
pub mod mason;
pub mod matter;
pub mod noise;
pub mod opening;
pub mod parcel_plan;
pub mod shapes;
pub mod topology;

/// Applies `f` to each of these, on all the cores there are; the results keep their order.
pub fn everywhere<T: Sync, R: Send>(all: &[T], f: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let n = std::thread::available_parallelism()
        .map_or(1, |n| n.get())
        .min(all.len());
    if n < 2 || cfg!(target_family = "wasm") {
        return all.iter().map(f).collect();
    }
    let next = std::sync::atomic::AtomicUsize::new(0);
    let (next, f) = (&next, &f);
    let mut done: Vec<(usize, R)> = std::thread::scope(|s| {
        let workers: Vec<_> = (0..n)
            .map(|_| {
                s.spawn(move || {
                    let mut mine = Vec::new();
                    loop {
                        let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        let Some(x) = all.get(i) else { return mine };
                        mine.push((i, f(x)));
                    }
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|w| w.join().expect("a piece of the work has failed"))
            .collect()
    });
    done.sort_unstable_by_key(|(i, _)| *i);
    done.into_iter().map(|(_, r)| r).collect()
}
