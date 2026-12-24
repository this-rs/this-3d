//! What a view draws of a surface, judged from outside: whole wherever it is looked at from, and as near to what was given as it
//! says.
mod support;
use support::{Dice, Grid, P, Read, bits, open_edges, seen, stone, volume};
use this_3d_clusters::{Clusters, Options, Packed, Refused, Source};

fn cooked(positions: &[P], triangles: &[[u32; 3]]) -> (Clusters, Packed) {
    let made = Clusters::build(
        &Source {
            positions,
            triangles,
            ..Source::default()
        },
        Options::default(),
    )
    .expect("a surface");
    let packed = Packed::new(&made);
    (made, packed)
}

fn shape(read: &Read<'_>, drawn: &[u32]) -> Vec<[P; 3]> {
    drawn
        .iter()
        .flat_map(|&c| {
            let own = read.cluster(c);
            own.triangles
                .iter()
                .map(|t| t.map(|v| own.positions[v as usize]))
                .collect::<Vec<_>>()
        })
        .collect()
}

#[test]
fn from_wherever_it_is_seen_the_surface_is_closed() {
    let (p, t) = stone(48, 7);
    let (_, packed) = cooked(&p, &t);
    let read = Read::new(&packed.words);
    let mut dice = Dice(1);
    let mut met = std::collections::BTreeSet::new();
    let whole = volume(&t.iter().map(|t| t.map(|v| p[v as usize])).collect::<Vec<_>>());
    let mut mixed = 0;
    for _ in 0..200 {
        // From inside, from against it, and from far away.
        let far = dice.between(-1.5, 3.5).exp2();
        let (a, z) = (dice.between(0., 6.283), dice.between(-1., 1.));
        let r = (1. - z * z).sqrt() * far;
        let eye = [r * a.cos(), r * a.sin(), z * far];
        let focal = dice.between(3., 11.).exp2();
        let drawn = read.view(eye, focal);
        let shape = shape(&read, &drawn);
        assert_eq!(open_edges(&shape), [], "from {eye:?} by {focal}");
        let levels: std::collections::BTreeSet<u32> =
            drawn.iter().map(|&c| read.cluster(c).level).collect();
        mixed += usize::from(levels.len() > 2);
        met.extend(levels);
        let held = volume(&shape);
        assert!((held / whole - 1.).abs() < 0.12, "{held} for {whole}");
    }
    // Every level was met, and many of them in one view: it is where they meet that a surface would open.
    assert_eq!(met.len() as u32, packed.words[12]);
    assert!(mixed > 40, "{mixed} views of more than two levels");
}

#[test]
fn no_vertex_of_the_source_is_further_than_is_said() {
    for octaves in [2, 7] {
        let (p, t) = stone(48, octaves);
        let (made, packed) = cooked(&p, &t);
        let read = Read::new(&packed.words);
        let rounded = f32::from_bits(packed.words[9]);
        assert!(rounded > 0. && rounded <= 0.867 * read.step);
        let mut errors: Vec<f32> = made.clusters.iter().map(|c| c.own.error).collect();
        errors.sort_by(f32::total_cmp);
        errors.dedup();
        let mut before = usize::MAX;
        let mut told = Vec::new();
        for k in 0..12 {
            // All that is drawn is of this error or less: as from afar, and as large as it takes.
            let e = errors[(errors.len() - 1) * k / 11];
            let drawn: Vec<u32> = (0..made.clusters.len() as u32)
                .filter(|&c| {
                    let c = &made.clusters[c as usize];
                    c.own.error <= e && c.parent.error > e
                })
                .collect();
            let shape: Vec<[P; 3]> = drawn
                .iter()
                .flat_map(|&c| &made.clusters[c as usize].triangles)
                .map(|t| t.map(|v| made.positions[v as usize]))
                .collect();
            assert_eq!(open_edges(&shape), []);
            assert!(shape.len() <= before);
            before = shape.len();
            let grid = Grid::new(shape);
            let worst = p.iter().fold(0_f32, |m, &v| m.max(grid.apart(v)));
            assert!(worst <= e.max(rounded) * 1.0001, "{worst} for {e}");
            told.push(worst / e.max(rounded));
        }
        // It is no idle bound either.
        let mean = told.iter().sum::<f32>() / told.len() as f32;
        assert!(mean > 0.8, "{told:?}");
    }
}

#[test]
fn going_down_the_tree_finds_what_looking_at_all_does() {
    let (p, t) = stone(40, 6);
    let (made, packed) = cooked(&p, &t);
    let read = Read::new(&packed.words);
    let all: Vec<_> = (0..read.clusters()).map(|c| read.cluster(c)).collect();
    // What takes the place of a cluster is said in the leaf that it is in.
    let mut parent = vec![None; all.len()];
    let mut open = vec![0];
    while let Some(node) = open.pop() {
        for child in read.children(node) {
            match child.what {
                Err(node) => {
                    // A node says no less than any of those under it, from wherever, and holds them.
                    for under in read.children(node) {
                        assert!(under.error <= child.error);
                        for k in 0..3 {
                            assert!(under.center[k] - under.half[k] >= child.center[k] - child.half[k] - 1e-5);
                            assert!(under.center[k] + under.half[k] <= child.center[k] + child.half[k] + 1e-5);
                        }
                    }
                    open.push(node);
                }
                Ok((first, many)) => {
                    for c in first..first + many {
                        assert!(parent[c as usize].replace((child.sphere, child.error)).is_none());
                    }
                }
            }
        }
    }
    let mut dice = Dice(2);
    for _ in 0..100 {
        let eye = [0; 3].map(|_| dice.between(-1., 1.) * 6.);
        let focal = dice.between(3., 11.).exp2();
        let flat: Vec<u32> = (0..all.len() as u32)
            .filter(|&c| {
                let own = &all[c as usize];
                let (sphere, error) = parent[c as usize].expect("a cluster that is in a leaf");
                seen(eye, focal, own.sphere, own.error) <= 1. && seen(eye, focal, sphere, error) > 1.
            })
            .collect();
        assert_eq!(read.view(eye, focal), flat);
    }
    assert_eq!(all.len(), made.clusters.len());
}

#[test]
fn what_is_packed_is_what_was_made() {
    let (p, t) = stone(32, 5);
    // Lit and unfolded, so that everything there is to tell is told.
    let normals: Vec<P> = p
        .iter()
        .map(|v| {
            let l = v.iter().map(|x| x * x).sum::<f32>().sqrt();
            v.map(|x| x / l)
        })
        .collect();
    let uvs: Vec<[f32; 2]> = p.iter().map(|v| [v[0] * 0.7 - 3., v[1] + v[2] * 0.2]).collect();
    let materials: Vec<u16> = t.iter().map(|t| u16::from(p[t[0] as usize][2] > 0.1)).collect();
    let made = Clusters::build(
        &Source {
            positions: &p,
            normals: &normals,
            uvs: &uvs,
            triangles: &t,
            materials: &materials,
        },
        Options::default(),
    )
    .expect("a surface");
    let packed = Packed::new(&made);
    let read = Read::new(&packed.words);
    let mut order: Vec<u32> = Vec::new();
    let key = |c: &this_3d_clusters::Cluster| {
        let mut all: Vec<_> = c
            .triangles
            .iter()
            .map(|t| t.map(|v| bits(made.positions[v as usize])))
            .collect();
        all.sort_unstable();
        all
    };
    let by: std::collections::HashMap<_, u32> =
        (0..made.clusters.len() as u32).map(|c| (key(&made.clusters[c as usize]), c)).collect();
    let mut furthest = (0_f32, 0_f32);
    for c in 0..read.clusters() {
        let own = read.cluster(c);
        assert!(own.triangles.len() <= 128 && own.positions.len() <= 128);
        let mut places: Vec<_> = own
            .triangles
            .iter()
            .map(|t| t.map(|v| bits(own.positions[v as usize])))
            .collect();
        places.sort_unstable();
        let from = by[&places];
        order.push(from);
        let from = &made.clusters[from as usize];
        assert_eq!((own.material, own.level), (u32::from(from.material), from.level));
        assert_eq!(own.error.to_bits(), from.own.error.to_bits());
        for (a, b) in own.triangles.iter().zip(&from.triangles) {
            for (&a, &b) in a.iter().zip(b) {
                let (n, m) = (own.normals[a as usize], made.normals[b as usize]);
                let turn = (0..3).map(|k| (n[k] - m[k]).powi(2)).sum::<f32>().sqrt();
                let (u, w) = (own.uvs[a as usize], made.uvs[b as usize]);
                furthest.0 = furthest.0.max(turn);
                furthest.1 = furthest.1.max((u[0] - w[0]).abs().max((u[1] - w[1]).abs()));
            }
        }
        // No triangle faces out of the cone, and none reaches out of the box.
        let (axis, cut) = own.cone;
        if cut < 1. {
            for t in &own.triangles {
                let [a, b, c] = t.map(|v| own.positions[v as usize]);
                let n = [0, 1, 2].map(|k| {
                    let (i, j) = ((k + 1) % 3, (k + 2) % 3);
                    (b[i] - a[i]) * (c[j] - a[j]) - (b[j] - a[j]) * (c[i] - a[i])
                });
                let long = n.iter().map(|x| x * x).sum::<f32>().sqrt();
                let along = (0..3).map(|k| n[k] * axis[k]).sum::<f32>() / long;
                assert!(along * along >= (1. - cut * cut) * 0.999 && along > 0.);
            }
        }
        for v in &own.positions {
            for k in 0..3 {
                assert!((v[k] - own.center[k]).abs() <= own.half[k]);
            }
        }
    }
    order.sort_unstable();
    order.dedup();
    assert_eq!(order.len(), made.clusters.len());
    assert!(furthest.0 < 0.0015, "normals off by {}", furthest.0);
    assert!(furthest.1 <= 0.51 / 16384., "pictures off by {}", furthest.1);
}

#[test]
fn borders_seams_and_matters_stay_where_they_were() {
    // A sheet with bumps and a hole, of two matters, and a seam along the middle of its picture.
    let n = 64_u32;
    let (mut p, mut uv) = (Vec::new(), Vec::new());
    for side in 0..2 {
        for y in 0..=n {
            for x in 0..=n / 2 {
                let x = x + side * n / 2;
                let (u, v) = (x as f32 / n as f32, y as f32 / n as f32);
                p.push([u, v, 0.03 * (9. * u).sin() * (7. * v).cos()]);
                uv.push([u + side as f32 * 5., v]);
            }
        }
    }
    let (w, half) = (n / 2 + 1, (n / 2 + 1) * (n + 1));
    let (mut t, mut m) = (Vec::new(), Vec::new());
    for side in 0..2 {
        for y in 0..n {
            for x in 0..n / 2 {
                let (gx, gy) = ((x + side * n / 2) as i32 - 40, y as i32 - 20);
                if gx * gx + gy * gy < 70 {
                    continue;
                }
                let a = side * half + y * w + x;
                t.push([a, a + 1, a + w + 1]);
                t.push([a, a + w + 1, a + w]);
                m.extend([u16::from(y >= 24) * 3; 2]);
            }
        }
    }
    let made = Clusters::build(
        &Source { positions: &p, uvs: &uv, triangles: &t, materials: &m, ..Source::default() },
        Options::default(),
    )
    .expect("a surface");
    let packed = Packed::new(&made);
    let read = Read::new(&packed.words);
    let rim = |triangles: &[[P; 3]]| {
        open_edges(triangles).into_iter().map(|(a, b)| [a, b, a].map(|p| p.map(f32::from_bits))).collect::<Vec<_>>()
    };
    let source: Vec<[P; 3]> = t.iter().map(|t| t.map(|v| p[v as usize])).collect();
    let line = |of: &[[P; 3]]| of.iter().map(|&[a, b, _]| (0..3).map(|k| (a[k] - b[k]).powi(2)).sum::<f32>().sqrt()).sum::<f32>();
    let (border, long) = (rim(&source), line(&rim(&source)));
    let matter = |at: P, triangles: &[([P; 3], u32)]| {
        triangles.iter().min_by(|a, b| support::apart(at, a.0).total_cmp(&support::apart(at, b.0))).expect("one").1
    };
    let mut fewest = usize::MAX;
    for focal in [4000., 500., 200., 90., 40.] {
        let drawn = read.view([0.5, 0.5, 2.], focal);
        let mut shape = Vec::new();
        for &c in &drawn {
            let own = read.cluster(c);
            for t in &own.triangles {
                shape.push((t.map(|v| own.positions[v as usize]), own.material));
                // Nobody is halfway across the seam.
                let far = t.map(|v| own.uvs[v as usize][0] > 3.);
                assert!(far == [false; 3] || far == [true; 3]);
                let (at, uv) = (own.positions[t[0] as usize], own.uvs[t[0] as usize]);
                assert!((at[0] - uv[0].rem_euclid(5.)).abs() < 0.05 && (at[1] - uv[1]).abs() < 0.05);
            }
        }
        let bare: Vec<[P; 3]> = shape.iter().map(|s| s.0).collect();
        let error = 2. / focal;
        let here = rim(&bare);
        // The border is where it was, all of it, and nothing else is one: no gap along the seam, nor between two matters.
        let (there, back) = (Grid::new(border.clone()), Grid::new(here.clone()));
        for [a, _, _] in &here {
            assert!(there.apart(*a) <= error + 2. * read.step, "{a:?} at {}", there.apart(*a));
        }
        for [a, _, _] in &border {
            assert!(back.apart(*a) <= error + 2. * read.step, "{a:?} at {}", back.apart(*a));
        }
        assert!((line(&here) / long - 1.).abs() < 0.05, "{} for {long}", line(&here));
        // And each matter has its half.
        for k in 0..40 {
            let at = [0.02 + 0.024 * k as f32, 0.375 + if k % 2 == 0 { -0.03 } else { 0.03 }, 0.];
            if (at[0] - 0.625).abs() > 0.15 {
                assert_eq!(matter(at, &shape), if k % 2 == 0 { 0 } else { 3 });
            }
        }
        fewest = fewest.min(bare.len());
    }
    assert!(fewest * 12 < t.len(), "{fewest} at the least, of {}", t.len());
}

#[test]
fn the_same_whatever_works_on_it() {
    let (p, t) = stone(40, 6);
    let source = Source { positions: &p, triangles: &t, ..Source::default() };
    let words = |threads| {
        Packed::new(&Clusters::build(&source, Options { threads, ..Options::default() }).expect("a surface")).words
    };
    let one = words(1);
    assert!(one == words(2) && one == words(5));
}

#[test]
fn a_heap_of_triangles_that_hold_to_nothing_is_drawn_all_the_same() {
    let mut dice = Dice(3);
    let (mut p, mut t) = (Vec::new(), Vec::new());
    for k in 0..3000_u32 {
        let at = [0; 3].map(|_| dice.between(0., 10.));
        for _ in 0..3 {
            p.push(at.map(|x| x + dice.between(-0.2, 0.2)));
        }
        t.push([3 * k, 3 * k + 1, 3 * k + 2]);
    }
    // Some of them twice, some the wrong way round, some along one edge, some that are none.
    for k in 0..300_u32 {
        t.push([3 * k, 3 * k + 1, 3 * k + 2]);
        t.push([3 * k + 1, 3 * k, 3 * k + 2]);
        t.push([0, 1, 3 * k + 2]);
        t.push([k, k, k + 1]);
    }
    let (made, packed) = cooked(&p, &t);
    assert!(made.flat >= 300);
    let read = Read::new(&packed.words);
    let near = read.view([5.; 3], 1e6);
    assert_eq!(shape(&read, &near).len() + made.flat, t.len());
    for c in 0..read.clusters() {
        assert!(read.cluster(c).positions.len() <= 128);
    }
}

#[test]
fn what_is_no_surface_is_refused_by_name() {
    let p = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]];
    let build = |source: Source<'_>, step| {
        Clusters::build(&source, Options { step, ..Options::default() }).map(|_| ())
    };
    let good = Source { positions: &p, triangles: &[[0, 1, 2]], ..Source::default() };
    assert_eq!(build(good, 0.), Ok(()));
    assert_eq!(build(Source { triangles: &[[0, 1, 3]], ..good }, 0.), Err(Refused::Corner(0)));
    assert_eq!(build(Source { triangles: &[], ..good }, 0.), Err(Refused::Empty));
    assert_eq!(build(Source { triangles: &[[0, 0, 1]], ..good }, 0.), Err(Refused::Empty));
    assert_eq!(build(Source { normals: &p[..2], ..good }, 0.), Err(Refused::Length("normals")));
    assert_eq!(build(Source { materials: &[1, 2], ..good }, 0.), Err(Refused::Length("materials")));
    assert_eq!(build(good, f32::NAN), Err(Refused::Step));
    assert_eq!(build(good, -1.), Err(Refused::Step));
    let bad = [[0., f32::NAN, 0.], p[1], p[2]];
    assert_eq!(build(Source { positions: &bad, ..good }, 0.), Err(Refused::NotANumber(0)));
    let huge = [[f32::MAX, 0., 0.], [-f32::MAX, 0., 0.], [0., 1., 0.]];
    assert!(build(Source { positions: &huge, ..good }, 0.).is_err());
}
