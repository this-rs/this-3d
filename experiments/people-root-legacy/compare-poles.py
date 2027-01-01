"""Audit the #468 topology change between the two root compatibility baselines.

Read the two synthetic Portrait fixtures independently of the People exporter.
Each oriented triangle of positive area must be present with the same multiplicity.
The four corner fans replace exactly 144 collapsed triangles in this fixture.
"""

from collections import Counter
import json
from pathlib import Path
import struct
import sys


def inspect(path):
    data = path.read_bytes()
    magic, version, size, length, kind = struct.unpack_from("<4sIII4s", data)
    if (magic, version, size, kind) != (b"glTF", 2, len(data), b"JSON"):
        raise ValueError(f"{path}: invalid GLB header")
    doc = json.loads(data[20:20 + length])

    def values(index):
        accessor = doc["accessors"][index]
        view = doc["bufferViews"][accessor["bufferView"]]
        if "sparse" in accessor or view.get("buffer", 0) != 0:
            raise ValueError("unexpected external or sparse geometry")
        fmt = {("VEC3", 5126): "<3f", ("SCALAR", 5121): "<B",
               ("SCALAR", 5123): "<H", ("SCALAR", 5125): "<I"}[
            accessor["type"], accessor["componentType"]
        ]
        start = 28 + length + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        step = view.get("byteStride", struct.calcsize(fmt))
        return [struct.unpack_from(fmt, data, start + i * step)
                for i in range(accessor["count"])]

    checked = {}
    for name in ("person", "eye_left", "eye_right"):
        node = next(n for n in doc["nodes"] if n.get("name") == name)
        for k, primitive in enumerate(doc["meshes"][node["mesh"]]["primitives"]):
            if primitive.get("mode", 4) != 4 or "indices" not in primitive:
                continue
            idx = [i for i, in values(primitive["indices"])]
            if not idx:
                continue
            if len(idx) % 3:
                raise ValueError("incomplete triangle")
            points = values(primitive["attributes"]["POSITION"])
            visible = Counter()
            collapsed = 0
            for t in range(0, len(idx), 3):
                p, q, r = (points[i] for i in idx[t:t + 3])
                u = [a - b for a, b in zip(q, p)]
                v = [a - b for a, b in zip(r, p)]
                if any(u[j - 2] * v[j - 1] != u[j - 1] * v[j - 2] for j in range(3)):
                    # Preserve winding. Only cyclic permutations are equivalent.
                    visible[min((p, q, r), (q, r, p), (r, p, q))] += 1
                else:
                    collapsed += 1
            checked[name, k] = visible, collapsed
    return checked


def compare(original, candidate):
    old, new = inspect(original), inspect(candidate)
    expected = {("person", i) for i in range(3)} | {("eye_left", 0), ("eye_right", 0)}
    if old.keys() != expected or new.keys() != expected:
        raise ValueError("unexpected set of indexed mesh primitives")
    for key in sorted(expected):
        before, after = old[key], new[key]
        if not before[0] or before[0] != after[0]:
            raise ValueError(f"{candidate}: positive-area geometry changed for {key}")
        removed = 144 if key == ("person", 2) else 0
        if (before[1], after[1]) != (removed, 0):
            raise ValueError(f"{candidate}: unexpected collapsed triangles for {key}")
        print(candidate.name, key, sum(after[0].values()), "oriented triangles retained")


if __name__ == "__main__":
    for hair in ("long", "no-long"):
        filename = f"{hair}-portrait.glb"
        compare(Path(sys.argv[1]) / filename, Path(sys.argv[2]) / filename)
