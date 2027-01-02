//! Bake a People sheet to static head vertices and a blink for the Nadir LOD packer.
//! cargo run --release -p this-3d-people --example portrait -- sheet.json head.json
use serde_json::json;
use this_3d_people::{
    design::Design,
    hair,
    model::{LANDMARKS, Model, Part},
    zones,
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let mut d = Design::read(&std::fs::read_to_string(
        args.next().ok_or("expected a design sheet")?,
    )?)?;
    let out = args.next().ok_or("expected an output file")?;
    d.finish.body = false;
    let p = d.person()?;
    // The lip seal, nose, jaw and brows are landmarks of the fitted identity,
    // before subdivision. This keeps placement independent of packed vertex order.
    let model = Model::shipped();
    let landmarks = LANDMARKS.map(|index| {
        let i = index as usize;
        let mut v = model.neutral[i];
        for (mode, weight) in model.modes.iter().zip(p.genes.shape) {
            v += mode[i] * weight;
        }
        v.to_array()
    });
    let h = &p.genes.hair;
    let dye = hair::dye(h.brown, h.red).lerp(glam::Vec3::splat(0.4), h.grey);
    let skin = p
        .skins
        .iter()
        .zip([Part::Face, Part::Scalp])
        .map(|((m, maps, _), part)| {
            let mut blink = vec![glam::Vec3::ZERO; m.places.len()];
            for (name, shape) in p.names.iter().zip(&m.shapes) {
                if name.starts_with("eyeBlink") {
                    for (&i, delta) in shape.at.iter().zip(&shape.places) {
                        blink[i as usize] += *delta;
                    }
                }
            }
            let vertices = m
                .places
                .iter()
                .zip(&m.uv)
                .zip(&blink)
                .zip(&m.normals)
                .map(|(((v, uv), delta), n)| {
                    let sample = |image: &image::RgbImage| {
                        let side = image.width();
                        let [x, y] = uv
                            .to_array()
                            .map(|u| ((u * side as f32) as u32).min(side - 1));
                        image.get_pixel(x, y).0
                    };
                    let [r, g, b] = sample(&maps.colour);
                    let [ao, rough, _] = sample(&maps.sheet);
                    // Project the same People masks used by strand growth onto the fitted
                    // head. Coverage replaces individual fibres below a pixel.
                    let zone = zones::place(part, *uv * zones::SIDE, *v * 100.0, h.gone);
                    let beard = if p.genes.sex > 0.0 {
                        zone.beard * (h.beard * 290.0).min(1.0)
                    } else {
                        0.0
                    };
                    let cover = (zone.brow * h.brows)
                        .max(zone.scalp * (h.sides * 220.0).min(1.0))
                        .max(beard);
                    json!([
                        v.x,
                        v.y,
                        v.z,
                        r,
                        g,
                        b,
                        ao,
                        rough,
                        delta.x,
                        delta.y,
                        delta.z,
                        cover.min(1.0),
                        n.x,
                        n.y,
                        n.z
                    ])
                })
                .collect::<Vec<_>>();
            json!({"vertices": vertices, "indices": m.indices})
        })
        .collect::<Vec<_>>();
    let eyes = p
        .eyes
        .iter()
        .map(|(_, b)| {
            let vertices = b
                .places
                .iter()
                .zip(b.colours(p.genes.iris))
                .zip(&b.normals)
                .map(|((v, c), n)| [v.x, v.y, v.z, c.x, c.y, c.z, n.x, n.y, n.z])
                .collect::<Vec<_>>();
            json!({"vertices":vertices, "indices":b.indices})
        })
        .collect::<Vec<_>>();
    let result =
        json!({"landmarks":&landmarks[..], "skin":skin, "eyes":eyes,"hair":dye.to_array()});
    serde_json::to_writer(
        std::io::BufWriter::new(std::fs::File::create(out)?),
        &result,
    )?;
    Ok(())
}
