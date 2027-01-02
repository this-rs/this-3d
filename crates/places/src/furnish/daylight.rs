//! Relative overcast radiance shared by the atelier and native parcel captures.
//! Background and specular misses use air.wgsl. The diffuse walker in
//! cells.wgsl takes two irradiances and tests visibility against the real room.
use serde_json::{Value, json};
use std::f64::consts::PI;

const ZENITH: [f64; 3] = [0.45, 0.52, 0.62];
const HORIZON: [f64; 3] = [0.24, 0.28, 0.34];
const GROUND: [f64; 3] = [0.09, 0.10, 0.12];

pub(super) fn sky() -> Value {
    json!({"mode":"gradient", "zenith":ZENITH, "horizon":HORIZON, "ground":GROUND})
}

// Integrate the cosine-weighted hemisphere, mu = |direction.y|. The radiance
// in air.wgsl varies as (2 asin(mu) / pi)^power away from the horizon.
fn irradiance(pole: [f64; 3], horizon: [f64; 3], power: f64) -> [f32; 4] {
    const N: usize = 1024;
    let weight = (0..N)
        .map(|i| {
            let mu = (i as f64 + 0.5) / N as f64;
            2. * mu * (2. * mu.asin() / PI).powf(power)
        })
        .sum::<f64>()
        / N as f64;
    let rgb = |i: usize| (PI * (horizon[i] + weight * (pole[i] - horizon[i]))) as f32;
    [rgb(0), rgb(1), rgb(2), 1.]
}

/// Native light block for bounced, open interiors. Each miss contributes once.
/// Use the actual apertures for occlusion and keep authored indoor lamps.
/// No solar disc, extra window spots, measured lux or exposure compensation.
pub fn overcast() -> Value {
    let [r, g, b] = HORIZON;
    json!({
        "sun": [0,1,0,0], "sunlight": [0,0,0,0],
        "above": irradiance(ZENITH, HORIZON, 0.6),
        "below": irradiance(GROUND, HORIZON, 0.4),
        "behind": [r,g,b,1],
        "environment": {"toneMapping":"photograph-hdr", "sky":sky()},
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn diffuse_misses_integrate_the_visible_overcast_once() {
        let light = overcast();
        let sky = &light["environment"]["sky"];
        assert_eq!(sky["mode"], "gradient");
        assert_eq!(light["environment"]["toneMapping"], "photograph-hdr");
        assert_eq!(light["sunlight"], json!([0, 0, 0, 0]));
        for (field, pole, exponent) in [("above", "zenith", 0.6), ("below", "ground", 0.4)] {
            for c in 0..3 {
                // Independent quadrature in elevation, including solid angle.
                let h = sky["horizon"][c].as_f64().unwrap();
                let p = sky[pole][c].as_f64().unwrap();
                let step = PI / (2. * 4096.);
                let expected = (0..4096)
                    .map(|i| {
                        let a = (i as f64 + 0.5) * step;
                        (h + (p - h) * (a * 2. / PI).powf(exponent)) * a.sin() * a.cos()
                    })
                    .sum::<f64>()
                    * step
                    * 2.
                    * PI;
                assert!((light[field][c].as_f64().unwrap() - expected).abs() < 3e-6);
                assert_eq!(light["behind"][c], sky["horizon"][c]);
            }
        }
        let uniform = irradiance([1.; 3], [1.; 3], 0.6);
        assert_eq!(uniform, [PI as f32, PI as f32, PI as f32, 1.]);
    }
}
