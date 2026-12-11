//! External qualification oracle. Normal Rust builds and tests do not need
//! Node or the Obrain application. To opt in: set THIS_3D_REFERENCE_LAWS to
//! app/world/laws.js and THIS_3D_REFERENCE_STRUCTURES to the historical
//! web/src/structures.js at ref 221e5ff. Run:
//! cargo test --test structures_reference -- --ignored --nocapture.
use std::{env, process::Command};
use this_3d::structures::*;

// Test adapter only: Node calls the original functions directly. No copy of
// the laws, no npm dependencies, and no files written to the reference tree.
const READ_CASES: &str = r#"
import {pathToFileURL} from 'node:url';
const url = pathToFileURL(process.argv[1]);
const {G, beamCheck, columnCheck} = await import(url);
const {SUBSTANCES} = await import(new URL('./matter.js', url));
console.log(G, Object.keys(SUBSTANCES).length);
for (const [name, m] of Object.entries(SUBSTANCES)) {
  for (const kg of [0, 80, 5000, 1e6]) {
    for (const [length,side] of [[0.5,0.2],[3,0.1],[6,0.05]]) {
      const b = beamCheck(name,[length,side,side],kg), c = columnCheck(name,[side,length],kg);
      console.log(name, length, side, kg, m.rho, m.flexion ?? 0, m.compression ?? 0, m.E ?? 0,
        b.ok, b.stress, b.strength, c.ok, c.force, c.limit, c.mode);
    }
  }
}
"#;

fn reference_output(path_var: &str, script: &str) -> String {
    let path = env::var_os(path_var).unwrap_or_else(|| panic!("set {path_var}"));
    let output = Command::new("node")
        .args(["--input-type=module", "-e", script])
        .arg(path)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap()
}

#[test]
#[ignore = "requires Node and THIS_3D_REFERENCE_LAWS pointing at the independent Obrain laws.js"]
fn parity_with_obrain_laws() {
    let stdout = reference_output("THIS_3D_REFERENCE_LAWS", READ_CASES);
    let mut lines = stdout.lines();
    let (gravity, materials) = lines.next().unwrap().split_once(' ').unwrap();
    assert_eq!(gravity.parse::<f64>().unwrap(), GRAVITY_M_S2);
    let materials: usize = materials.parse().unwrap();
    assert!(materials > 0);
    let mut compared = 0;
    for row in lines {
        let v: Vec<_> = row.split_ascii_whitespace().collect();
        assert_eq!(v.len(), 15, "{row}");
        let num = |i: usize| v[i].parse::<f64>().unwrap();
        let same = |a: f64, b: f64| assert!((a - b).abs() <= 1e-12 * b.abs(), "{row}: {a} != {b}");
        // All legacy units (kg, MPa, GPa) are converted at this boundary.
        let load = LoadN(num(3) * GRAVITY_M_S2);
        let b = beam_check(
            RectangularBeam {
                span_m: num(1),
                width_m: num(2),
                height_m: num(2),
                density_kg_m3: num(4),
            },
            load,
            PressurePa(num(5) * 1e6),
        )
        .unwrap();
        same(b.stress_pa, num(9) * 1e6);
        same(b.strength_pa, num(10) * 1e6);
        assert_eq!(b.passes(), v[8].parse::<bool>().unwrap(), "{row}");
        let c = column_check(
            SquareColumn {
                side_m: num(2),
                height_m: num(1),
            },
            load,
            PressurePa(num(6) * 1e6),
            PressurePa(num(7) * 1e9),
        )
        .unwrap();
        same(c.force_n, num(12));
        same(c.limit_n, num(13));
        assert_eq!(c.passes(), v[11].parse::<bool>().unwrap(), "{row}");
        let mode = match v[14] {
            "écrasement" => ColumnMode::Crushing,
            "flambement" => ColumnMode::Buckling,
            other => panic!("unknown reference mode: {other}"),
        };
        assert_eq!(c.mode, mode, "{row}");
        compared += 2;
    }
    assert_eq!(compared, materials * 4 * 3 * 2);
    println!("{compared} beam/column comparisons against laws.js over {materials} materials.");
}

// No shearCheck in Obrain laws.js. Qualify against the verified J3 prototype
// separately, in addition to the hand-calculated Rust support/shear example.
#[test]
#[ignore = "requires Node and THIS_3D_REFERENCE_STRUCTURES pointing at structures.js at 221e5ff"]
fn shear_parity_with_j3_prototype() {
    let stdout = reference_output(
        "THIS_3D_REFERENCE_STRUCTURES",
        r#"
import {pathToFileURL} from 'node:url';
const {shearCheck} = await import(pathToFileURL(process.argv[1]));
for (const rho of [700, 7870]) for (const shear of [0.1, 8])
for (const size of [[2,.1,.2], [4,.05,.4]]) for (const kg of [0,100,1e6]) {
  const {ok,force,stress,strength} = shearCheck({rho,shear},size,kg);
  console.log(rho,shear,...size,kg,ok,force,stress,strength);
}
"#,
    );
    let mut compared = 0;
    for row in stdout.lines() {
        let v: Vec<_> = row.split_ascii_whitespace().collect();
        assert_eq!(v.len(), 10, "{row}");
        let num = |i: usize| v[i].parse::<f64>().unwrap();
        let same = |a: f64, b: f64| assert!((a - b).abs() <= 1e-12 * b.abs(), "{row}: {a} != {b}");
        let check = shear_check(
            RectangularBeam {
                density_kg_m3: num(0),
                span_m: num(2),
                width_m: num(3),
                height_m: num(4),
            },
            LoadN(num(5) * GRAVITY_M_S2),
            PressurePa(num(1) * 1e6),
        )
        .unwrap();
        same(check.support_force_n, num(7));
        same(check.stress.stress_pa, num(8) * 1e6);
        same(check.stress.strength_pa, num(9) * 1e6);
        assert_eq!(
            check.stress.passes(),
            v[6].parse::<bool>().unwrap(),
            "{row}"
        );
        compared += 1;
    }
    assert_eq!(compared, 24);
    println!("{compared} shear comparisons against J3 structures.js.");
}
