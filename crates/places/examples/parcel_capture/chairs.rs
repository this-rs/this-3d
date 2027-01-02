//! Compose the two real chairs of each table. Their ten-axis models fit in
//! the shared 24-axis budget as a pair. Tables have no cross-table cut rules.
use serde_json::{Value, json};
use std::collections::BTreeMap;
use this_3d_generation::{
    Budget,
    choice::{Refusal, Resolved},
};
use this_3d_places::{
    chair::{self, Brief, Design},
    furnish::Layout,
    interior::BoxMm,
};

const SEED: u64 = 17;
const BUDGET: Budget = Budget {
    conflicts: 60_000,
    decisions: 100_000,
    propagations: 10_000_000,
    steps: 20_000_000,
};

pub(super) struct Chair {
    pub group: String,
    pub envelope: BoxMm,
    pub parts: Vec<chair::Part>,
    pub solver: Value,
}

fn allocation(layout: &Layout, group: &str) -> Result<BoxMm, String> {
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
        return Err(format!("{group} allocation would block passage"));
    }
    Ok(envelope)
}

fn brief(bounds: BoxMm) -> Brief {
    let [width, height, depth] = bounds.dimensions();
    Brief {
        footprint_mm: [width, depth],
        height_mm: height,
        seat_width_at_least_mm: 380,
        seat_depth_at_least_mm: 340,
        seat_height_mm: [420, 460],
        support_mm: [100, 100],
        seed: SEED,
    }
}

fn pair(
    names: [&str; 2],
    briefs: [Brief; 2],
    budget: Budget,
) -> Result<([Design; 2], Resolved), Refusal> {
    let model = Design::pair((names[0], briefs[0]), (names[1], briefs[1]))?;
    let solution = model.solve(SEED, budget)?;
    let back = Design::from_solution(&solution, names[0])?;
    let front = Design::from_solution(&solution, names[1])?;
    Ok(([back, front], solution.witness().clone()))
}

pub(super) fn resolve(layout: &Layout) -> Result<(Vec<Chair>, Vec<Value>), String> {
    let mut slots = BTreeMap::new();
    for group in layout.groups.iter().filter(|g| g.starts_with("chair-")) {
        let bounds = allocation(layout, group)?;
        if slots.values().any(|b| bounds.overlaps(b))
            || slots.insert(group.as_str(), bounds).is_some()
        {
            return Err(format!("duplicate or overlapping chair allocation {group}"));
        }
    }
    let mut chairs = Vec::new();
    let mut pairs = Vec::new();
    for table in &layout.groups {
        let Some(id) = table.strip_prefix("table-") else {
            continue;
        };
        let names = [format!("chair-{id}b"), format!("chair-{id}f")];
        let mut take = |name: &str| {
            slots
                .remove(name)
                .ok_or_else(|| format!("{table} lacks {name}"))
        };
        let bounds = [take(&names[0])?, take(&names[1])?];
        let briefs = bounds.map(brief);
        let (designs, solve) = pair(names.each_ref().map(String::as_str), briefs, BUDGET)
            .map_err(|e| format!("{table} chair pair refused: {e:?}"))?;
        let m = solve.metrics;
        let reference = format!("#/chair_pairs/{}/metrics", pairs.len());
        pairs.push(json!({
            "table": table, "groups": names, "engine": "this-inert-generator::cdcl_open",
            "seed": SEED, "axes": solve.values.len(), "variables": solve.variables,
            "clauses": solve.clauses, "common_seat_height_mm": designs[0].seat_height_mm(),
            "metrics": {"conflicts":m.conflicts, "decisions":m.decisions,
                        "propagations":m.propagations, "steps":m.steps}
        }));
        for (i, design) in designs.into_iter().enumerate() {
            // The local model counts and dimensions belong to this projection.
            // Its work counters belong to the joint solve. Store them once.
            let mut solver = design.receipt();
            solver["metrics"] = json!({"$ref": reference});
            chairs.push(Chair {
                group: names[i].clone(),
                envelope: bounds[i],
                parts: chair::parts(&design, briefs[i])?,
                solver,
            });
        }
    }
    if chairs.is_empty() || !slots.is_empty() {
        return Err("missing or unpaired chair allocation".into());
    }
    // Preserve the original bank order, including per-part material variation.
    chairs.sort_by(|a, b| a.group.cmp(&b.group));
    Ok((chairs, pairs))
}

#[cfg(test)]
mod tests {
    use super::*;
    use this_3d_places::{furnish::Program, parcel_plan::ParcelInteriorPlan};

    fn waterfront() -> Layout {
        let data: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/waterfront-parcels.json"))
                .unwrap();
        let raw = data["parcels"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["parcel_id"] == "nadir/1/front/15/16383/16384/13721/waterfront/1/2/1")
            .unwrap();
        let plan = ParcelInteriorPlan::read(raw).unwrap();
        let program = Program::from_frontage(&plan, &raw["source"]).unwrap();
        Layout::generate(&plan, program).unwrap()
    }

    #[test]
    fn four_joint_solves_preserve_the_eight_native_chairs() {
        let layout = waterfront();
        let (chairs, pairs) = resolve(&layout).unwrap();
        assert_eq!((chairs.len(), pairs.len()), (8, 4));
        let doc = json!({"chair_pairs":pairs});
        let groups: Vec<_> = layout
            .groups
            .iter()
            .filter(|s| s.starts_with("chair-"))
            .collect();
        assert_eq!(groups, chairs.iter().map(|c| &c.group).collect::<Vec<_>>());
        for (n, (pair, row)) in pairs.iter().zip(chairs.chunks_exact(2)).enumerate() {
            assert_eq!(pair["groups"], json!([row[0].group, row[1].group]));
            assert_eq!(pair["axes"], 20);
            assert_eq!(pair["variables"], 94);
            assert_eq!(pair["clauses"], 1490);
            assert!(pair["metrics"]["steps"].as_u64().unwrap() > 0);
            for c in row {
                let key = c.solver["metrics"]["$ref"]
                    .as_str()
                    .unwrap()
                    .strip_prefix('#')
                    .unwrap();
                assert_eq!(key, format!("/chair_pairs/{n}/metrics"));
                assert_eq!(doc.pointer(key), Some(&pair["metrics"]));
                assert_eq!(
                    c.solver["dimensions_mm"]["seat_height"],
                    pair["common_seat_height_mm"]
                );
                let b = brief(allocation(&layout, &c.group).unwrap());
                let original = Design::solve(b).unwrap();
                assert_eq!(
                    c.solver["dimensions_mm"],
                    original.receipt()["dimensions_mm"]
                );
                let expected = chair::parts(&original, b).unwrap();
                assert_eq!(c.parts.len(), 9);
                assert_eq!(c.parts.len(), expected.len());
                assert_eq!(
                    c.parts.iter().map(|p| p.mesh.triangles()).sum::<usize>(),
                    13_420
                );
                for (p, q) in c.parts.iter().zip(&expected) {
                    assert_eq!((&p.name, p.slot), (&q.name, q.slot));
                    assert_eq!(p.chart_quality, q.chart_quality);
                    assert!(p.mesh == q.mesh);
                }
            }
        }
        eprintln!(
            "{} independent joint solves, {} native chairs, 9 pieces and 13420 triangles per chair",
            pairs.len(),
            chairs.len()
        );
    }

    #[test]
    fn missing_or_blocked_allocations_and_unresolved_pairs_refuse() {
        let mut layout = waterfront();
        let names = ["chair-l0b", "chair-l0f"];
        let area = allocation(&layout, names[0]).unwrap();
        let b = brief(area);
        let low = Brief {
            seat_height_mm: [420; 2],
            ..b
        };
        let high = Brief {
            seat_height_mm: [460; 2],
            ..b
        };
        assert!(Design::solve(low).is_ok() && Design::solve(high).is_ok());
        assert_eq!(
            pair(names, [low, high], BUDGET).unwrap_err(),
            Refusal::Refuted
        );
        let empty = Budget {
            conflicts: 0,
            decisions: 0,
            propagations: 0,
            steps: 0,
        };
        assert_eq!(pair(names, [b; 2], empty).unwrap_err(), Refusal::Unknown);
        let mut blocked = layout.clone();
        blocked.clearances[0].bounds = area;
        assert!(resolve(&blocked).is_err());
        layout.groups.retain(|name| name != names[0]);
        assert!(resolve(&layout).is_err());
    }
}
