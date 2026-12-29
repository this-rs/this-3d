//! Export one actual waterfront parcel's measured shell through the shared native cooker.
//! Reproducible: source waterfrontLots() at 3787fb059, persistent parcel ID selected by argument.
//! Usage: cargo run --release --locked -p this-3d-places --example parcel_capture -- /absolute/folder 'nadir/1/front/15/16383/16384/13721/waterfront/1/2/1'
//! Then run crates/clusters-gpu/example frames with that scene.json.
//! The opening plan is a candidate from real frontage bays, not the old decorative facade;
//! the palette and two lights are explicit capture inputs, not an already wired city runtime.
//! The first capture admits one-storey parcels only so every slab is present, including the ceiling.

use glam::{
    Vec3,
    camera::rh::{proj::directx::perspective_infinite_reverse, view::look_at_mat4},
};
use serde_json::json;
use this_3d_clusters::{Options, cook, glb as read, pictures};
use this_3d_places::{
    chair::{self, Brief, Design},
    dress::{Beam, Lamp, Matter, Part as DressPart, Seen, Spot, Stand, Surface},
    furnish::{Layout, LayoutBrief, Program},
    interior::{BoxMm, Face, Finish},
    parcel_plan::{ParcelFinishes, ParcelInteriorPlan},
};
use this_inert_generator::cdcl_open::Budget;

/// How many lamps are lit, the nearest to the eye; how many frames are drawn; the picture.
const LAMPS: usize = 12;
const FRAMES: usize = 16;
const SIZE: (u32, u32) = (1280, 720);

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (to, parcel_id, furnished, resolved_chairs, planned) = match args.as_slice() {
        [to, parcel_id] => (to, parcel_id, false, false, None),
        [to, parcel_id, programme] if programme == "cafe" => (to, parcel_id, true, false, None),
        [to, parcel_id, programme] if programme == "cafe-resolved" => {
            (to, parcel_id, true, true, None)
        }
        [to, parcel_id, programme] if programme == "cafe-planned" => {
            (to, parcel_id, true, true, Some(Program::Cafe))
        }
        [to, parcel_id, programme] if programme == "dining-work-planned" => {
            (to, parcel_id, true, true, Some(Program::DiningWork))
        }
        _ => {
            return Err("parcel_capture folder parcel_id (choose a one-storey parcel from waterfront-parcels.json; optional cafe, cafe-resolved, cafe-planned or explicit dining-work-planned programme)".into());
        }
    };
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../tests/fixtures/waterfront-parcels.json"))
            .map_err(|e| e.to_string())?;
    let item = fixture["parcels"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["parcel_id"] == *parcel_id)
        .ok_or("unknown source parcel")?;
    let initial = ParcelInteriorPlan::read(item)?;
    let solved_layout = planned
        .map(|program| {
            if program == Program::Cafe {
                Program::from_frontage(&initial, &item["source"])?;
            }
            Layout::generate_constrained(
                &initial,
                LayoutBrief {
                    program,
                    min_groups: if program == Program::Cafe { 4 } else { 2 },
                    min_aisle_mm: 1400,
                    preferred_lane_start_mm: None,
                },
                9,
                Budget {
                    conflicts: 60_000,
                    decisions: 100_000,
                    propagations: 10_000_000,
                    steps: 20_000_000,
                },
            )
            .map_err(|e| format!("room design refused: {e:?}"))
        })
        .transpose()?;
    let layout = if let Some(solved) = &solved_layout {
        Some(solved.layout.clone())
    } else {
        furnished
            .then(|| {
                Program::from_frontage(&initial, &item["source"])
                    .and_then(|program| Layout::generate(&initial, program))
            })
            .transpose()?
    };
    let mut fitted = item.clone();
    if let Some(layout) = &layout {
        let level = fitted["levels"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|l| l["key"] == layout.level)
            .ok_or("missing fitting level")?;
        level["fixtures"] = layout.fixture_json();
        if resolved_chairs {
            level["fixtures"]
                .as_array_mut()
                .unwrap()
                .retain(|p| !p["source_id"].as_str().unwrap_or("").starts_with("chair-"));
        }
    }
    let plan = ParcelInteriorPlan::read(&fitted)?;
    let [level] = plan.levels() else {
        return Err("this first capture requires a complete one-storey parcel".into());
    };
    let [w, d] = plan.size_mm().map(|n| n as f32 * 0.001);
    let h = level.clear_height_mm as f32 * 0.001;
    let stone = Matter::plain([0.35, 0.312, 0.262], [0.35, 0.312, 0.262])
        .of(Surface::CutStone, 1.5)
        .from(1);
    let plain = Matter::plain([0.72, 0.68, 0.62], [0.72, 0.68, 0.62]);
    let wood = Matter::plain([0.35, 0.19, 0.09], [0.35, 0.19, 0.09]).of(Surface::Wood, 0.6);
    let catalog = ParcelFinishes {
        slab: wood,
        top_ceiling: plain,
        corners: stone,
        walls: [
            Finish::Masonry {
                matter: stone,
                face: Face::PosZ,
                seed: 42,
            },
            Finish::Plain(plain),
            Finish::Plain(plain),
            Finish::Plain(plain),
        ],
        fixtures: [
            ("tabletop", [0.46, 0.28, 0.13], 0.44),
            ("frame", [0.19, 0.10, 0.045], 0.56),
            ("seat", [0.34, 0.19, 0.08], 0.51),
            ("worktop", [0.29, 0.16, 0.07], 0.39),
            ("cabinet", [0.24, 0.125, 0.065], 0.60),
        ]
        .into_iter()
        .map(|(slot, colour, roughness)| {
            let mut m = Matter::plain(colour, colour).of(Surface::Wood, 0.6);
            m.roughness = roughness;
            (slot.into(), Finish::Plain(m))
        })
        .collect(),
    };
    let mut interior = plan.shell(level.key, &catalog)?;
    let opening = level
        .apertures
        .first()
        .ok_or("source frontage is missing aperture")?;
    let x = (opening.along_mm[0] + opening.along_mm[1]) as f32 * 0.0005;
    let y = (opening.y_mm[0] + opening.y_mm[1]) as f32 * 0.0005;
    // Explicit, reproducible capture lighting; not decoration from the original city producer.
    interior.lamps.push(Lamp {
        place: Vec3::new(w * 0.5, h - 0.2, d * 0.6),
        colour: [3.5, 2.9, 2.2],
        radius: 0.12,
        reach: 12.,
        room: None,
    });
    interior.beams.push(Beam {
        place: Vec3::new(x, y, -0.4),
        toward: Vec3::new(0., -0.25, 1.).normalize(),
        colour: [2.1, 2.6, 3.5],
        reach: 14.,
        edge: 0.88,
        radius: 0.35,
    });
    let (eye, at) = (
        Vec3::new(w * 0.83, 1.55, d * 0.69),
        Vec3::new(w * 0.45, 1.25, 0.),
    );
    let mut compiled = interior.compile()?;
    let mut chair_receipts = Vec::new();
    if resolved_chairs {
        let layout = layout
            .as_ref()
            .ok_or("resolved chairs need the admitted cafe layout")?;
        for group in layout.groups.iter().filter(|g| g.starts_with("chair-")) {
            // Derive the allocation from the actual original layout group, not
            // an invented room. No original part or passage is resized.
            let prefix = format!("{group}/");
            let mut lo = [i32::MAX; 3];
            let mut hi = [i32::MIN; 3];
            for f in layout
                .fixtures
                .iter()
                .filter(|p| p.source_id.starts_with(&prefix))
            {
                for i in 0..3 {
                    lo[i] = lo[i].min(f.bounds.min()[i]);
                    hi[i] = hi[i].max(f.bounds.max()[i]);
                }
            }
            let envelope = BoxMm::new(lo, hi)?;
            if layout
                .clearances
                .iter()
                .any(|c| c.bounds.overlaps(&envelope))
                || layout
                    .fixtures
                    .iter()
                    .any(|f| !f.source_id.starts_with(&prefix) && f.bounds.overlaps(&envelope))
            {
                return Err("chair group allocation would block passage".into());
            }
            let brief = Brief {
                footprint_mm: [hi[0] - lo[0], hi[2] - lo[2]],
                height_mm: hi[1] - lo[1],
                seat_width_at_least_mm: 380,
                seat_depth_at_least_mm: 340,
                seat_height_mm: [420, 460],
                support_mm: [100, 100],
                seed: 17,
            };
            let design =
                Design::solve(brief).map_err(|e| format!("chair resolution refused: {e:?}"))?;
            let pieces = chair::parts(&design, brief)?;
            let centre = Vec3::new(
                (hi[0] + lo[0]) as f32 * 0.0005,
                lo[1] as f32 * 0.001,
                (hi[2] + lo[2]) as f32 * 0.0005,
            );
            let turn = if group.ends_with('f') {
                std::f32::consts::PI
            } else {
                0.0
            };
            let mut named = Vec::new();
            for part in pieces {
                let slot = catalog
                    .fixtures
                    .get(part.slot)
                    .ok_or("missing chair matter")?;
                let Finish::Plain(matter) = *slot else {
                    return Err("chair requires solid catalogue matter".into());
                };
                let id = format!("{group}/{}", part.name);
                named.push(json!({"id":id,"triangles":part.mesh.triangles(),"metric_uv_singular_range":[part.chart_quality.minimum,part.chart_quality.maximum]}));
                let k = compiled.dressing.parts.len();
                compiled.dressing.parts.push(DressPart {
                    mesh: part.mesh,
                    matter,
                });
                compiled.dressing.stands.push(Stand {
                    part: k,
                    spots: vec![Spot {
                        p: centre,
                        turn,
                        scale: Vec3::ONE,
                        tone: 0.5,
                    }],
                    shadow: true,
                    range: [0.0, 100.0],
                    seen: Seen::Always,
                });
                compiled.ids.push(id);
            }
            compiled.envelopes.push((group.clone(), envelope));
            chair_receipts.push(json!({"group":group,"allocation_mm":{"min":lo,"max":hi},"turn":turn,"parts":named,"solver":design.receipt()}));
        }
        if chair_receipts.is_empty() {
            return Err("no resolved chair in source layout".into());
        }
    }
    let raw = compiled.glb(2048)?;
    let place = compiled.dressing;
    let surface = read::read(&raw)?;
    let cooked = cook(&surface.source(), Options::default()).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    std::fs::write(
        format!("{to}/source.json"),
        serde_json::to_string_pretty(item).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    if let Some(layout) = &layout {
        let mut receipt = solved_layout
            .as_ref()
            .map(|s| s.receipt())
            .unwrap_or_else(|| layout.receipt());
        if resolved_chairs {
            receipt["chair_box_fixtures_are_allocations_only"] = json!(true);
            receipt["resolved_chairs"] = json!(chair_receipts);
        }
        std::fs::write(
            format!("{to}/furnishing.json"),
            serde_json::to_string_pretty(&receipt).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
    }
    std::fs::write(format!("{to}/place.glb"), raw).map_err(|e| e.to_string())?;
    std::fs::write(format!("{to}/place.clus"), cooked.bytes()).map_err(|e| e.to_string())?;
    let file = std::fs::File::create(format!("{to}/place.pics")).map_err(|e| e.to_string())?;
    pictures::cut(
        &surface.pictures,
        pictures::Options::default(),
        &mut std::io::BufWriter::new(file),
    )
    .map_err(|e| e.to_string())?;

    let mut lamps: Vec<(f32, serde_json::Value)> = place.lamps.iter().map(|l| (l.place.distance(eye), json!({"position": l.place.to_array(), "color": l.colour, "intensity": 1.0, "distance": l.reach, "decay": 2.0, "radius": l.radius, "castsShadow": true}))).collect();
    lamps.extend(place.beams.iter().map(|b| (b.place.distance(eye), json!({"position": b.place.to_array(), "color": b.colour, "intensity": 1.0, "distance": b.reach, "decay": 2.0, "radius": b.radius, "castsShadow": true, "direction": b.toward.to_array(), "angle": b.edge.acos().to_degrees(), "penumbra": 1.0}))));
    lamps.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (width, height) = SIZE;
    let (fov, near) = (60f32.to_radians(), 0.05);
    let clip = perspective_infinite_reverse(fov, width as f32 / height as f32, near)
        * look_at_mat4(eye, at, Vec3::Y);
    let view = json!({"clip": clip.to_cols_array(), "eye": eye.to_array(), "focal": height as f32 / 2.0 / (fov / 2.0).tan(), "near": near, "steady": true, "bounced": true, "whole": true, "calm": false});
    let mut views = vec![view; FRAMES];
    views[FRAMES - 1]["calm"] = json!(true);
    let scene = json!({
        "files": ["place.clus"], "pictures": "place.pics", "width": width, "height": height, "rooms": {"near": 8192, "leaves": 1024},
        "things": [{"surface": 0, "rows": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], "matter": 0}],
        "matters": surface.matters.iter().map(|m| json!({"baseColor": m.base_color, "roughness": m.roughness, "metallic": m.metallic, "ior": m.ior, "emissive": m.emissive, "picture": m.picture})).collect::<Vec<_>>(),
        "lamps": lamps.into_iter().take(LAMPS).map(|l| l.1).collect::<Vec<_>>(),
        "light": {"sun": [0, 1, 0, 0], "sunlight": [0, 0, 0, 0], "above": [0.004, 0.004, 0.004, 1], "below": [0.004, 0.004, 0.004, 1], "behind": [0, 0, 0, 1], "environment": {"toneMapping": "photograph"}},
        "views": views,
    });
    std::fs::write(format!("{to}/scene.json"), scene.to_string()).map_err(|e| e.to_string())?;
    println!("{} triangles; {to}/scene.json", surface.triangles.len());
    Ok(())
}
