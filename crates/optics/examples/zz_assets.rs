use std::io::Write;
use this_3d_optics::{ColorRenderer, PreparedStaticAssets, StaticAsset};
use sha2::{Digest, Sha256};
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (w, h) = (args[1].parse().unwrap(), args[2].parse().unwrap());
    let glbs: Vec<(String, Vec<u8>)> = args[4..].iter().map(|a| { let (id, p) = a.split_once('=').unwrap(); (id.into(), std::fs::read(p).unwrap()) }).collect();
    let rows: Vec<_> = glbs.iter().map(|(id, glb)| StaticAsset { id, sha256: Sha256::digest(glb).into(), glb }).collect();
    let t = std::time::Instant::now();
    let all = PreparedStaticAssets::new(&rows).unwrap();
    let prepared = t.elapsed(); let t = std::time::Instant::now();
    let mut r = ColorRenderer::default();
    let n = args[0].split(',').nth(1).map_or(4, |s| s.parse().unwrap());
    let px = r.render_with_assets(&std::fs::read_to_string(args[0].split(',').next().unwrap()).unwrap(), w, h, n, &all).unwrap();
    eprintln!("prepared {:?}, drawn {:?}", prepared, t.elapsed());
    let mut out = std::fs::File::create(&args[3]).unwrap();
    write!(out, "P6\n{w} {h}\n255\n").unwrap();
    out.write_all(&px.chunks(4).flat_map(|p| p[..3].to_vec()).collect::<Vec<_>>()).unwrap();
}
