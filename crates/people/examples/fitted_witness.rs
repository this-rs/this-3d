use glam::Vec3;
use this_3d_people::{
    close_fit::{Packed, Record, digest},
    design::Design,
    glb,
};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let d = Design::read(&std::fs::read_to_string(&args[0])?)?;
    let t = std::time::Instant::now();
    let p = d.person()?;
    let b = p.body.as_ref().expect("full native person");
    let plays = d.plays(&p);
    let file = glb::write_as(
        &p,
        &plays
            .iter()
            .map(|(n, p)| (n.as_str(), p.clone()))
            .collect::<Vec<_>>(),
        d.form,
    )?;
    let u = |i: usize| u32::from_le_bytes(file[i..i + 4].try_into().unwrap()) as usize;
    let jl = u(12);
    let j: serde_json::Value = serde_json::from_slice(&file[20..20 + jl])?;
    let bin = &file[28 + jl..];
    let mut found = 0;
    let mut support_views = std::collections::BTreeSet::new();
    for w in &b.worn {
        let Some(fit) = &w.fitted_cloth else { continue };
        let mut m = w.mesh.clone();
        let lift = Vec3::Y * b.lift;
        for q in &mut m.places {
            *q += lift;
        }
        let bytes = fit.write_bound(&m, &w.follows, lift)?;
        let hash = digest(&bytes);
        let rd = Record::read_bound(&bytes, hash, &m, &w.follows, lift)?;
        let work = rd.verify_static_replay(250_000_000)?;
        assert!(rd.verify_static_replay(1).is_err());
        let mut falsified = rd.clone();
        falsified.last_projection[0].query += Vec3::X * 0.001;
        assert!(falsified.verify_static_replay(250_000_000).is_err());
        let mut falsified = rd.clone();
        falsified.last_projection[0].best[0].1 = usize::MAX;
        assert!(falsified.verify_static_replay(250_000_000).is_err());
        println!(
            "{} static_native_replay=true projected={} candidates={} work_bound={} three_additional_refusals=true",
            w.name,
            rd.last_projection.len(),
            rd.candidates.len(),
            work
        );
        assert_eq!(rd.write_bound(&m, &w.follows, lift)?, bytes);
        let mut bad = bytes.clone();
        bad[23] ^= 1;
        assert!(Record::read_bound(&bad, hash, &m, &w.follows, lift).is_err());
        assert!(
            Record::read_bound(
                &bytes[..bytes.len() - 1],
                digest(&bytes[..bytes.len() - 1]),
                &m,
                &w.follows,
                lift
            )
            .is_err()
        );
        let mut stale = m.clone();
        stale.uv[0].x += 0.1;
        assert!(Record::read_bound(&bytes, hash, &stale, &w.follows, lift).is_err());
        assert!(Record::read_bound(&bytes, hash, &m, &w.follows, lift + Vec3::Z).is_err());
        let mut attached = rd.clone();
        attached.render_rank[0].0 = u32::MAX;
        assert!(attached.write_bound(&m, &w.follows, lift).is_err());
        let mut trailing = bytes.clone();
        trailing.push(0);
        assert!(Record::read_bound(&trailing, digest(&trailing), &m, &w.follows, lift).is_err());
        let hex = this_3d_people::close_fit::digest_hex(&bytes);
        let mut matches = 0;
        for mesh in j["meshes"].as_array().unwrap() {
            for prim in mesh["primitives"].as_array().unwrap() {
                let f = &prim["extras"]["this"]["fittedCloth"];
                if f["sha256"].as_str() != Some(&hex) {
                    continue;
                }
                assert_eq!(f["status"], "retained");
                let view = &j["bufferViews"][f["bufferView"].as_u64().unwrap() as usize];
                let a = view["byteOffset"].as_u64().unwrap_or(0) as usize;
                let n = view["byteLength"].as_u64().unwrap() as usize;
                let packed_garment = &bin[a..a + n];
                assert_eq!(f["schema"], "THISFIT2-PACK1");
                assert_eq!(f["rawBytes"], bytes.len());
                let support_view = f["supportBufferView"].as_u64().unwrap() as usize;
                support_views.insert(support_view);
                let support = &j["bufferViews"][support_view];
                let sa = support["byteOffset"].as_u64().unwrap_or(0) as usize;
                let sn = support["byteLength"].as_u64().unwrap() as usize;
                let packed_support = &bin[sa..sa + sn];
                let pack_t = std::time::Instant::now();
                let independently_packed = Packed::from_raw(&bytes)?;
                let pack_ms = pack_t.elapsed().as_secs_f64() * 1000.0;
                let ssha = digest(&independently_packed.support);
                let gsha = digest(&independently_packed.garment);
                assert_eq!(packed_support, independently_packed.support);
                assert_eq!(packed_garment, independently_packed.garment);
                assert_eq!(
                    f["packedSha256"],
                    this_3d_people::close_fit::digest_hex(packed_garment)
                );
                assert_eq!(
                    f["supportSha256"],
                    this_3d_people::close_fit::digest_hex(packed_support)
                );
                let unpack_t = std::time::Instant::now();
                let restored = Packed::unpack(packed_support, ssha, packed_garment, gsha, hash)?;
                let unpack_ms = unpack_t.elapsed().as_secs_f64() * 1000.0;
                assert_eq!(restored, bytes);
                let reconstructed = Record::read_bound(&restored, hash, &m, &w.follows, lift)?;
                assert_eq!(reconstructed.write_bound(&m, &w.follows, lift)?, bytes);
                // All expected digests pinned independently from already generated native bytes.
                let mut corrupt = packed_garment.to_vec();
                corrupt[15] ^= 1;
                assert!(Packed::unpack(packed_support, ssha, &corrupt, gsha, hash).is_err());
                let truncated = &packed_garment[..packed_garment.len() - 1];
                assert!(
                    Packed::unpack(packed_support, ssha, truncated, digest(truncated), hash)
                        .is_err()
                );
                let mut trailing = packed_garment.to_vec();
                trailing.push(0);
                assert!(
                    Packed::unpack(packed_support, ssha, &trailing, digest(&trailing), hash)
                        .is_err()
                );
                let mut oversized = packed_support.to_vec();
                oversized[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
                assert!(
                    Packed::unpack(&oversized, digest(&oversized), packed_garment, gsha, hash)
                        .is_err()
                );
                let mut wrong_support_raw =
                    miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(
                        &packed_support[12..],
                        this_3d_people::close_fit::MAX_BYTES,
                    )
                    .unwrap();
                wrong_support_raw[10] ^= 1;
                let mut wrong_support = packed_support[..12].to_vec();
                wrong_support.extend(miniz_oxide::deflate::compress_to_vec_zlib(
                    &wrong_support_raw,
                    6,
                ));
                assert!(
                    Packed::unpack(
                        &wrong_support,
                        digest(&wrong_support),
                        packed_garment,
                        gsha,
                        hash
                    )
                    .is_err()
                );
                assert!(
                    Packed::unpack(packed_support, ssha, packed_garment, gsha, [0; 32]).is_err()
                );
                println!(
                    "{} compressed_shared={} compressed_garment={} raw={} pack_ms={:.3} unpack_canonical_ms={:.3} packed_refusals=6",
                    w.name,
                    sn,
                    n,
                    bytes.len(),
                    pack_ms,
                    unpack_ms
                );
                matches += 1;
            }
        }
        assert_eq!(matches, 1);
        println!(
            "{} support={} physical_vertices={} physical_triangles={} render={} render_triangles={} attachment_ranks={} uv_duplicates={} bytes={} sha={} six_refusals_ok=true glb_exact=true",
            w.name,
            rd.support_positions.len(),
            rd.positions.len(),
            rd.physical_indices.len() / 3,
            rd.render_rank.len(),
            rd.render_indices.len() / 3,
            rd.cut_sources.len(),
            rd.render_rank.len() - rd.positions.len(),
            bytes.len(),
            hex
        );
        found += 1;
    }
    assert!(found >= 2);
    assert_eq!(support_views.len(), 1);
    println!("single_shared_support_view=true");
    println!(
        "native_glb_bytes={} full_elapsed={:?} retained={found}",
        file.len(),
        t.elapsed()
    );
    std::fs::write(&args[1], file)?;
    let mut without = p.clone();
    for w in &mut without.body.as_mut().unwrap().worn {
        w.fitted_cloth = None;
    }
    let without_bytes = glb::write_as(
        &without,
        &plays
            .iter()
            .map(|(n, p)| (n.as_str(), p.clone()))
            .collect::<Vec<_>>(),
        d.form,
    )?;
    println!(
        "same_person_without_retention_bytes={}",
        without_bytes.len()
    );
    std::fs::write(&args[2], without_bytes)?;
    Ok(())
}
