//! The part of a person that runs on a graphics card, as texts any engine takes in: how a skin, an eye, a hair answer to a light, what they are made of from very near, and the
//! program that moves a face. Nothing in them belongs to an engine: they are functions, whose names begin with `living_`, that it calls from its own passes.

/// How skin, eyes and hair answer to a light (`living_skin`, `living_through`, `living_spread`, `living_hair`, `living_eye_light`).
pub const LIGHT: &str = include_str!("../gpu/light.wgsl");
/// What they are made of (`living_pores`, `living_plates`, `living_folds`, `living_eye`, `living_mouth`, `living_cloth`). It reads a noise that the engine provides: `living_noise`.
pub const SURFACE: &str = include_str!("../gpu/surface.wgsl");
/// The program that moves a skin and its hair: entry points `skin` and `hairs`.
pub const MOVE: &str = include_str!("../gpu/move.wgsl");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn these_texts_read_and_are_sound() {
        let noise = "fn living_noise(at: vec2f, across: f32) -> vec4f { return vec4f(fract(at), across, 0.5); }\n";
        for (name, text) in [
            ("light", LIGHT.to_owned()),
            ("surface", format!("{noise}{SURFACE}")),
            ("both", format!("{LIGHT}{noise}{SURFACE}")),
            ("move", MOVE.to_owned()),
        ] {
            let m = naga::front::wgsl::parse_str(&text)
                .unwrap_or_else(|e| panic!("{name}: {}", e.emit_to_string(&text)));
            naga::valid::Validator::new(
                naga::valid::ValidationFlags::all(),
                naga::valid::Capabilities::all(),
            )
            .validate(&m)
            .unwrap_or_else(|e| panic!("{name}: {}", e.emit_to_string(&text)));
        }
        let m = naga::front::wgsl::parse_str(MOVE).unwrap();
        assert_eq!(
            m.entry_points
                .iter()
                .map(|e| e.name.as_str())
                .collect::<Vec<_>>(),
            ["skin", "hairs"]
        );
    }
}
