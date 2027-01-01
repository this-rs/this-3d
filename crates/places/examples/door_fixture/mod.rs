//! Exact closed/open owner cells from the real parcel. Source IDs kept separately
//! because the native document grammar uses bounded local IDs.
use glam::DVec3;
use serde_json::{Value, json};
use this_3d_places::{
    opening::{
        Brief, TimberStyle, generate,
        partition::{OwnerKind, owners},
    },
    parcel_plan::ParcelInteriorPlan,
};
pub fn emit(parcel: &str, aperture: &str, style: TimberStyle) -> Result<(), String> {
    let f: Value =
        serde_json::from_str(include_str!("../../tests/fixtures/waterfront-parcels.json"))
            .map_err(|e| e.to_string())?;
    let raw = f["parcels"]
        .as_array()
        .ok_or("parcels")?
        .iter()
        .find(|r| r["parcel_id"] == parcel)
        .ok_or("source")?;
    let plan = ParcelInteriorPlan::read(raw)?;
    let admitted = generate(Brief::from_frontage(raw, &plan, 0, aperture, style)?)
        .map_err(|e| format!("{e:?}"))?;
    let owners = owners(&admitted)?;
    let mut all = vec![];
    for o in owners {
        let kind = match o.kind() {
            OwnerKind::Frame => "frame",
            OwnerKind::Left => "left",
            OwnerKind::Right => "right",
        };
        let mut cells = vec![];
        for p in o.partitions() {
            for (ordinal, cell) in p.cells().iter().enumerate() {
                cells.push(json!({
                    "sourcePart": p.source_part_id(),
                    "ordinal": ordinal,
                    "points": cell.vertices(),
                    "triangles": cell.triangles(),
                    "volumeM3": cell.volume_m3(),
                }));
            }
        }
        let pull = if kind == "left" {
            let handle = o
                .partitions()
                .iter()
                .find(|p| p.source_part_id().ends_with("/pull-in"))
                .ok_or("source handle")?;
            let part = o
                .parts()
                .iter()
                .zip(o.part_ids())
                .find(|(_, id)| id.as_str() == handle.source_part_id())
                .ok_or("source handle mesh")?
                .0;
            if part.mesh.count() != 96 {
                return Err("unexpected source handle rings".into());
            }
            let vertices = (0..part.mesh.count())
                .map(|i| part.mesh.place(i).as_dvec3())
                .collect::<Vec<_>>();
            let v = [0, 2, 3, 5]
                .iter()
                .flat_map(|&r| vertices[r * 16..r * 16 + 16].iter().copied())
                .sum::<DVec3>()
                / 64.;
            let cell = handle
                .cells()
                .iter()
                .max_by(|a, b| a.volume_m3().total_cmp(&b.volume_m3()))
                .ok_or("handle cell")?;
            let contact = cell
                .vertices()
                .iter()
                .map(|p| DVec3::from_array(p.map(f64::from)))
                .sum::<DVec3>()
                / cell.vertices().len() as f64;
            json!({"sourcePart":handle.source_part_id(),"void":v.to_array(),"contact":contact.to_array()})
        } else {
            Value::Null
        };
        all.push(json!({
            "id": kind, "sourceOwner": o.id(), "closed": o.pose(0.)?,
            "middle": o.pose(std::f64::consts::FRAC_PI_4)?,
            "open": o.pose(std::f64::consts::FRAC_PI_2)?,
            "cells": cells, "pullWitness": pull,
        }));
    }
    println!(
        "{}",
        json!({
            "format": "native-door-cells/1", "source": f["source_commit"],
            "parcel": raw["parcel_id"], "aperture": aperture, "owners": all,
        })
    );
    Ok(())
}
