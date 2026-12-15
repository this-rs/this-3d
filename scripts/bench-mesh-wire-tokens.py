#!/usr/bin/env python3
"""Measure real mesh-edit CLI payloads, not provider usage.

From a checkout with the mechanical authoring wire:
  python3 -m venv .venv-bench
  .venv-bench/bin/pip install tiktoken==0.12.0
  cargo build --locked -p this-3d-mesh-edit --bin mesh-edit
  .venv-bench/bin/python scripts/bench-mesh-wire-tokens.py --exe target/debug/mesh-edit

The first tokenizer run may fetch the pinned o200k_base rank table (tiktoken
verifies its SHA-256). No model, prompt, network inference or provider is involved.
"""
from argparse import ArgumentParser
from hashlib import sha256
from importlib.metadata import version
import json
from pathlib import Path
import subprocess

from tiktoken import get_encoding


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--exe", type=Path, required=True, help="built mesh-edit CLI")
    args = parser.parse_args()
    exe = args.exe.resolve()
    tokenizer_version = version("tiktoken")
    if tokenizer_version != "0.12.0":
        parser.error(f"requires tiktoken==0.12.0 (found {tokenizer_version})")
    encoder = get_encoding("o200k_base")

    def cli(operation, *, mesh=None):
        request = {"version": 1, "operation": operation}
        if mesh is not None:
            request["mesh"] = mesh
        data = json.dumps(request, separators=(",", ":"), allow_nan=False).encode()
        def execute():
            return subprocess.run(
                [str(exe)], input=data, capture_output=True, check=True, timeout=30
            ).stdout
        response = execute()
        if response != execute():
            raise ValueError(f"{operation['kind']}: response changed on exact replay")
        return data, response, json.loads(response)

    def gauge(raw):
        return {
            "bytes": len(raw),
            "tokens": len(encoder.encode_ordinary(raw.decode("utf-8"))),
            "sha256": sha256(raw).hexdigest(),
        }

    def row(record):
        return {"json_request": gauge(record[0]), "json_response": gauge(record[1])}

    catalogue = cli({"kind": "operations"})
    summary = cli({"kind": "operations", "summary": True})
    family = cli({"kind": "operations", "family": "forme"})
    one = cli({"kind": "operations", "name": "box"})
    if sum(summary[2]["families"].values()) != len(catalogue[2]["operations"]):
        raise ValueError("summary no longer covers the catalogue")
    if family[2]["operations"] != [op for op in catalogue[2]["operations"] if op["family"] == "forme"]:
        raise ValueError("family lookup differs from its unfiltered catalogue entries")
    if one[2]["operations"] != [op for op in catalogue[2]["operations"] if op["name"] == "box"]:
        raise ValueError("exact lookup differs from its unfiltered catalogue entry")

    # Same fixture as check-mechanical-authoring.mjs: keep the first bore, then
    # compare just the delivery envelope for the corrected second bore.
    plate = {"op": "box", "size": [.24, .02, .16]}
    def bore(x, radius):
        return {"op": "boolean", "mode": "difference", "tool": [
            {"op": "cylinder", "radius": radius, "height": .06,
             "segments": 24, "at": [x, 0, 0]},
        ]}

    accepted = cli({"kind": "apply_stack", "ops": [plate, bore(-.05, .0175)]})[2]["mesh"]
    stack = {"kind": "apply_stack", "ops": [bore(.05, .021)]}
    dry = cli({**stack, "dry_run": True}, mesh=accepted)
    full = cli({**stack, "dry_run": False}, mesh=accepted)
    if "mesh" in dry[2] or "mesh" not in full[2]:
        raise ValueError("expected dry-run without a mesh and materialized run with a mesh")
    if any(dry[2][key] != full[2][key] for key in ["stats", "journal"]):
        raise ValueError("preview and materialized edit disagree on stats or journal")
    metadata = cli({"kind": "measure"}, mesh=full[2]["mesh"])
    if metadata[2]["boundary_edges"] != 0:
        raise ValueError("expected closed two-bore fixture")

    results = {label: row(record) for label, record in {
        "catalogue_full": catalogue, "catalogue_summary": summary,
        "catalogue_forme": family, "catalogue_box": one,
        "correct_second_bore_dry_run": dry, "correct_second_bore_mesh": full,
        "measure_corrected_plate": metadata,
    }.items()}
    output = {
        "tokenizer": {"package": "tiktoken", "version": tokenizer_version, "encoding": encoder.name},
        "scope": "exact standalone UTF-8 CLI request and response bytes; no model, tool schema, chat framing or prompt-cache assumptions",
        "mesh_edit_sha256": sha256(exe.read_bytes()).hexdigest(),
        "fixture": {"name": "two-bore-plate", "units": "m", "edit_stats": dry[2]["stats"]},
        "payloads": results,
    }
    print(json.dumps(output, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
