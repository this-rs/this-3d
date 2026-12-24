fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let n = |k: usize| a[k].parse::<f64>().unwrap();
    let mut r = this_3d_optics::Renderer::default();
    r.set_time(n(2)).unwrap();
    let doc = std::fs::read_to_string(&a[0]).unwrap();
    let out = r.render(&doc, n(3) as u32, n(4) as u32, 0., true).unwrap();
    std::fs::write(
        &a[1],
        out.chunks(4)
            .flat_map(|p| p[..3].to_vec())
            .collect::<Vec<_>>(),
    )
    .unwrap();
}
