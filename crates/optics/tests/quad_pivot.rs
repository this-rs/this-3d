use this_3d_optics::primary_surfaces;
const SOURCE: &str = include_str!("fixtures/rotated-quad.json");
const SIZE: usize = 100;

fn near(a: f32, b: f32) -> bool {
    (a - b).abs() <= 2e-6
}

fn matches_analytic_rectangle(source: &str) -> bool {
    let report = primary_surfaces(source, SIZE as u32, SIZE as u32).unwrap();
    // Independently computed from a centered 2x4m XY quad, scaled to 3x2m
    // and turned 90° around its remote hinge. At 5m with FOV 90°, each
    // pixel spans 0.1m. Pixel centers strictly avoid every edge.
    (0..SIZE).all(|row| {
        (0..SIZE).all(|col| {
            let at = row * SIZE + col;
            let expected = (40..60).contains(&col) && (35..65).contains(&row);
            if expected {
                report[at] == 2 && near(f32::from_bits(report[SIZE * SIZE + at]), 5.0)
            } else {
                report[at] == 0
            }
        })
    })
}

#[test]
fn shared_quad_keeps_its_rotated_pivot_axis_and_finite_extent() {
    assert!(matches_analytic_rectangle(SOURCE));
    let mut wrong_axis: serde_json::Value = serde_json::from_str(SOURCE).unwrap();
    wrong_axis["nodes"][1]["primitive"] = serde_json::json!({"kind":"plane","width":2,"depth":4});
    assert!(!matches_analytic_rectangle(&wrong_axis.to_string()));
    let mut wrong_pivot: serde_json::Value = serde_json::from_str(SOURCE).unwrap();
    wrong_pivot["nodes"][1]["position"] = serde_json::json!([1.5, 10, 0]);
    assert!(!matches_analytic_rectangle(&wrong_pivot.to_string()));
}
