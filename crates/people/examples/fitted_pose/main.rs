use glam::{Quat, Vec3};
use this_3d_people::{
    design::Design,
    flesh,
    frame::{self, Bone, Follows},
    live::{self, Live},
};
#[path = "fit_contacts.rs"]
mod fit_contacts;
fn posed_points(
    q: &[Vec3],
    n: &[Vec3],
    f: &[Follows],
    links: &[[u16; 4]],
    delta: &[[f32; 6]],
    joints: &[Vec3],
    bones: &[Bone],
) -> (Vec<Vec3>, Vec<Vec3>) {
    let mut p = Vec::with_capacity(q.len());
    let mut normals = Vec::with_capacity(q.len());
    for i in 0..q.len() {
        let d = live::linked(links[i], delta);
        let (at, turn) = frame::carried(q[i] + Vec3::new(d[0], d[1], d[2]), &f[i], joints, bones);
        p.push(at);
        normals.push((turn * (n[i] + Vec3::new(d[3], d[4], d[5]))).normalize_or(n[i]));
    }
    (p, normals)
}
fn links(v: &[Vec3], f: &[Follows], b: &this_3d_people::attire::Dressed) -> Vec<[u16; 4]> {
    let on = b
        .live
        .places
        .iter()
        .copied()
        .map(Vec3::from)
        .collect::<Vec<_>>();
    flesh::links(&on, &b.live.triangles, &b.bears, (v, f), 0.10)
}
fn tri(i: &[u32]) -> Vec<[usize; 3]> {
    i.as_chunks::<3>()
        .0
        .iter()
        .map(|t| [t[0] as usize, t[1] as usize, t[2] as usize])
        .collect()
}
fn xyz(p: &[Vec3]) -> Vec<[f64; 3]> {
    p.iter().map(|q| q.to_array().map(f64::from)).collect()
}
fn describe(r: &[Vec3], p: &[Vec3], i: &[[usize; 3]]) -> (f64, f64, usize, usize) {
    let r = xyz(r);
    let p = xyz(p);
    let (mut lo, mut hi) = (Vec::new(), Vec::new());
    for &t in i {
        if let Some((a, b, _)) = fit_contacts::ratio(t.map(|j| r[j]), t.map(|j| p[j])) {
            lo.push(a);
            hi.push(b);
        }
    }
    let shr = lo.iter().filter(|x| **x < 0.95).count();
    let str = hi.iter().filter(|x| **x > 1.05).count();
    (
        fit_contacts::quant(&mut lo, 0.05),
        fit_contacts::quant(&mut hi, 0.95),
        shr,
        str,
    )
}
fn check_links(l: &[[u16; 4]], live: &Live) -> usize {
    let mut absent = 0;
    for x in l {
        if x[0] == live::NONE {
            absent += 1;
        } else {
            assert!(x[..3].iter().all(|i| (*i as usize) < live.places.len()));
            assert!((x[3] & 255) + (x[3] >> 8) <= 255);
        }
    }
    absent
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let d = Design::read(&std::fs::read_to_string(std::env::args().nth(1).unwrap())?)?;
    let t = std::time::Instant::now();
    let p = d.person()?;
    let b = p.body.as_ref().unwrap();
    let w = b.worn.iter().find(|w| w.name == "sports top").unwrap();
    let f = w.fitted_cloth.as_ref().unwrap();
    let neutral = f.refit_support(&f.support_positions, &f.support_normals, 1_000_000_000)?;
    assert_eq!(neutral.physical, f.positions);
    // The fit, rank by rank; what is worn of it was settled over the skin afterwards, and not by much.
    let ranks =
        |v: &[Vec3]| -> Vec<Vec3> { f.render_rank.iter().map(|(i, _)| v[*i as usize]).collect() };
    assert_eq!(neutral.mesh.places, ranks(&f.positions));
    assert_eq!(neutral.mesh.normals, ranks(&f.normals));
    assert_eq!(neutral.mesh.uv, w.mesh.uv);
    assert_eq!(neutral.mesh.indices, f.render_indices);
    let settled = w
        .mesh
        .places
        .iter()
        .zip(&neutral.mesh.places)
        .map(|(a, b)| a.distance(*b))
        .fold(0.0f32, f32::max);
    assert!(settled <= this_3d_people::close_fit::SETTLES);
    println!("worn_from_fit_mm={:.2}", settled * 1000.);
    assert!(
        f.refit_support(&f.support_positions, &f.support_normals, 1)
            .is_err()
    );
    assert!(
        f.refit_support(
            &f.support_positions[..f.support_positions.len() - 1],
            &f.support_normals,
            1_000_000_000
        )
        .is_err()
    );
    let mut bad = f.support_normals.clone();
    bad[0] = Vec3::splat(f32::NAN);
    assert!(
        f.refit_support(&f.support_positions, &bad, 1_000_000_000)
            .is_err()
    );
    println!(
        "neutral_identity=true physical={} vertices_render={} cost={} 3_bad_support_refused=true",
        neutral.physical.len(),
        neutral.mesh.places.len(),
        neutral.cost_bound
    );
    let sl = links(&f.support_positions, &f.support_follows, b);
    let gl = links(&f.positions, &f.follows, b);
    let missing = check_links(&sl, &b.live);
    let garment_missing = check_links(&gl, &b.live);
    println!(
        "actual_support={} missing_native_live={} garment={} missing_native_live={} live_points={} live_tris={}",
        sl.len(),
        missing,
        gl.len(),
        garment_missing,
        b.live.places.len(),
        b.live.triangles.len()
    );
    let mut needed = std::collections::BTreeSet::new();
    for &(a, b, _) in &f.cut_sources {
        needed.insert(a as usize);
        needed.insert(b as usize);
    }
    let missing_cut = needed.iter().filter(|&&i| sl[i][0] == live::NONE).count();
    println!(
        "cut_support_unique={} cut_support_missing_native_live={}",
        needed.len(),
        missing_cut
    );
    let skin_indices = tri(&f.support_indices);
    let garment_indices = tri(&f.physical_indices);
    let rest = xyz(&f.support_positions);
    let rest_gar = xyz(&f.positions);
    let (base, oracle) = fit_contacts::contacts(&rest, &skin_indices, &rest_gar, &garment_indices);
    println!("bind_crossings={} oracle_samples={}", base.len(), oracle);
    let shoulder = frame::joint("r_uparm");
    let elbow = frame::joint("r_lowarm");
    for (name, arm, fore) in [
        ("raise45", 45f32, 0f32),
        ("raise90", 90f32, 0f32),
        ("flex90", 0f32, 90f32),
    ] {
        let turns = [
            (shoulder, Quat::from_rotation_z(-arm.to_radians())),
            (elbow, Quat::from_rotation_x(-fore.to_radians())),
        ];
        let bones = frame::posed(&b.joints, &turns);
        let mut local = vec![Quat::IDENTITY.to_array(); b.joints.len()];
        for &(i, q) in &turns {
            local[i] = q.to_array();
        }
        let delta = b.live.moved(&local, &vec![0.; b.live.ways.len()]);
        let (sp, sn) = posed_points(
            &f.support_positions,
            &f.support_normals,
            &f.support_follows,
            &sl,
            &delta,
            &b.joints,
            &bones,
        );
        let (gp, _) = posed_points(
            &f.positions,
            &f.normals,
            &f.follows,
            &gl,
            &delta,
            &b.joints,
            &bones,
        );
        let ts = std::time::Instant::now();
        let refit = f.refit_support(&sp, &sn, 1_000_000_000)?;
        let fit_ms = ts.elapsed().as_secs_f64() * 1000.;
        assert_eq!(refit.mesh.uv, w.mesh.uv);
        assert_eq!(refit.mesh.indices, f.render_indices);
        let (direct, oracle_a) =
            fit_contacts::contacts(&xyz(&sp), &skin_indices, &xyz(&gp), &garment_indices);
        let (fixed, oracle_b) = fit_contacts::contacts(
            &xyz(&sp),
            &skin_indices,
            &xyz(&refit.physical),
            &garment_indices,
        );
        let stretch_direct = describe(&f.positions, &gp, &garment_indices);
        let stretch_fit = describe(&f.positions, &refit.physical, &garment_indices);
        println!(
            "pose={name} direct_crossings={} refit_crossings={} new_vs_direct={} removed_vs_direct={} oracle={}/{} candidates={} projected={} refit_ms={:.1} stretch_direct={:?} stretch_refit={:?}",
            direct.len(),
            fixed.len(),
            fixed.difference(&direct).count(),
            direct.difference(&fixed).count(),
            oracle_a,
            oracle_b,
            refit.candidates,
            refit.projected,
            fit_ms,
            stretch_direct,
            stretch_fit
        );
    }
    println!(
        "elapsed={:?}; stress rotations only, not a natural action/trajectory; contacts strict triangle crossings, no continuous collision or tension claim",
        t.elapsed()
    );
    Ok(())
}
