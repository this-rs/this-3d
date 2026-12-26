//! What a view draws of a surface, judged from outside: whole wherever it is looked at from, and as near to what was given as it
//! says.
mod support;
use support::{Dice, Drawn, Grid, P, Read, bits, open_edges, seen, stone, volume};
use this_3d_clusters::{Options, Packed, Refused, Source, cook};

fn cooked(positions: &[P], triangles: &[[u32; 3]]) -> Packed {
    let source = Source {
        positions,
        tangents: &[],
        triangles,
        ..Source::default()
    };
    cook(&source, Options::default()).expect("a surface")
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
    let packed = cooked(&p, &t);
    let read = Read::new(&packed.words);
    let mut dice = Dice(1);
    let mut met = std::collections::BTreeSet::new();
    let whole = volume(
        &t.iter()
            .map(|t| t.map(|v| p[v as usize]))
            .collect::<Vec<_>>(),
    );
    let mut mixed = 0;
    for _ in 0..600 {
        // From inside, from against it, and from so far away that it is a few pixels wide.
        let far = dice.between(-1.5, 9.).exp2();
        let (a, z) = (
            dice.between(0., std::f32::consts::TAU),
            dice.between(-1., 1.),
        );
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
        // No more than a pixel off, as it is seen from there.
        let most = 0.12_f32.max(4. * far.max(1.) / focal);
        assert!(
            (held / whole - 1.).abs() < f64::from(most),
            "{held} for {whole}, {most}"
        );
    }
    // Every level was met, and many of them in one view: it is where they meet that a surface would open.
    assert_eq!(met.len() as u32, packed.words[12]);
    assert!(mixed > 20, "{mixed} views of more than two levels");
    // From where it is less than a pixel wide it has a few triangles, and not as many as a cluster has room for.
    let last = shape(&read, &read.view([0., 0., 4000.], 1000.)).len();
    assert!(last <= 16, "{last} triangles for a dot");
}

#[test]
fn no_vertex_of_the_source_is_further_than_is_said() {
    for octaves in [2, 7] {
        let (p, t) = stone(48, octaves);
        let packed = cooked(&p, &t);
        let read = Read::new(&packed.words);
        let rounded = f32::from_bits(packed.words[9]);
        assert!(rounded > 0. && rounded <= 0.867 * read.step);
        let all: Vec<Drawn> = (0..read.clusters()).map(|c| read.cluster(c)).collect();
        let parent = read.parents();
        let mut errors: Vec<f32> = all.iter().map(|c| c.far).collect();
        errors.sort_by(f32::total_cmp);
        errors.dedup();
        let mut before = usize::MAX;
        let mut told = Vec::new();
        for k in 0..12 {
            // All that is drawn is of this error or less: as from afar, and as large as it takes.
            let e = errors[(errors.len() - 1) * k / 11];
            let shape: Vec<[P; 3]> = all
                .iter()
                .zip(&parent)
                .filter(|(own, parent)| own.far <= e && parent.1 > e)
                .flat_map(|(own, _)| own.faces())
                .collect();
            assert_eq!(open_edges(&shape), []);
            assert!(shape.len() <= before);
            before = shape.len();
            let grid = Grid::new(shape);
            let worst = p.iter().fold(0_f32, |m, &v| m.max(grid.apart(v)));
            assert!(worst <= e.max(rounded) * 1.001, "{worst} for {e}");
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
    let packed = cooked(&p, &t);
    let read = Read::new(&packed.words);
    let all: Vec<Drawn> = (0..read.clusters()).map(|c| read.cluster(c)).collect();
    // A node says no less than any of those under it, from wherever, and holds them.
    let mut open = vec![0];
    while let Some(node) = open.pop() {
        for child in read.children(node) {
            let under: Vec<(P, P, [f32; 2])> = match child.what {
                Err(node) => {
                    open.push(node);
                    read.children(node)
                        .iter()
                        .map(|c| (c.center, c.half, [c.far, c.lit]))
                        .collect()
                }
                Ok((first, many)) => all[first as usize..(first + many) as usize]
                    .iter()
                    .map(|c| (c.center, c.half, [c.far, c.lit]))
                    .collect(),
            };
            for (center, half, [far, lit]) in under {
                assert!(far <= child.far && lit <= child.lit);
                for k in 0..3 {
                    assert!(center[k] - half[k] >= child.center[k] - child.half[k] - 1e-5);
                    assert!(center[k] + half[k] <= child.center[k] + child.half[k] + 1e-5);
                }
            }
        }
    }
    let parent = read.parents();
    let mut dice = Dice(2);
    for _ in 0..100 {
        let eye = [0; 3].map(|_| dice.between(-1., 1.) * 6.);
        let focal = dice.between(3., 11.).exp2();
        let flat: Vec<u32> = (0..all.len() as u32)
            .filter(|&c| {
                let own = &all[c as usize];
                let (sphere, far, lit) = parent[c as usize];
                seen(eye, focal, own.sphere, own.far.max(own.lit)) <= 1.
                    && seen(eye, focal, sphere, far.max(lit)) > 1.
            })
            .collect();
        assert_eq!(read.view(eye, focal), flat);
    }
}

#[test]
fn from_near_everything_is_what_was_given() {
    let (p, t) = stone(32, 5);
    // Lit and unfolded, so that everything there is to tell is told.
    let normals: Vec<P> = p
        .iter()
        .map(|v| {
            let l = v.iter().map(|x| x * x).sum::<f32>().sqrt();
            v.map(|x| x / l)
        })
        .collect();
    let uvs: Vec<[f32; 2]> = p
        .iter()
        .map(|v| [v[0] * 0.7 - 3., v[1] + v[2] * 0.2])
        .collect();
    let materials: Vec<u16> = t
        .iter()
        .map(|t| u16::from(p[t[0] as usize][2] > 0.1) * 7)
        .collect();
    let source = Source {
        positions: &p,
        normals: &normals,
        uvs: &uvs,
        tangents: &[],
        triangles: &t,
        materials: &materials,
        ..Source::default()
    };
    let packed = cook(&source, Options::default()).expect("a surface");
    let read = Read::new(&packed.words);
    // Every triangle of the source by where the grid has its corners, wherever it begins.
    let round = |v: P| v.map(|x| (x / read.step).round() * read.step);
    let turned = |c: [[u32; 3]; 3]| (0..3).map(|k| [c[k], c[(k + 1) % 3], c[(k + 2) % 3]]).min();
    let mut given = std::collections::HashMap::new();
    for (corners, m) in t.iter().zip(&materials) {
        let key = turned(corners.map(|v| bits(round(p[v as usize]))));
        assert!(given.insert(key, (*corners, *m)).is_none());
    }
    let near = read.view([0.; 3], 1e9);
    let mut furthest = (0_f32, 0_f32);
    for &c in &near {
        let own = read.cluster(c);
        assert_eq!((own.level, own.far, own.lit), (0, 0., 0.));
        for (corners, face) in own.triangles.iter().zip(own.faces()) {
            let (from, m) = given
                .remove(&turned(face.map(bits)))
                .expect("a triangle of the source, once");
            assert_eq!(own.material, u32::from(m));
            for (&v, place) in corners.iter().zip(face) {
                let of = *from
                    .iter()
                    .find(|&&w| round(p[w as usize]) == place)
                    .expect("a corner of it");
                let (n, m) = (own.normals[v as usize], normals[of as usize]);
                let turn = (0..3).map(|k| (n[k] - m[k]).powi(2)).sum::<f32>().sqrt();
                let (u, w) = (own.uvs[v as usize], uvs[of as usize]);
                let off = (u[0] - w[0]).abs().max((u[1] - w[1]).abs());
                furthest = (furthest.0.max(turn), furthest.1.max(off));
            }
        }
    }
    assert_eq!(given.len(), 0);
    assert!(furthest.0 < 0.0015, "normals off by {}", furthest.0);
    assert!(
        furthest.1 <= 0.51 / 16384.,
        "pictures off by {}",
        furthest.1
    );
}

#[test]
fn a_cluster_keeps_to_its_box_and_to_its_cone() {
    let (p, t) = stone(32, 5);
    let packed = cooked(&p, &t);
    let read = Read::new(&packed.words);
    let (mut cones, mut unled, mut all) = (0, 0, 0);
    // How large the boxes around eight triangles are that follow one another, as they are told and as they are to be taken.
    let (mut apart, mut close) = (0., 0.);
    for c in 0..read.clusters() {
        let own = read.cluster(c);
        assert!(own.triangles.len() <= 128 && own.positions.len() <= 128);
        let mut each = own.by_eight.clone();
        each.sort_unstable();
        assert!(each.iter().copied().eq(0..own.triangles.len() as u32));
        let faces: Vec<_> = own.faces().collect();
        let around = |some: &mut dyn Iterator<Item = u32>| {
            let all = some.flat_map(|t| faces[t as usize]);
            let ends = all.fold([[f32::MAX; 3], [f32::MIN; 3]], |[low, high], p| {
                [
                    [0, 1, 2].map(|k| low[k].min(p[k])),
                    [0, 1, 2].map(|k| high[k].max(p[k])),
                ]
            });
            let [x, y, z] = [0, 1, 2].map(|k| ends[1][k] - ends[0][k]);
            x * y + y * z + z * x
        };
        for (k, eight) in own.by_eight.chunks(8).enumerate() {
            close += around(&mut eight.iter().copied());
            apart += around(&mut (8 * k as u32..(8 * k + eight.len()) as u32));
        }
        assert!((0..own.led).all(|k| own.triangles[k as usize][0] == k));
        unled += own.positions.len() as u32 - own.led;
        all += own.positions.len() as u32;
        for v in &own.positions {
            assert!((0..3).all(|k| (v[k] - own.center[k]).abs() <= own.half[k]));
        }
        let (axis, cut) = own.cone;
        if cut >= 1. {
            continue;
        }
        cones += 1;
        for [a, b, c] in own.faces() {
            let n = [0, 1, 2].map(|k| {
                let (i, j) = ((k + 1) % 3, (k + 2) % 3);
                (b[i] - a[i]) * (c[j] - a[j]) - (b[j] - a[j]) * (c[i] - a[i])
            });
            let long = n.iter().map(|x| x * x).sum::<f32>().sqrt();
            let along = (0..3).map(|k| n[k] * axis[k]).sum::<f32>() / long;
            assert!(along > 0. && along * along >= (1. - cut * cut) * 0.999);
        }
    }
    assert!(
        unled * 200 < all,
        "no triangle begins with {unled} of {all} vertices"
    );
    assert!(close < 0.5 * apart, "{close} for {apart}");
    assert!(
        cones * 2 > read.clusters(),
        "{cones} cones of {}",
        read.clusters()
    );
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
    let source = Source {
        positions: &p,
        uvs: &uv,
        tangents: &[],
        triangles: &t,
        materials: &m,
        ..Source::default()
    };
    let packed = cook(&source, Options::default()).expect("a surface");
    let read = Read::new(&packed.words);
    let rim = |triangles: &[[P; 3]]| {
        open_edges(triangles)
            .into_iter()
            .map(|(a, b)| [a, b, a].map(|p| p.map(f32::from_bits)))
            .collect::<Vec<_>>()
    };
    let source: Vec<[P; 3]> = t.iter().map(|t| t.map(|v| p[v as usize])).collect();
    let line = |of: &[[P; 3]]| {
        of.iter()
            .map(|&[a, b, _]| (0..3).map(|k| (a[k] - b[k]).powi(2)).sum::<f32>().sqrt())
            .sum::<f32>()
    };
    let (border, long) = (rim(&source), line(&rim(&source)));
    let matter = |at: P, triangles: &[([P; 3], u32)]| {
        triangles
            .iter()
            .min_by(|a, b| support::apart(at, a.0).total_cmp(&support::apart(at, b.0)))
            .expect("one")
            .1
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
                assert!(
                    (at[0] - uv[0].rem_euclid(5.)).abs() < 0.05 && (at[1] - uv[1]).abs() < 0.05
                );
            }
        }
        let bare: Vec<[P; 3]> = shape.iter().map(|s| s.0).collect();
        let error = 2. / focal;
        let here = rim(&bare);
        // The border is where it was, all of it, and nothing else is one: no gap along the seam, nor between two matters.
        let (there, back) = (Grid::new(border.clone()), Grid::new(here.clone()));
        for [a, _, _] in &here {
            assert!(
                there.apart(*a) <= error + 2. * read.step,
                "{a:?} at {}",
                there.apart(*a)
            );
        }
        for [a, _, _] in &border {
            assert!(
                back.apart(*a) <= error + 2. * read.step,
                "{a:?} at {}",
                back.apart(*a)
            );
        }
        assert!(
            (line(&here) / long - 1.).abs() < 0.05,
            "{} for {long}",
            line(&here)
        );
        // And each matter has its half.
        for k in 0..40 {
            let at = [
                0.02 + 0.024 * k as f32,
                0.375 + if k % 2 == 0 { -0.03 } else { 0.03 },
                0.,
            ];
            if (at[0] - 0.625).abs() > 0.15 {
                assert_eq!(matter(at, &shape), if k % 2 == 0 { 0 } else { 3 });
            }
        }
        fewest = fewest.min(bare.len());
    }
    assert!(
        fewest * 12 < t.len(),
        "{fewest} at the least, of {}",
        t.len()
    );
}

#[test]
fn a_surface_with_an_inside_is_known_for_it() {
    let (p, t) = stone(12, 2);
    let closed = |t: &[[u32; 3]]| cooked(&p, t).words[23];
    assert_eq!(closed(&t), 1);
    // One triangle less, and one that shows its back where the others show their faces.
    assert_eq!(closed(&t[1..]), 0);
    let mut turned = t.clone();
    turned[7].swap(0, 1);
    assert_eq!(closed(&turned), 0);
}

#[test]
fn the_same_whatever_works_on_it() {
    let (p, t) = stone(40, 6);
    let source = Source {
        positions: &p,
        tangents: &[],
        triangles: &t,
        ..Source::default()
    };
    let words = |threads| {
        let options = Options {
            threads,
            ..Options::default()
        };
        cook(&source, options).expect("a surface").words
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
    let packed = cooked(&p, &t);
    let read = Read::new(&packed.words);
    let near = read.view([5.; 3], 1e6);
    // All but those that are no triangles: two corners at one place, or all three on a line.
    let (drawn, flat) = (shape(&read, &near).len(), 300);
    assert!(
        drawn <= t.len() - flat && drawn + 3 >= t.len() - flat,
        "{drawn} of {}",
        t.len()
    );
    for c in 0..read.clusters() {
        assert!(read.cluster(c).positions.len() <= 128);
    }
}

#[test]
fn what_is_no_surface_is_refused_by_name() {
    let p = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]];
    let build = |source: Source<'_>, step| {
        let options = Options {
            step,
            ..Options::default()
        };
        cook(&source, options).map(|_| ())
    };
    let good = Source {
        positions: &p,
        tangents: &[],
        triangles: &[[0, 1, 2]],
        ..Source::default()
    };
    assert_eq!(build(good, 0.), Ok(()));
    assert_eq!(
        build(
            Source {
                triangles: &[[0, 1, 3]],
                ..good
            },
            0.
        ),
        Err(Refused::Corner(0))
    );
    assert_eq!(
        build(
            Source {
                triangles: &[],
                ..good
            },
            0.
        ),
        Err(Refused::Empty)
    );
    assert_eq!(
        build(
            Source {
                triangles: &[[0, 0, 1]],
                ..good
            },
            0.
        ),
        Err(Refused::Empty)
    );
    assert_eq!(
        build(
            Source {
                normals: &p[..2],
                ..good
            },
            0.
        ),
        Err(Refused::Length("normals"))
    );
    assert_eq!(
        build(
            Source {
                materials: &[1, 2],
                ..good
            },
            0.
        ),
        Err(Refused::Length("materials"))
    );
    assert_eq!(build(good, f32::NAN), Err(Refused::Step));
    assert_eq!(build(good, -1.), Err(Refused::Step));
    let bad = [[0., f32::NAN, 0.], p[1], p[2]];
    assert_eq!(
        build(
            Source {
                positions: &bad,
                ..good
            },
            0.
        ),
        Err(Refused::NotANumber(0))
    );
    let huge = [[f32::MAX, 0., 0.], [-f32::MAX, 0., 0.], [0., 1., 0.]];
    assert!(
        build(
            Source {
                positions: &huge,
                ..good
            },
            0.
        )
        .is_err()
    );
}

/// Which way a picture goes at a vertex comes back out of the clusters, from the finest to the coarsest: to a hundredth of a degree or so
/// where the vertex is one of the source, and nearly so where it stands for many. Without it a cluster has none.
#[test]
fn the_way_that_a_picture_goes_is_told() {
    let (across, down) = (96_u32, 48_u32);
    let turn = |k: u32, of: u32| std::f32::consts::PI * (0.15 + 0.7 * k as f32 / of as f32);
    let (mut p, mut n, mut uv, mut way, mut t) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for y in 0..=down {
        for x in 0..=across {
            let ((a, b), (c, d)) = ((2. * turn(x, across)).sin_cos(), turn(y, down).sin_cos());
            let out = [b * c, d, a * c];
            n.push(out);
            p.push(out.map(|x| 2. * x));
            uv.push([3. * x as f32 / across as f32, y as f32 / down as f32]);
            way.push([-a, 0., b]);
            if x < across && y < down {
                let k = y * (across + 1) + x;
                t.push([k, k + across + 2, k + across + 1]);
                t.push([k, k + 1, k + across + 2]);
            }
        }
    }
    let source = Source {
        positions: &p,
        normals: &n,
        uvs: &uv,
        tangents: &way,
        triangles: &t,
        ..Source::default()
    };
    let packed = cook(&source, Options::default()).expect("a surface");
    let read = Read::new(&packed.words);
    let (mut worst, mut levels) = ([0_f32; 3], 0);
    for c in 0..read.clusters() {
        let own = read.cluster(c);
        assert_eq!(own.ways.len(), own.positions.len(), "cluster {c}");
        levels = levels.max(own.level);
        for (at, told) in own.positions.iter().zip(&own.ways) {
            let long = at[0].hypot(at[2]);
            let truth = [-at[2] / long, 0., at[0] / long];
            let off = (0..3)
                .map(|k| told[k] * truth[k])
                .sum::<f32>()
                .min(1.)
                .acos();
            // The last levels have a few triangles for all of it.
            let to = &mut worst[usize::from(own.level > 0) + usize::from(own.triangles.len() < 60)];
            *to = to.max(off.to_degrees());
        }
    }
    println!("off by {worst:?} degrees in {levels} levels");
    assert!(
        levels > 2 && worst[0] < 0.2 && worst[1] < 6. && worst[2] < 30.,
        "{worst:?}"
    );
    let none = cook(
        &Source {
            tangents: &[],
            ..source
        },
        Options::default(),
    )
    .expect("a surface");
    let read = Read::new(&none.words);
    assert!((0..read.clusters()).all(|c| read.cluster(c).ways.is_empty()));
}
