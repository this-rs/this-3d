use serde_json::Value;
use this_3d_generation::Budget;
use this_3d_places::{
    dress::props,
    furnish::{
        LayoutBrief, Program,
        rich::{FinishStyle, RichBrief, generate, solve_model},
    },
    parcel_plan::ParcelInteriorPlan,
};

const SOURCE: &str = "nadir/1/front/15/16383/16384/13721/waterfront";
const B: Budget = Budget {
    conflicts: 60000,
    decisions: 100000,
    propagations: 10000000,
    steps: 20000000,
};
fn source(s: &str) -> Value {
    let data: Value =
        serde_json::from_str(include_str!("fixtures/waterfront-parcels.json")).unwrap();
    data["parcels"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["parcel_id"] == format!("{SOURCE}/{s}"))
        .unwrap()
        .clone()
}
fn brief(program: Program, groups: i32, aisle: i32, storage: i32, lights: i32) -> RichBrief {
    RichBrief {
        layout: LayoutBrief {
            program,
            min_groups: groups,
            min_aisle_mm: aisle,
            preferred_lane_start_mm: None,
        },
        min_storage: storage,
        min_lights: lights,
        min_knee_clear_mm: 640,
    }
}
#[test]
fn three_actual_source_programmes_have_verified_native_parts() {
    for (id, program, style, groups, aisle, storage, lights) in [
        (
            "1/2/1",
            Program::Cafe,
            FinishStyle::WarmTimber,
            4,
            1400,
            2,
            2,
        ),
        (
            "1/7/1",
            Program::Cafe,
            FinishStyle::PaleTimber,
            2,
            1500,
            2,
            1,
        ),
        (
            "1/2/2",
            Program::DiningWork,
            FinishStyle::PaleTimber,
            4,
            1600,
            3,
            2,
        ),
    ] {
        let raw = source(id);
        let room = generate(
            &raw,
            brief(program, groups, aisle, storage, lights),
            style,
            9,
            B,
            128,
        )
        .unwrap();
        assert_eq!(room.design.values.len(), 16);
        assert!(
            room.layout
                .groups
                .iter()
                .filter(|s| s.starts_with("table-"))
                .count()
                >= groups as usize
        );
        assert_eq!(room.receipt["source_parcel"], raw["parcel_id"]);
        let plan = ParcelInteriorPlan::read(&raw).unwrap();
        let support = if let Some(next) = plan.levels().get(1) {
            format!("{}/slab", plan.room_id(next.key).unwrap())
        } else {
            format!("{}/ceiling", plan.room_id(plan.levels()[0].key).unwrap())
        };
        assert_eq!(room.receipt["ceiling_support"], support);
        assert!(
            room.compiled
                .envelopes
                .iter()
                .any(|(id, b)| id == &support && b.min()[1] == plan.levels()[0].clear_height_mm)
        );
        assert_eq!(
            room.receipt["function_graph"]
                .get("prepare/service")
                .is_some(),
            program == Program::Cafe
        );

        let parts = room.receipt["native_parts"].as_array().unwrap();
        assert!(
            parts
                .iter()
                .all(|p| p["source_triangles_before_admission"].as_u64().unwrap()
                    == p["triangles"].as_u64().unwrap()
                        + p["retired_exact_zero_area_triangles"].as_u64().unwrap())
        );
        assert!(
            parts
                .iter()
                .filter(|p| p["authored_metric_chart"] == true)
                .all(|p| p["retired_exact_zero_area_triangles"] == 0)
        );
        assert!(
            parts
                .iter()
                .any(|p| p["retired_exact_zero_area_triangles"].as_u64().unwrap() > 0)
        );

        let check = |tag: &str| {
            parts
                .iter()
                .filter(|p| p["id"].as_str().unwrap().contains(tag))
                .count()
        };
        assert!(check("rolled-top") >= groups as usize);
        assert!(check("tapered-leg") >= groups as usize * 4);
        assert!(check("bowed-rail") >= groups as usize * 4);
        assert!(check("seat-shell") >= groups as usize * 2);
        assert!(check("storage-") >= storage as usize * 2);
        assert!(check("luminaire-") >= lights as usize * 2);
        assert!(room.receipt["entrance"]["open_width"].as_f64().unwrap() >= 0.9);
        let glb = this_3d_clusters::glb::read(&room.open_glb).unwrap();
        assert!(
            glb.triangles.len()
                > parts
                    .iter()
                    .map(|p| p["triangles"].as_u64().unwrap() as usize)
                    .sum::<usize>()
        );
    }
}
#[test]
fn wider_aisle_and_source_changed_program_are_not_prebaked_room_candidates() {
    let raw = source("1/2/2");
    let plan = ParcelInteriorPlan::read(&raw).unwrap();
    let shapes: Vec<_> = (9..13).map(props::crate_).collect();
    let a = solve_model(
        &plan,
        brief(Program::DiningWork, 2, 1400, 1, 1),
        9,
        B,
        &shapes,
    )
    .unwrap();
    let b = solve_model(
        &plan,
        brief(Program::DiningWork, 2, 1800, 3, 2),
        9,
        B,
        &shapes,
    )
    .unwrap();
    assert!(a.1.values[3] >= 1400 && b.1.values[3] >= 1800);
    assert!(b.1.values[6] >= 3 && b.1.values[10] > 0);
    assert_ne!(a.1.values, b.1.values);
    assert!(
        solve_model(
            &plan,
            brief(Program::DiningWork, 2, 9000, 3, 2),
            9,
            B,
            &shapes
        )
        .is_err()
    );
    assert!(
        solve_model(
            &plan,
            brief(Program::DiningWork, 2, 1400, 5, 1),
            9,
            B,
            &shapes
        )
        .is_err()
    );
}
