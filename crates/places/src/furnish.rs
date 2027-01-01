//! Programme controls layout; the style catalogue controls materials independently.
//! This is an explicit proposed fit-out, not furniture inferred from facade texture
//! or a claim of building-code compliance. Boxes are measured conservative envelopes.
use crate::design_choice::{ChoiceModel, Refusal as ChoiceRefusal, Resolved};
use crate::interior::BoxMm;
use crate::parcel_plan::{ApertureKind, FixturePart, ParcelInteriorPlan};
use serde_json::{Value, json};
use this_3d_generation::Budget;
use this_3d_generation::StageRefusal;

pub mod daylight;
pub mod rich;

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
    /// Explicit non-commercial dining/work programme; never inferred from shop signage.
    DiningWork,
}

impl Program {
    fn has_counter(self) -> bool {
        matches!(self, Self::Cafe)
    }
    fn name(self) -> &'static str {
        match self {
            Self::Cafe => "cafe",
            Self::DiningWork => "dining-work",
        }
    }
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

/// A bounded request in the source parcel's integer-millimetre chart. An
/// aisle width is a design constraint, not a building-code certification.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LayoutBrief {
    pub program: Program,
    pub min_groups: i32,
    pub min_aisle_mm: i32,
    pub preferred_lane_start_mm: Option<i32>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LayoutRefusal {
    Invalid(String),
    /// Refuted means the declared finite discrete design domain was proved
    /// impossible, not that every imaginable building layout is impossible.
    Choice(ChoiceRefusal),
}
impl From<String> for LayoutRefusal {
    fn from(value: String) -> Self {
        Self::Invalid(value)
    }
}
impl From<ChoiceRefusal> for LayoutRefusal {
    fn from(value: ChoiceRefusal) -> Self {
        Self::Choice(value)
    }
}
impl From<StageRefusal<LayoutRefusal>> for LayoutRefusal {
    fn from(value: StageRefusal<LayoutRefusal>) -> Self {
        match value {
            StageRefusal::Choice(e) => Self::Choice(e),
            StageRefusal::Unknown => Self::Choice(ChoiceRefusal::Unknown),
            StageRefusal::Construction(e) | StageRefusal::Measurement(e) => e,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConstrainedLayout {
    pub layout: Layout,
    pub design: Resolved,
}
impl ConstrainedLayout {
    pub fn receipt(&self) -> Value {
        let v = &self.design.values;
        let mut receipt = self.layout.receipt();
        receipt["design"] = json!({
            "engine": "this-inert-generator::cdcl_open",
            "left": v[0] == 1, "right": v[1] == 1,
            "aisle_start_mm": v[2], "aisle_width_mm": v[3],
            "rows": v[4], "first_row_z_mm": v[5],
            "variables": self.design.variables, "clauses": self.design.clauses,
            "scope": "verified finite-domain design and measured envelope/route admission"
        });
        receipt
    }
}
const LEFT: usize = 0;
const RIGHT: usize = 1;
const LANE: usize = 2;
const WIDE: usize = 3;
const ROWS: usize = 4;
const FIRST: usize = 5;
const SIDE_ROOM: i32 = TABLE_WIDTH + 600;

impl Layout {
    /// Proposed fixture input for one accepted measured source parcel. The plan
    /// remains authoritative for the room, including apertures and all shell IDs.
    pub fn generate(plan: &ParcelInteriorPlan, program: Program) -> Result<Self, String> {
        // Historical baseline remains available and intentionally café-only.
        if program != Program::Cafe {
            return Err("baseline supports one fixed cafe programme only".into());
        }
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
        let rows = ((rear_start - front_end - GROUP_DEPTH) / PITCH + 1).min(3);
        Self::emit(
            plan,
            program,
            [lane_l, lane_r],
            [Some(row_left), Some(row_right)],
            rows,
            front_end + 150,
        )
    }

    /// The same source-owned shell and functional group geometry as the
    /// baseline, but solve topology and metric placements before emitting
    /// them. No complete room is pre-enumerated; only local relations over six
    /// independent variables are passed to the existing shared solver.
    pub fn generate_constrained(
        plan: &ParcelInteriorPlan,
        brief: LayoutBrief,
        seed: u64,
        budget: Budget,
    ) -> Result<ConstrainedLayout, LayoutRefusal> {
        let invalid = |s: &str| LayoutRefusal::Invalid(s.into());
        let level = plan
            .levels()
            .first()
            .ok_or_else(|| invalid("empty parcel"))?;
        if !level.fixtures.is_empty() {
            return Err(invalid("refusing to overwrite explicit existing fittings"));
        }
        if !(1..=6).contains(&brief.min_groups)
            || !(WALK..=64_000).contains(&brief.min_aisle_mm)
            || level.clear_height_mm < HEIGHT
            || !level.apertures.iter().any(|a| a.kind == ApertureKind::Door)
            || level
                .apertures
                .iter()
                .filter(|a| a.kind == ApertureKind::Door)
                .any(|a| a.along_mm[1] - a.along_mm[0] < DOOR || a.y_mm[1] < HEIGHT)
        {
            return Err(invalid(
                "invalid programme, entrance or requested clearance",
            ));
        }
        let [w, depth] = plan.size_mm();
        let t = plan.wall_mm();
        let [left, right, front, back] = [t, w - t, t, depth - t];
        let front_end = front + WALK;
        let rear_start = if brief.program.has_counter() {
            if right - left < 2 * WALK + 1600 {
                return Err(invalid(
                    "insufficient measured space for the programme worktop and approaches",
                ));
            }
            back - 2 * WALK - COUNTER_DEPTH
        } else {
            back - WALK
        };
        // Bounded integer-mm critical positions, independent of topology:
        // extreme, centred and exactly at each required group margin. No
        // spatial grid is rounded after solving.
        let mut widths = vec![brief.min_aisle_mm];
        for extra in [100, 200, 400] {
            if brief.min_aisle_mm + extra <= 64_000 {
                widths.push(brief.min_aisle_mm + extra);
            }
        }
        let mut lanes = Vec::new();
        for &wide in &widths {
            lanes.extend([
                left,
                left + SIDE_ROOM,
                (left + right - wide) / 2,
                right - wide - SIDE_ROOM,
                right - wide,
            ]);
        }
        if let Some(lane) = brief.preferred_lane_start_mm
            && (left..=right).contains(&lane)
        {
            lanes.push(lane);
        }
        lanes.retain(|&x| (left..=right).contains(&x));
        lanes.sort_unstable();
        lanes.dedup();
        let mut starts = vec![
            front_end + 125,
            front_end + 150,
            front_end + 200,
            front_end + 300,
        ];
        for n in 0..3 {
            let end = rear_start - (GROUP_DEPTH - 100) - n * PITCH;
            if end >= front_end + 125 && end <= back {
                starts.push(end);
            }
        }
        starts.sort_unstable();
        starts.dedup();
        let mut m = ChoiceModel::new(vec![
            vec![0, 1],
            vec![0, 1],
            lanes,
            widths,
            vec![1, 2, 3],
            starts,
        ])?;
        m.require(&[LEFT, RIGHT, ROWS], |v| {
            (v[0] + v[1]) * v[2] >= brief.min_groups
        })?;
        m.require(&[LANE, WIDE], |v| v[0] >= left && v[0] + v[1] <= right)?;
        m.require(&[LEFT, LANE], |v| v[0] == 0 || v[1] - left >= SIDE_ROOM)?;
        m.require(&[RIGHT, LANE, WIDE], |v| {
            v[0] == 0 || right - v[1] - v[2] >= SIDE_ROOM
        })?;
        m.require(&[FIRST, ROWS], |v| {
            v[0] - 125 >= front_end && v[0] + (v[1] - 1) * PITCH + GROUP_DEPTH - 100 <= rear_start
        })?;
        // Wishes are not a promise of optimality. Legacy centre/first row
        // are preferred, but can change to satisfy the measured request.
        let preferred = [
            1,
            1,
            brief
                .preferred_lane_start_mm
                .unwrap_or((left + right - brief.min_aisle_mm) / 2),
            brief.min_aisle_mm,
            ((rear_start - front_end - GROUP_DEPTH) / PITCH + 1).clamp(1, 3),
            front_end + 150,
        ];
        let context = (plan, brief);
        let checked = m.resolve_for(context, &preferred, seed, budget)?;
        let measured = checked.realize(
            &context,
            |design| {
                // Re-evaluate the geometric constraints independently of the clauses.
                (|| -> Result<Layout, LayoutRefusal> {
                    let [l, r, lane_l, wide, rows, first_z]: [i32; 6] = design
                        .values
                        .as_slice()
                        .try_into()
                        .map_err(|_| invalid("wrong length of measured design"))?;
                    let lane_r = lane_l + wide;
                    if ![0, 1].contains(&l)
                        || ![0, 1].contains(&r)
                        || !(1..=3).contains(&rows)
                        || (l + r) * rows < brief.min_groups
                        || lane_l < left
                        || lane_r > right
                        || wide < brief.min_aisle_mm
                        || (l != 0 && lane_l - left < SIDE_ROOM)
                        || (r != 0 && right - lane_r < SIDE_ROOM)
                        || first_z - 125 < front_end
                        || first_z + (rows - 1) * PITCH + GROUP_DEPTH - 100 > rear_start
                    {
                        return Err(LayoutRefusal::Choice(ChoiceRefusal::Unverified));
                    }
                    let row_left = (l == 1).then(|| left + (lane_l - left - TABLE_WIDTH) / 2);
                    let row_right = (r == 1).then(|| lane_r + (right - lane_r - TABLE_WIDTH) / 2);
                    let layout = Self::emit(
                        plan,
                        brief.program,
                        [lane_l, lane_r],
                        [row_left, row_right],
                        rows,
                        first_z,
                    )?;
                    Ok(layout)
                })()
                .into()
            },
            |(plan, brief), design, layout| {
                // Measure actual generated envelopes and route graph, not the solver's
                // wishes. This is still a static placement/clearance certificate only.
                layout.verify_constrained_realization(plan, *brief, design)
            },
        )?;
        let (layout, ()) = measured.into_parts();
        Ok(ConstrainedLayout {
            layout,
            design: checked.resolved().clone(),
        })
    }

    fn verify_constrained_realization(
        &self,
        plan: &ParcelInteriorPlan,
        brief: LayoutBrief,
        design: &Resolved,
    ) -> Result<(), LayoutRefusal> {
        let [l, r, lane, width, rows, _]: [i32; 6] = design
            .values
            .as_slice()
            .try_into()
            .map_err(|_| ChoiceRefusal::Unverified)?;
        let level = plan.levels().first().ok_or(ChoiceRefusal::Unverified)?;
        if self.program != brief.program
            || self.level != level.key
            || self
                .groups
                .iter()
                .filter(|x| x.starts_with("table-"))
                .count() as i32
                != (l + r) * rows
        {
            return Err(ChoiceRefusal::Unverified.into());
        }
        let central = self
            .clearances
            .iter()
            .find(|c| c.id == "central")
            .ok_or(ChoiceRefusal::Unverified)?;
        if central.bounds.min()[0] != lane
            || central.bounds.dimensions()[0] != width
            || width < brief.min_aisle_mm
        {
            return Err(ChoiceRefusal::Unverified.into());
        }
        let [w, d] = plan.size_mm();
        let t = plan.wall_mm();
        if self.fixtures.iter().enumerate().any(|(i, f)| {
            let lo = f.bounds.min();
            let hi = f.bounds.max();
            lo[0] < t
                || lo[1] < 0
                || lo[2] < t
                || hi[0] > w - t
                || hi[1] > level.clear_height_mm
                || hi[2] > d - t
                || self.clearances.iter().any(|c| c.bounds.overlaps(&f.bounds))
                || self.fixtures[..i]
                    .iter()
                    .any(|g| g.source_id == f.source_id || g.bounds.overlaps(&f.bounds))
        }) {
            return Err(ChoiceRefusal::Unverified.into());
        }
        self.connected_clearances()?;
        Ok(())
    }

    fn emit(
        plan: &ParcelInteriorPlan,
        program: Program,
        lane: [i32; 2],
        sides: [Option<i32>; 2],
        rows: i32,
        first_z: i32,
    ) -> Result<Self, String> {
        Self::emit_with_rear(plan, program, lane, sides, rows, first_z, 0)
    }

    fn emit_with_rear(
        plan: &ParcelInteriorPlan,
        program: Program,
        [lane_l, lane_r]: [i32; 2],
        [row_left, row_right]: [Option<i32>; 2],
        rows: i32,
        first_z: i32,
        storage_depth: i32,
    ) -> Result<Self, String> {
        let level = plan.levels().first().ok_or("empty parcel")?;
        let [w, d] = plan.size_mm();
        let t = plan.wall_mm();
        let [left, right, front, back] = [t, w - t, t, d - t];
        let counter_z = back - WALK - COUNTER_DEPTH;
        let counter_l = left + WALK;
        let counter_r = right - WALK;
        let front_end = front + WALK;
        let rear_start = if program.has_counter() {
            counter_z - WALK
        } else {
            back - WALK - storage_depth
        };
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
        if program.has_counter() {
            layout.clear("counter-front".into(), left, right, rear_start, counter_z)?;
            layout.clear("service-left".into(), left, counter_l, counter_z, back)?;
            layout.clear("service-right".into(), counter_r, right, counter_z, back)?;
            layout.clear("staff".into(), left, right, counter_z + COUNTER_DEPTH, back)?;
        } else {
            // Same functional table-group and entrance/aisle construction; no
            // commercial counter or staff role is invented for residential use.
            layout.clear("rear".into(), left, right, rear_start, back - storage_depth)?;
        }

        // Stable IDs follow side and ordinal in the same source room.
        for n in 0..rows {
            let z = first_z + n * PITCH;
            if z - 125 < front_end || z + GROUP_DEPTH - 100 > rear_start {
                return Err("row exceeds clear aisle".into());
            }
            for (side, x) in [("l", row_left), ("r", row_right)] {
                if let Some(x) = x {
                    layout.table_set(&format!("{side}{n}"), x, z)?;
                }
            }
        }
        if program.has_counter() {
            layout.counter(counter_l, counter_r, counter_z)?;
        }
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

    fn connected_clearances(&self) -> Result<(), String> {
        let entry = self
            .clearances
            .iter()
            .position(|c| c.id == "entry")
            .ok_or("missing source entry clearance")?;
        let mut seen = vec![false; self.clearances.len()];
        seen[entry] = true;
        let mut stack = vec![entry];
        while let Some(i) = stack.pop() {
            let a = self.clearances[i].bounds;
            for (j, c) in self.clearances.iter().enumerate() {
                if seen[j] {
                    continue;
                }
                let b = c.bounds;
                let [x, y, z] = std::array::from_fn(|k| {
                    a.max()[k].min(b.max()[k]) - a.min()[k].max(b.min()[k])
                });
                if y >= HEIGHT && ((x >= DOOR && z >= 0) || (z >= DOOR && x >= 0)) {
                    seen[j] = true;
                    stack.push(j);
                }
            }
        }
        if seen.iter().all(|&x| x) {
            Ok(())
        } else {
            Err("disconnected measured clearance".into())
        }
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
        [x, z]: [i32; 2],
        [w, d]: [i32; 2],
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
        self.legs(&t, [x, tz], [TABLE_WIDTH, 700], 720, 55, "frame")?;
        for (side, cz, back) in [("f", z - 125, false), ("b", tz + 825, true)] {
            let g = format!("chair-{id}{side}");
            self.groups.push(g.clone());
            let cx = x + (TABLE_WIDTH - 460) / 2;
            self.legs(&g, [cx, cz], [460, 450], 430, 38, "frame")?;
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
        json!({"program":self.program.name(),"edition":"parcel-furnish/1","level":self.level,"groups":self.groups,"fixtures":self.fixture_json(),"clearances":self.clearances.iter().map(|a|json!({"id":a.id,"min_mm":a.bounds.min(),"max_mm":a.bounds.max()})).collect::<Vec<_>>()})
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

    const DESIGN_BUDGET: Budget = Budget {
        conflicts: 60_000,
        decisions: 100_000,
        propagations: 10_000_000,
        steps: 20_000_000,
    };
    fn brief(program: Program, min_groups: i32, min_aisle_mm: i32) -> LayoutBrief {
        LayoutBrief {
            program,
            min_groups,
            min_aisle_mm,
            preferred_lane_start_mm: None,
        }
    }
    fn narrow_source() -> Value {
        json!({
            "edition":"parcel-interior/1", "parcel_id":"synthetic-narrow-layout",
            "size_mm":[4600,8400], "wall_mm":200, "slab_mm":200, "top_ceiling_mm":200,
            "frame":{"origin_m":[0.,0.],"x":[1.,0.],"z":[0.,1.]},
            "corners_m":[[0.,0.],[4.6,0.],[4.6,8.4],[0.,8.4]],
            "levels":[{"key":0,"elevation_mm":0,"clear_height_mm":2500,
                "front_apertures":[{"source_id":"entry-door","kind":"door","along_mm":[2400,3300],"y_mm":[0,2100]}],
                "fixtures":[]}]
        })
    }
    #[test]
    fn constrained_topology_reuses_actual_parcels_and_admits_named_metric_parts() {
        for item in cafes() {
            let plan = ParcelInteriorPlan::read(&item).unwrap();
            let b = brief(
                Program::from_frontage(&plan, &item["source"]).unwrap(),
                2,
                WALK,
            );
            let one = Layout::generate_constrained(&plan, b, 9, DESIGN_BUDGET).unwrap();
            assert_eq!(
                one,
                Layout::generate_constrained(&plan, b, 9, DESIGN_BUDGET).unwrap()
            );
            let admitted = admitted(&item, &one.layout);
            assert_eq!(plan.id(), admitted.id());
            assert_eq!(plan.frame(), admitted.frame());
            assert_eq!(plan.levels()[0].apertures, admitted.levels()[0].apertures);
            assert!(one.design.variables > 0 && one.design.clauses > 0);
            assert_eq!(
                one.layout
                    .groups
                    .iter()
                    .filter(|s| s.starts_with("table-"))
                    .count() as i32,
                (one.design.values[0] + one.design.values[1]) * one.design.values[4]
            );
            let central = one
                .layout
                .clearances
                .iter()
                .find(|c| c.id == "central")
                .unwrap();
            assert_eq!(central.bounds.dimensions()[0], one.design.values[3]);
            // Re-admission above checked actual source fixture bounds and overlap.
            one.layout.connected_clearances().unwrap();
        }
    }
    #[test]
    fn one_row_recovers_narrow_source_and_impossible_domain_is_proved() {
        let item = narrow_source();
        let plan = ParcelInteriorPlan::read(&item).unwrap();
        assert!(Layout::generate(&plan, Program::Cafe).is_err());
        let b = brief(Program::Cafe, 1, WALK);
        let one = Layout::generate_constrained(&plan, b, 9, DESIGN_BUDGET).unwrap();
        assert_eq!(one.design.values[0] + one.design.values[1], 1);
        assert_eq!(one.design.values[4], 1);
        assert_eq!(one.layout.fixtures.len(), 22);
        let admitted_plan = admitted(&item, &one.layout);
        assert_eq!(admitted_plan.frame(), plan.frame());
        assert_eq!(
            admitted_plan.levels()[0].apertures,
            plan.levels()[0].apertures
        );
        one.layout.connected_clearances().unwrap();
        assert_eq!(
            Layout::generate_constrained(&plan, brief(Program::Cafe, 2, WALK), 9, DESIGN_BUDGET),
            Err(LayoutRefusal::Choice(ChoiceRefusal::Refuted))
        );
        let mut low = item.clone();
        low["levels"][0]["front_apertures"][0]["along_mm"] = json!([2400, 3299]);
        let low_plan = ParcelInteriorPlan::read(&low).unwrap();
        assert!(matches!(
            Layout::generate_constrained(&low_plan, b, 9, DESIGN_BUDGET),
            Err(LayoutRefusal::Invalid(_))
        ));
    }
    #[test]
    fn explicit_dining_work_uses_same_groups_and_wider_clearance_changes_design() {
        let item = narrow_source();
        let plan = ParcelInteriorPlan::read(&item).unwrap();
        let a = Layout::generate_constrained(
            &plan,
            brief(Program::DiningWork, 2, WALK),
            9,
            DESIGN_BUDGET,
        )
        .unwrap();
        let b = Layout::generate_constrained(
            &plan,
            brief(Program::DiningWork, 2, 1700),
            9,
            DESIGN_BUDGET,
        )
        .unwrap();
        assert_eq!(a.layout.program, Program::DiningWork);
        assert!(!b.layout.groups.iter().any(|g| g == "counter"));
        assert!(!b.layout.clearances.iter().any(|c| c.id == "staff"));
        assert!(b.layout.clearances.iter().any(|c| c.id == "rear"));
        assert!(b.design.values[3] >= 1700);
        assert_ne!(a.design.values, b.design.values);
        for v in [a, b] {
            admitted(&item, &v.layout);
            v.layout.connected_clearances().unwrap();
        }
    }

    #[test]
    fn constrained_room_native_glb_and_clusters_use_the_same_geometry_across_styles() {
        // Use both actual source programmes and an independent explicit
        // narrow-room dining/work brief. No generated plan replaces a real
        // source parcel's shell, chart or openings.
        let mut cases: Vec<_> = cafes()
            .into_iter()
            .map(|item| (item, Program::Cafe))
            .collect();
        cases.push((narrow_source(), Program::DiningWork));
        for (item, program) in cases {
            let plan = ParcelInteriorPlan::read(&item).unwrap();
            let fit =
                Layout::generate_constrained(&plan, brief(program, 2, 1400), 9, DESIGN_BUDGET)
                    .unwrap();
            let admitted_plan = admitted(&item, &fit.layout);
            assert_eq!(plan.id(), admitted_plan.id());
            assert_eq!(plan.frame(), admitted_plan.frame());
            assert_eq!(
                plan.levels()[0].apertures,
                admitted_plan.levels()[0].apertures
            );
            let shell_matter = Matter::plain([0.6; 3], [0.6; 3]);
            let styles = [
                Matter::plain([0.35, 0.19, 0.09], [0.35, 0.19, 0.09]).of(Surface::Wood, 0.6),
                Matter::plain([0.55, 0.50, 0.44], [0.55, 0.50, 0.44]).of(Surface::CutStone, 0.6),
            ];
            let mut glbs = Vec::new();
            let mut geometry = Vec::new();
            for fixture_matter in styles {
                let catalog = ParcelFinishes {
                    slab: shell_matter,
                    top_ceiling: shell_matter,
                    corners: shell_matter,
                    walls: [Finish::Plain(shell_matter); 4],
                    fixtures: ["tabletop", "frame", "seat", "worktop", "cabinet"]
                        .into_iter()
                        .map(|slot| (slot.into(), Finish::Plain(fixture_matter)))
                        .collect::<BTreeMap<_, _>>(),
                };
                let base = plan
                    .shell(fit.layout.level, &catalog)
                    .unwrap()
                    .compile()
                    .unwrap();
                let actual = admitted_plan
                    .shell(fit.layout.level, &catalog)
                    .unwrap()
                    .compile()
                    .unwrap();
                assert!(actual.envelopes.starts_with(&base.envelopes));
                assert_eq!(
                    actual.envelopes.len() - base.envelopes.len(),
                    fit.layout.fixtures.len()
                );
                for f in &fit.layout.fixtures {
                    let id = admitted_plan
                        .fixture_id(fit.layout.level, &f.source_id)
                        .unwrap();
                    let at = actual.ids.iter().position(|s| s == &id).unwrap();
                    let stand = &actual.dressing.stands[at];
                    let part = &actual.dressing.parts[stand.part];
                    assert_eq!(part.matter.surface, fixture_matter.surface);
                    let (mut lo, mut hi) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
                    for i in 0..part.mesh.count() {
                        let p = (part.mesh.place(i) + stand.spots[0].p).to_array();
                        for j in 0..3 {
                            lo[j] = lo[j].min(p[j]);
                            hi[j] = hi[j].max(p[j]);
                        }
                    }
                    for j in 0..3 {
                        assert!((lo[j] * 1000. - f.bounds.min()[j] as f32).abs() < 0.1);
                        assert!((hi[j] * 1000. - f.bounds.max()[j] as f32).abs() < 0.1);
                    }
                }
                let raw = actual.glb(128).unwrap();
                let read = this_3d_clusters::glb::read(&raw).unwrap();
                assert_eq!(read.triangles.len(), actual.dressing.triangles());
                assert!(!read.pictures.is_empty());
                let packed = this_3d_clusters::cook(
                    &read.source(),
                    this_3d_clusters::Options {
                        step: 0.0001,
                        threads: 1,
                        ..Default::default()
                    },
                )
                .unwrap();
                assert!(!packed.parts().nodes.is_empty() && !packed.parts().clusters.is_empty());
                // Compare exact geometric triangles independent of material
                // grouping, retaining cyclic winding and f32 bits. This is
                // geometry/PBR admission, not a rendered-pixel certificate.
                let mut triangles: Vec<_> = read
                    .triangles
                    .iter()
                    .map(|tri| {
                        let p = tri.map(|i| read.positions[i as usize].map(f32::to_bits));
                        let j = (0..3).min_by_key(|&j| p[j]).unwrap();
                        [p[j], p[(j + 1) % 3], p[(j + 2) % 3]]
                    })
                    .collect();
                triangles.sort_unstable();
                geometry.push(triangles);
                glbs.push(raw);
            }
            assert_eq!(
                geometry[0],
                geometry[1],
                "style changed geometric triangles for {}",
                plan.id()
            );
            assert_ne!(
                glbs[0], glbs[1],
                "style failed to affect actual material-bearing GLB"
            );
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
