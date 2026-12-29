//! Programme controls layout; the style catalogue controls materials independently.
//! This is an explicit proposed fit-out, not furniture inferred from facade texture
//! or a claim of building-code compliance. Boxes are measured conservative envelopes.
use crate::interior::BoxMm;
use crate::parcel_plan::{ApertureKind, FixturePart, ParcelInteriorPlan};
use serde_json::{Value, json};

const WALK: i32 = 1200;
const DOOR: i32 = 900;
const HEIGHT: i32 = 2000;
const TABLE_WIDTH: i32 = 1200;
const GROUP_DEPTH: i32 = 1800;
const PITCH: i32 = 2100;
const COUNTER_DEPTH: i32 = 650;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Program {
    Cafe,
}

impl Program {
    /// Refuse mixed premises: a single cafe with other non-shop passages is supported
    /// but a parcel with a second shop needs a partitioned-space programme first.
    pub fn from_frontage(plan: &ParcelInteriorPlan, source: &Value) -> Result<Self, String> {
        if source["id"].as_str() != Some(plan.id()) {
            return Err("programme source identity differs from parcel".into());
        }
        let openings = source["frontage"]["openings"]
            .as_array()
            .ok_or("missing source programme")?;
        let shops: Vec<_> = openings.iter().filter(|o| o["name"].is_string()).collect();
        if shops.len() == 1 && shops[0]["cafe"].as_bool() == Some(true) {
            Ok(Self::Cafe)
        } else {
            Err("no supported single-cafe source programme".into())
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Clearance {
    pub id: String,
    pub bounds: BoxMm,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Layout {
    pub program: Program,
    pub level: u32,
    pub fixtures: Vec<FixturePart>,
    /// Connected empty strips with conservative body-clearance height.
    pub clearances: Vec<Clearance>,
    pub groups: Vec<String>,
}

impl Layout {
    /// Proposed fixture input for one accepted measured source parcel. The plan
    /// remains authoritative for the room, including apertures and all shell IDs.
    pub fn generate(plan: &ParcelInteriorPlan, program: Program) -> Result<Self, String> {
        let level = plan.levels().first().ok_or("empty parcel")?;
        if !level.fixtures.is_empty() {
            return Err("refusing to overwrite explicit existing fittings".into());
        }
        let [w, d] = plan.size_mm();
        let t = plan.wall_mm();
        let [left, right, front, back] = [t, w - t, t, d - t];
        let mid = (left + right) / 2;
        let [lane_l, lane_r] = [mid - WALK / 2, mid + WALK / 2];
        let counter_z = back - WALK - COUNTER_DEPTH;
        let counter_l = left + WALK;
        let counter_r = right - WALK;
        let front_end = front + WALK;
        let rear_start = counter_z - WALK;
        let row_left = left + (lane_l - left - TABLE_WIDTH) / 2;
        let row_right = lane_r + (right - lane_r - TABLE_WIDTH) / 2;
        if level.clear_height_mm < HEIGHT
            || lane_l - left < TABLE_WIDTH + 600
            || right - lane_r < TABLE_WIDTH + 600
            || counter_r - counter_l < 1600
            || rear_start - front_end < GROUP_DEPTH
            || level
                .apertures
                .iter()
                .filter(|a| a.kind == ApertureKind::Door)
                .count()
                == 0
        {
            return Err("insufficient measured cafe space or entrance".into());
        }
        let mut layout = Layout {
            program,
            level: level.key,
            fixtures: vec![],
            clearances: vec![],
            groups: vec![],
        };
        for a in level
            .apertures
            .iter()
            .filter(|a| a.kind == ApertureKind::Door)
        {
            if a.along_mm[1] - a.along_mm[0] < DOOR || a.y_mm[1] < HEIGHT {
                return Err("source door lacks required cafe passage".into());
            }
            layout.clear(
                format!("door/{}", a.source_id),
                a.along_mm[0],
                a.along_mm[1],
                0,
                front_end,
            )?;
        }
        layout.clear("entry".into(), left, right, front, front_end)?;
        layout.clear("central".into(), lane_l, lane_r, front_end, rear_start)?;
        layout.clear("counter-front".into(), left, right, rear_start, counter_z)?;
        layout.clear("service-left".into(), left, counter_l, counter_z, back)?;
        layout.clear("service-right".into(), counter_r, right, counter_z, back)?;
        layout.clear("staff".into(), left, right, counter_z + COUNTER_DEPTH, back)?;

        // Two opposing table/chair sets in each row; persistent IDs are tied to
        // physical locality (left/right and ascending depth), not array ordering.
        let rows = ((rear_start - front_end - GROUP_DEPTH) / PITCH + 1).min(3);
        for n in 0..rows {
            let z = front_end + 150 + n * PITCH;
            if z + GROUP_DEPTH - 100 > rear_start {
                return Err("row exceeds clear aisle".into());
            }
            for (side, x) in [("l", row_left), ("r", row_right)] {
                layout.table_set(&format!("{side}{n}"), x, z)?;
            }
        }
        layout.counter(counter_l, counter_r, counter_z)?;
        layout
            .fixtures
            .sort_by(|a, b| a.source_id.cmp(&b.source_id));
        layout.groups.sort();
        layout.clearances.sort_by(|a, b| a.id.cmp(&b.id));
        if layout.fixtures.len() > 128
            || layout.fixtures.iter().any(|f| {
                let [x, _, z] = f.bounds.min();
                let [u, y, v] = f.bounds.max();
                x < left
                    || u > right
                    || z < front
                    || v > back
                    || y > level.clear_height_mm
                    || layout
                        .clearances
                        .iter()
                        .any(|c| c.bounds.overlaps(&f.bounds))
            })
            || layout.fixtures.iter().enumerate().any(|(i, f)| {
                layout.fixtures[..i]
                    .iter()
                    .any(|g| g.bounds.overlaps(&f.bounds))
            })
        {
            return Err("generated fitting overlaps or blocks measured passage".into());
        }
        Ok(layout)
    }

    fn clear(&mut self, id: String, x: i32, u: i32, z: i32, v: i32) -> Result<(), String> {
        self.clearances.push(Clearance {
            id,
            bounds: BoxMm::new([x, 0, z], [u, HEIGHT, v])?,
        });
        Ok(())
    }
    fn part(
        &mut self,
        group: &str,
        name: &str,
        slot: &str,
        lo: [i32; 3],
        hi: [i32; 3],
    ) -> Result<(), String> {
        self.fixtures.push(FixturePart {
            source_id: format!("{group}/{name}"),
            material_slot: slot.into(),
            bounds: BoxMm::new(lo, hi)?,
        });
        Ok(())
    }
    fn legs(
        &mut self,
        g: &str,
        x: i32,
        z: i32,
        w: i32,
        d: i32,
        h: i32,
        s: i32,
        slot: &str,
    ) -> Result<(), String> {
        for (i, (a, b)) in [
            (x + 35, z + 35),
            (x + w - 35 - s, z + 35),
            (x + 35, z + d - 35 - s),
            (x + w - 35 - s, z + d - 35 - s),
        ]
        .into_iter()
        .enumerate()
        {
            self.part(g, &format!("leg{i}"), slot, [a, 0, b], [a + s, h, b + s])?;
        }
        Ok(())
    }
    fn table_set(&mut self, id: &str, x: i32, z: i32) -> Result<(), String> {
        let t = format!("table-{id}");
        self.groups.push(t.clone());
        let tz = z + 425;
        self.part(
            &t,
            "top",
            "tabletop",
            [x, 720, tz],
            [x + TABLE_WIDTH, 750, tz + 700],
        )?;
        self.legs(&t, x, tz, TABLE_WIDTH, 700, 720, 55, "frame")?;
        for (side, cz, back) in [("f", z - 125, false), ("b", tz + 825, true)] {
            let g = format!("chair-{id}{side}");
            self.groups.push(g.clone());
            let cx = x + (TABLE_WIDTH - 460) / 2;
            self.legs(&g, cx, cz, 460, 450, 430, 38, "frame")?;
            self.part(&g, "seat", "seat", [cx, 430, cz], [cx + 460, 470, cz + 450])?;
            let bz = if back { cz + 410 } else { cz };
            self.part(&g, "back", "seat", [cx, 470, bz], [cx + 460, 900, bz + 40])?;
        }
        Ok(())
    }
    fn counter(&mut self, x: i32, u: i32, z: i32) -> Result<(), String> {
        let g = "counter";
        self.groups.push(g.into());
        let top = 1030;
        let side = 30;
        self.part(
            g,
            "top",
            "worktop",
            [x, top, z],
            [u, 1070, z + COUNTER_DEPTH],
        )?;
        self.part(
            g,
            "left",
            "cabinet",
            [x, 0, z],
            [x + side, top, z + COUNTER_DEPTH],
        )?;
        self.part(
            g,
            "right",
            "cabinet",
            [u - side, 0, z],
            [u, top, z + COUNTER_DEPTH],
        )?;
        self.part(
            g,
            "front",
            "cabinet",
            [x + side, 0, z],
            [u - side, top, z + side],
        )?;
        self.part(
            g,
            "shelf",
            "cabinet",
            [x + side, 450, z + side],
            [u - side, 480, z + COUNTER_DEPTH],
        )?;
        Ok(())
    }
    /// Serialize only the proposed measured parts, to re-admit through the exact
    /// unchanged ParcelInteriorPlan parser (including duplicate/overlap checks).
    pub fn fixture_json(&self) -> Value {
        Value::Array(self.fixtures.iter().map(|f|json!({"source_id":f.source_id,"material_slot":f.material_slot,"min_mm":f.bounds.min(),"max_mm":f.bounds.max()})).collect())
    }
    pub fn receipt(&self) -> Value {
        json!({"program":"cafe","edition":"parcel-furnish/1","level":self.level,"groups":self.groups,"fixtures":self.fixture_json(),"clearances":self.clearances.iter().map(|a|json!({"id":a.id,"min_mm":a.bounds.min(),"max_mm":a.bounds.max()})).collect::<Vec<_>>()})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        dress::{Matter, Surface},
        interior::Finish,
        parcel_plan::ParcelFinishes,
    };
    use std::collections::{BTreeMap, BTreeSet};

    fn data() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/waterfront-parcels.json")).unwrap()
    }
    fn cafes() -> Vec<Value> {
        data()["parcels"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|p| {
                p["source"]["frontage"]["openings"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|o| o["cafe"] == true)
            })
            .cloned()
            .collect()
    }
    fn propose(item: &Value) -> (ParcelInteriorPlan, Layout) {
        let plan = ParcelInteriorPlan::read(item).unwrap();
        let program = Program::from_frontage(&plan, &item["source"]).unwrap();
        let layout = Layout::generate(&plan, program).unwrap();
        (plan, layout)
    }
    fn admitted(item: &Value, layout: &Layout) -> ParcelInteriorPlan {
        let mut item = item.clone();
        item["levels"][0]["fixtures"] = layout.fixture_json();
        ParcelInteriorPlan::read(&item).unwrap()
    }

    #[test]
    fn actual_two_cafes_fit_same_program_and_keep_real_passages() {
        let cafes = cafes();
        assert_eq!(cafes.len(), 2);
        for mut item in cafes {
            let (plan, layout) = propose(&item);
            let final_plan = admitted(&item, &layout);
            assert_eq!(final_plan.id(), plan.id());
            assert_eq!(final_plan.size_mm(), plan.size_mm());
            assert_eq!(final_plan.levels()[0].apertures, plan.levels()[0].apertures);
            assert_eq!(final_plan.frame(), plan.frame());
            assert!(
                layout
                    .groups
                    .iter()
                    .filter(|g| g.starts_with("table-"))
                    .count()
                    >= 2
            );
            assert_eq!(
                layout.groups.len(),
                3 * layout
                    .groups
                    .iter()
                    .filter(|g| g.starts_with("table-"))
                    .count()
                    + 1
            );
            // Independent clearance route oracle. Every source door reaches the entry strip,
            // then the centre, then counter approach, both side paths and staff strip.
            let clearance = |id: &str| {
                layout
                    .clearances
                    .iter()
                    .find(|c| c.id == id)
                    .unwrap()
                    .bounds
            };
            let spans = |a: BoxMm, b: BoxMm| {
                (0..3)
                    .map(|i| a.max()[i].min(b.max()[i]) - a.min()[i].max(b.min()[i]))
                    .collect::<Vec<_>>()
            };
            let connects = |a: BoxMm, b: BoxMm| {
                let p = spans(a, b);
                p[1] >= HEIGHT && ((p[0] >= DOOR && p[2] >= 0) || (p[2] >= DOOR && p[0] >= 0))
            };
            for a in plan.levels()[0]
                .apertures
                .iter()
                .filter(|a| a.kind == ApertureKind::Door)
            {
                let door = clearance(&format!("door/{}", a.source_id));
                assert_eq!([door.min()[0], door.max()[0]], a.along_mm);
                assert_eq!(door.min()[2], 0);
                assert!(connects(door, clearance("entry")));
            }
            for (a, b) in [
                ("entry", "central"),
                ("central", "counter-front"),
                ("counter-front", "service-left"),
                ("counter-front", "service-right"),
                ("service-left", "staff"),
                ("service-right", "staff"),
            ] {
                assert!(connects(clearance(a), clearance(b)), "{a} to {b}");
            }
            for c in &layout.clearances {
                for f in &layout.fixtures {
                    let p = spans(c.bounds, f.bounds);
                    assert!(p.iter().any(|&v| v <= 0));
                }
            }
            let ids: BTreeSet<_> = layout
                .fixtures
                .iter()
                .map(|f| final_plan.fixture_id(layout.level, &f.source_id).unwrap())
                .collect();
            assert_eq!(ids.len(), layout.fixtures.len());
            item["levels"][0]["front_apertures"]
                .as_array_mut()
                .unwrap()
                .reverse();
            item["source"]["frontage"]["openings"]
                .as_array_mut()
                .unwrap()
                .reverse();
            assert_eq!(layout, propose(&item).1);
            let mut reversed = layout.clone();
            reversed.fixtures.reverse();
            assert_eq!(final_plan, admitted(&item, &reversed));
            println!(
                "{}: {} groups, {} parts, {} clearance strips",
                plan.id(),
                layout.groups.len(),
                layout.fixtures.len(),
                layout.clearances.len()
            );
        }
    }

    #[test]
    fn refuses_undersize_or_unproven_program_and_existing_fittings() {
        let item = cafes().remove(0);
        let (plan, layout) = propose(&item);
        let mut bad = item.clone();
        bad["source"]["id"] = json!("different");
        assert!(Program::from_frontage(&plan, &bad["source"]).is_err());
        bad = item.clone();
        bad["source"]["frontage"]["openings"]
            .as_array_mut()
            .unwrap()
            .push(json!({"name":"other","cafe":false}));
        assert!(Program::from_frontage(&plan, &bad["source"]).is_err());
        assert!(Layout::generate(&admitted(&item, &layout), Program::Cafe).is_err());
        let mut small = item.clone();
        small["size_mm"] = json!([7819, 3500]);
        small["corners_m"] = json!(
            [[0, 0], [7819, 0], [7819, 3500], [0, 3500]].map(|[x, z]| plan.frame().chart_m(x, z))
        );
        let undersize = ParcelInteriorPlan::read(&small).unwrap();
        assert!(Layout::generate(&undersize, Program::Cafe).is_err());
        small = item.clone();
        for a in small["levels"][0]["front_apertures"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .filter(|a| a["kind"] == "door")
        {
            a["y_mm"][1] = json!(1900);
        }
        let low = ParcelInteriorPlan::read(&small).unwrap();
        assert!(Layout::generate(&low, Program::Cafe).is_err());
        // Other actual source shops are not cafes.
        for other in data()["parcels"].as_array().unwrap().iter().filter(|v| {
            v["parcel_id"] != item["parcel_id"]
                && !v["source"]["frontage"]["openings"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|o| o["cafe"] == true)
        }) {
            let p = ParcelInteriorPlan::read(other).unwrap();
            assert!(Program::from_frontage(&p, &other["source"]).is_err());
        }
    }

    #[test]
    fn actual_compiled_parts_match_envelopes_and_native_wood_pbr() {
        let item = cafes().remove(0);
        let (plan, layout) = propose(&item);
        let final_plan = admitted(&item, &layout);
        let plain = Matter::plain([0.6; 3], [0.6; 3]);
        let wood = Matter::plain([0.35, 0.19, 0.09], [0.35, 0.19, 0.09]).of(Surface::Wood, 0.6);
        let catalog = ParcelFinishes {
            slab: plain,
            top_ceiling: plain,
            corners: plain,
            walls: [Finish::Plain(plain); 4],
            fixtures: ["tabletop", "frame", "seat", "worktop", "cabinet"]
                .into_iter()
                .map(|slot| (slot.into(), Finish::Plain(wood)))
                .collect::<BTreeMap<_, _>>(),
        };
        let base = plan
            .shell(layout.level, &catalog)
            .unwrap()
            .compile()
            .unwrap();
        let actual = final_plan
            .shell(layout.level, &catalog)
            .unwrap()
            .compile()
            .unwrap();
        assert!(actual.envelopes.starts_with(&base.envelopes));
        assert_eq!(
            actual.envelopes.len() - base.envelopes.len(),
            layout.fixtures.len()
        );
        for f in &layout.fixtures {
            let id = final_plan.fixture_id(layout.level, &f.source_id).unwrap();
            let at = actual.ids.iter().position(|s| s == &id).unwrap();
            let part = &actual.dressing.parts[actual.dressing.stands[at].part];
            assert_eq!(part.matter.surface, Some(Surface::Wood));
            let (mut lo, mut hi) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
            for i in 0..part.mesh.count() {
                let p = (part.mesh.place(i) + actual.dressing.stands[at].spots[0].p).to_array();
                for j in 0..3 {
                    lo[j] = lo[j].min(p[j]);
                    hi[j] = hi[j].max(p[j]);
                }
            }
            for i in 0..3 {
                assert!((lo[i] * 1000. - f.bounds.min()[i] as f32).abs() < 0.1);
                assert!((hi[i] * 1000. - f.bounds.max()[i] as f32).abs() < 0.1);
            }
        }
        let raw = actual.glb(128).unwrap();
        let len = u32::from_le_bytes(raw[12..16].try_into().unwrap()) as usize;
        let doc: Value = serde_json::from_slice(&raw[20..20 + len]).unwrap();
        let wood: Vec<_> = doc["materials"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|m| m["extras"]["surface"] == "wood")
            .collect();
        assert!(wood.len() >= 2);
        for m in wood {
            assert!(
                m["normalTexture"]["index"].is_number()
                    && m["pbrMetallicRoughness"]["baseColorTexture"]["index"].is_number()
                    && m["pbrMetallicRoughness"]["metallicRoughnessTexture"]["index"].is_number()
            );
        }
        let read = this_3d_clusters::glb::read(&raw).unwrap();
        assert_eq!(read.triangles.len(), actual.dressing.triangles());
        assert!(read.pictures.len() >= 2);
    }
}
