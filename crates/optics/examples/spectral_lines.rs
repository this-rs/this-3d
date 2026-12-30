//! Narrow-line inert material witness, not a broadband renderer or a measured
//! scene. All geometry is ordinary SceneV2 and all pixels from its native trace.
use std::{
    collections::BTreeMap,
    io::{BufWriter, Write},
};
use this_3d_optics::spectral::{
    image::{LineSurface, render_lines},
    *,
};
fn bk7(w: f64) -> f64 {
    let l2 = (w * 0.001).powi(2);
    let b = [1.039612120, 0.231792344, 1.010469450];
    let c = [0.00600069867, 0.0200179144, 103.560653];
    (1. + (0..3).map(|i| b[i] * l2 / (l2 - c[i])).sum::<f64>()).sqrt()
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [source, w, h, out] = args.as_slice() else {
        return Err("usage: spectral_lines scene.json width height output.ppm".into());
    };
    let text = std::fs::read_to_string(source)?;
    let doc: serde_json::Value = serde_json::from_str(&text)?;
    let n = |x| RefractiveIndex::new(x).unwrap();
    let waves = [436., 546., 650.];
    // Measured BK7 dispersion, deliberately lossless pilot (hypothesis, no
    // extrapolated absorption at 650 nm).
    let glass = SpectralMedium::new(
        1,
        SourceRef::new(1, SourceKind::Hypothesis).unwrap(),
        waves
            .into_iter()
            .map(|w| {
                BandSample::dielectric(
                    WavelengthNm::new(w).unwrap(),
                    n(bk7(w)),
                    Attenuation::AbsorptionOnly(PerMetre::new(0.).unwrap()),
                )
            })
            .collect(),
    )
    .unwrap();
    // Hass & Waylonis, JOSA51 719 (1961), Table I: Al evaporated films.
    // The witness chooses an opaque homogeneous halfspace, not a finite film.
    let metal = SpectralMedium::new(
        2,
        SourceRef::new(2, SourceKind::MeasuredCatalog).unwrap(),
        waves
            .into_iter()
            .enumerate()
            .map(|(i, w)| {
                BandSample::opaque_conductor(
                    WavelengthNm::new(w).unwrap(),
                    n([0.47, 0.82, 1.30][i]),
                    [4.84, 5.99, 7.11][i],
                )
                .unwrap()
            })
            .collect(),
    )
    .unwrap();
    let emitter = SourceRef::new(3, SourceKind::Hypothesis).unwrap();
    let profiles: BTreeMap<&str, [f64; 3]> = BTreeMap::from([
        (
            "white",
            [0.3906430601529703, 0.5066095356901082, 0.8823827658332673],
        ),
        ("blue", [0.3, 0., 0.]),
        ("green", [0., 0.38, 0.]),
        ("red", [0., 0., 0.95]),
        (
            "gray",
            [0.0455750236845132, 0.0591044458305126, 0.1029446560138812],
        ),
    ]);
    let mut bindings = BTreeMap::new();
    for obj in doc["nodes"].as_array().ok_or("nodes")? {
        let id = obj["id"].as_str().ok_or("id")?;
        let m = obj["material"].as_str().ok_or("material")?;
        let binding = match m {
            "glass" => LineSurface::SmoothDielectric(glass.clone()),
            "metal" => LineSurface::SmoothOpaqueConductor(metal.clone()),
            "black" => LineSurface::Black,
            source => LineSurface::Emitter {
                source: emitter,
                radiance: *profiles.get(source).ok_or("unknown source spectrum")?,
            },
        };
        bindings.insert(id.into(), binding);
    }
    let (w, h) = (w.parse()?, h.parse()?);
    let image = render_lines(&text, &bindings, w, h, 1)?;
    let mut output = BufWriter::new(std::fs::File::create_new(out)?);
    write!(output, "P6\n{w} {h}\n255\n")?;
    for rgba in image.rgba.as_chunks::<4>().0 {
        output.write_all(&rgba[..3])?;
    }
    output.flush()?;
    println!(
        "{} pixels; {} display-clipped pixels; max Y={}",
        image.xyz.len(),
        image.clipped_pixels,
        image.xyz.iter().map(|v| v[1]).fold(0., f64::max)
    );
    Ok(())
}
