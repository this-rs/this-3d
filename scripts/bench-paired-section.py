#!/usr/bin/env python3
"""Compare matched section metrics via separately built, pinned executables.

Requires this-3d's section wire operation and a compatible external CAD CLI
(verified with Sculta bdf85539a2b458ba50e2acd92ec8a15d3bbc048b).
No model calls, comparative token counts, timing or implicit filesystem access.
"""
import argparse
from hashlib import sha256
import json
from math import isclose
from pathlib import Path
import re
import subprocess


def run(executable, args, data):
    return json.loads(subprocess.run(
        [str(executable.resolve()), *args], input=data, text=True,
        capture_output=True, check=True, timeout=30,
    ).stdout)


def build_and_section(ours, other, offset):
    plate = {"op": "box", "size": [8, 6, 2]}
    bore = {"op": "box", "size": [3, 2, 4], "at": [offset, 0, 0]}
    edit = {"kind": "apply_stack", "ops": [
        plate, {"op": "boolean", "mode": "difference", "tool": [bore]},
    ]}
    part = run(ours, [], json.dumps({"version": 1, "operation": edit}))
    section = run(ours, [], json.dumps({"version": 1, "mesh": part["mesh"],
        "operation": {"kind": "section", "axis": "z", "at_m": 0.45}}))
    code = (f"frame = box(8, 6, 2) | cut(box(3, 2, 4), at=[({offset},0,0)])\n"
            "section(frame, 0.45)\n")
    ref = run(other, ["eval", "--no-fs", "--strict", "--unit", "m", "--json", "-"], code)
    m = re.search(r"^query: section\(frame, [^\n]*?\): loops=(\d+) area=([0-9.]+) "
                  r"perim=([0-9.]+)", ref["text"], re.MULTILINE)
    if not ref["ok"] or ref["boolean_approximate"] or not m:
        raise ValueError("external CLI did not certify the cut and return section metrics")
    actual = (len(section["loops_m"]), section["algebraic_area_m2"],
              section["perimeter_m"], part["stats"]["volume"])
    reference = (int(m[1]), float(m[2]), float(m[3]), ref["parts"]["frame"]["volume"])
    # Axis-aligned rectangles, through-bore. Compare each arm independently.
    expected = (2, 8 * 6 - 3 * 2, 2 * (8 + 6 + 3 + 2), 2 * (8 * 6 - 3 * 2))
    for label, measured in (("this-3d", actual), ("external", reference)):
        if not all(isclose(a, b, rel_tol=0, abs_tol=1e-10)
                   for a, b in zip(measured, expected, strict=True)):
            raise ValueError(f"{label} at {offset}: {measured} != {expected}")
    return {"bore_offset_m": offset, "this_3d": actual, "external": reference,
            "analytical": expected}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mesh-edit", required=True, type=Path)
    parser.add_argument("--external", required=True, type=Path)
    args = parser.parse_args()
    print(json.dumps({
        "fields": ["loops", "area_m2", "perimeter_m", "volume_m3"],
        "mesh_edit_sha256": sha256(args.mesh_edit.read_bytes()).hexdigest(),
        "external_sha256": sha256(args.external.read_bytes()).hexdigest(),
        "cases": [build_and_section(args.mesh_edit, args.external, x)
                  for x in (0, 1.25)],
    }, sort_keys=True))


if __name__ == "__main__":
    main()
