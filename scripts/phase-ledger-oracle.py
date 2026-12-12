"""Cross-check Rust native and actual Node/WASM against exact stdlib Fraction.

Usage: python3 scripts/phase-ledger-oracle.py QUALIFICATION_DIR
The directory contains native, ledger.wasm and integration-generated fixtures.
Every packet and both answers are retained. Run under ordinary binary64 RN.
"""
from array import array
from copy import deepcopy
from fractions import Fraction as F
from itertools import permutations, product
from math import inf, ldexp, nextafter, prod
from pathlib import Path
import random
import subprocess
import sys

ROOT = Path(sys.argv[1]).resolve()
assert sys.byteorder == "little"
BUDGET = [1.] * 6
SENTINEL = [-17.] * 6


def binary(xs):
    return array("d", xs).tobytes()


def decode(data):
    a = array("d")
    a.frombytes(data)
    return a


def index(p, dims):
    return (p[2]*dims[1] + p[1])*dims[0] + p[0]


class Box:
    def __init__(self, dims=(3, 3, 3), periodic=(False,)*3):
        self.dims, self.periodic = dims, periodic
        n = prod(dims)
        self.c = [.5]*n
        self.f = [[0.]*(n+n//d) for d in dims]
        self.t = []
        self.dt = self.h = self.cfl = 1.
        self.b = BUDGET.copy()

    def slot(self, p, a):
        dims = list(self.dims)
        dims[a] += 1
        return index(p, dims)

    def edge(self, low, a, speed, theta=1.):
        """Set a positive geometric face including its periodic storage twin."""
        high = list(low)
        high[a] += 1
        self.f[a][self.slot(high, a)] = speed
        if high[a] == self.dims[a]:
            assert self.periodic[a]
            high[a] = 0
            self.f[a][self.slot(high, a)] = speed
        if theta != 1. or self.t:
            if not self.t:
                self.t = [1.]*(3*len(self.c))
            self.t[3*index(low, self.dims)+a] = theta

    def packet(self):
        return b"".join(binary(xs) for xs in (
            [0], self.dims, self.periodic, [self.dt, self.h, self.cfl], self.b,
            self.c, *self.f, self.t))


def imported(path):
    xs = decode(path.read_bytes())
    d = tuple(map(int, xs[:3]))
    box = Box(d, tuple(map(bool, xs[3:6])))
    box.dt, box.h, box.cfl = xs[6:9]
    box.b = list(xs[9:15])
    n = prod(d)
    box.c = list(xs[15:15+n])
    start = 15+n
    for a in range(3):
        stop = start+n+n//d[a]
        box.f[a] = xs[start:stop]
        start = stop
    assert start == len(xs)
    return box


def audit(box, out):
    """Independently enumerate each RECEIVER-SIDE geometric low face, using
    the low periodic copy (Rust uses high). Visit axes/cells in reverse order.
    Rational arithmetic even for baseline RN boundaries (float rounds once).
    """
    d, c, n = box.dims, list(map(F, box.c)), len(box.c)
    rows = [[] for _ in c]
    phi_q = out[7+n:]
    dt, h = F(box.dt), F(box.h)
    volume = h**3
    scale = F(float(dt/h))
    withheld, face_max, reference, deviation = [F(0)]*4
    for a in (2, 1, 0):
        for high in product(*(reversed(range(l)) for l in d)):
            if not box.periodic[a] and high[a] == 0:
                continue
            low = list(high)
            low[a] = (low[a]-1) % d[a]
            speed = box.f[a][box.slot(high, a)]
            i, j = index(low, d), index(high, d)
            fid = 3*i+a
            if speed < 0:
                i, j = j, i
            if speed == 0:
                assert phi_q[2*fid] == phi_q[2*fid+1] == 0
                continue
            u = F(abs(speed))
            weight = dt*u/h
            ideal = weight*c[i]
            phi = F(float(F(float(scale*u))*c[i]))
            q = F(float(phi*F(box.t[fid] if box.t else 1.)))
            assert phi_q[2*fid] == phi and phi_q[2*fid+1] == q and 0 <= q <= phi
            rows[i].append((fid, -1, phi, q, weight))
            rows[j].append((fid, 1, phi, q, weight))
            delta = phi-q
            withheld += delta
            face_max = max(face_max, delta)
            reference += abs(phi-ideal)
            deviation += abs(q-ideal)

    e = l = drift = grouped = F(0)
    for i, row in enumerate(rows):
        candidate = float(box.c[i])  # preserve signed zeros
        rq = rp = c[i]
        outgoing = [t for t in row if t[1] < 0]
        assert sum(t[4] for t in outgoing) <= box.cfl
        assert sum(t[2] for t in outgoing) <= c[i]
        grouped += sum(t[2]-t[3] for t in outgoing)
        for _, sign, phi, q, _ in sorted(row, key=lambda t: (t[1], t[0])):
            rq += sign*q
            rp += sign*phi
            if q:
                candidate = float(F(candidate)+sign*q)
        actual = F(out[7+i])
        assert binary([out[7+i]]) == binary([candidate])
        assert 0 <= actual <= 1 and 0 <= rq <= 1
        e += abs(actual-rq)
        l += abs(actual-rp)
        drift += actual-c[i]
    assert grouped == withheld
    assert abs(drift) <= e and deviation <= withheld+reference
    exact = [v*volume for v in (withheld, face_max, reference, withheld+reference, e, l)]
    assert all(x <= F(y) <= b for x, y, b in zip(exact, out[1:7], box.b))
    assert abs(volume*drift) <= F(out[5])
    return exact


def attempted_ledger(box):
    """Rebuild an attempt from INPUTS even when no shared-q output is published.

    This uses exact phase amounts and independently rounded individual steps,
    not the kernel's rejection code or expansion/certificate implementation.
    """
    c, d = list(map(F, box.c)), box.dims
    rows = [[] for _ in c]
    dt, h = F(box.dt), F(box.h)
    scale = F(float(dt/h))
    withheld = face_max = reference = F(0)
    for a in (2, 1, 0):
        for high in product(*(reversed(range(l)) for l in d)):
            if not box.periodic[a] and high[a] == 0:
                continue
            low = list(high)
            low[a] = (low[a]-1) % d[a]
            speed = box.f[a][box.slot(high, a)]
            if speed == 0:
                continue
            i, j = index(low, d), index(high, d)
            fid = 3*i+a
            if speed < 0:
                i, j = j, i
            u = F(abs(speed))
            weight = dt*u/h
            phi = F(float(F(float(scale*u))*c[i]))
            q = F(float(phi*F(box.t[fid] if box.t else 1.)))
            rows[i].append((fid, -1, phi, q, weight))
            rows[j].append((fid, 1, phi, q, weight))
            withheld += phi-q
            face_max = max(face_max, phi-q)
            reference += abs(phi-weight*c[i])
    physical_cfl, inventory, rq_rows, candidates = [], [], [], []
    e = l = F(0)
    for i, row in enumerate(rows):
        outgoing = [t for t in row if t[1] < 0]
        physical_cfl.append(sum((t[4] for t in outgoing), F(0)))
        inventory.append(sum((t[2] for t in outgoing), F(0)))
        rq = c[i] + sum((sign*q for _, sign, _, q, _ in row), F(0))
        rp = c[i] + sum((sign*phi for _, sign, phi, _, _ in row), F(0))
        candidate = float(box.c[i])
        for _, sign, _, q, _ in sorted(row, key=lambda t: (t[1], t[0])):
            if q:
                candidate = float(F(candidate)+sign*q)
        rq_rows.append(rq)
        candidates.append(F(candidate))
        e += abs(F(candidate)-rq)
        l += abs(F(candidate)-rp)
    exact = [v*h**3 for v in (withheld, face_max, reference, withheld+reference, e, l)]
    return c, physical_cfl, inventory, rq_rows, candidates, exact


def audit_rejection(box, status, certificate_witness=None):
    if status == 3:
        # Both ends are inspected, including unequal NONZERO periodic twins.
        bad = False
        for a in range(3):
            transverse = [range(v) if k != a else (0,) for k, v in enumerate(box.dims)]
            for low in product(*transverse):
                high = list(low)
                high[a] = box.dims[a]
                lo, hi = box.f[a][box.slot(low, a)], box.f[a][box.slot(high, a)]
                bad |= (binary([lo]) != binary([hi])) if box.periodic[a] else (lo != 0 or hi != 0)
        assert bad, "Boundary rejection needs an actual bad stored boundary"
        return
    if status not in (5, 6, 7, 8, 10, 11, 12, 13, 14, 15):
        # Literal invalid-input/unsupported-range fixtures remain separate
        # admission tests, not numerical-ledger rejection classifications.
        return
    c, cfl, inventory, rq, candidate, exact = attempted_ledger(box)
    if status == 5:
        assert any(w > F(box.cfl) for w in cfl), "No exact physical CFL violation"
    elif status == 6:
        assert any(w > v for w, v in zip(inventory, c)), "No exact donor-inventory violation"
    elif status in (7, 8):
        assert all(w <= F(box.cfl) for w in cfl)
        assert all(w <= v for w, v in zip(inventory, c))
        # Match the first canonical cell's certificate failure, not a
        # hard-coded expectation for all saturated pressure outputs.
        first = next((7 if not 0 <= r <= 1 else 8
                      for r, v in zip(rq, candidate)
                      if not 0 <= r <= 1 or not 0 <= v <= 1), None)
        assert first == status, ("No independent cause for rejection", status, first)
    else:
        k = status-10
        assert all(0 <= r <= 1 and 0 <= v <= 1 for r, v in zip(rq, candidate))
        if exact[k] <= F(box.b[k]):
            # A ceiling can reject a conservative certificate, not the exact
            # physical quantity. This witness was accepted and rationally
            # audited with identical inputs and only its ceilings different.
            assert certificate_witness is not None, ("Missing conservative-certificate witness", k)
            assert F(certificate_witness[k]) > F(box.b[k])


def check_row_capacity_box():
    box = Box((2, 2, 2), (True,)*3)
    box.dt = .5
    for low in product(range(2), repeat=3):
        for a in range(3):
            box.edge(low, a, 1./16.)
    return box


def suite():
    cases = {}
    def add(name, box, status=0):
        cases[name] = (deepcopy(box), status)

    cycle = Box(periodic=(True, False, False))
    cycle.c = [1.]*len(cycle.c)
    for i in range(3):
        cycle.edge((i, 1, 1), 0, .25, .5)
    add("cycle", cycle)
    cycle.b[0] = nextafter(.375, 0.)
    add("cycle-reject", cycle, 10)
    cycle.t = []
    add("full-cycle", cycle)

    center = (1, 1, 1)
    receiver = Box()
    receiver.c = [0.]*27
    receiver.c[13] = .5
    for low, a in [((0, 1, 1), 0), ((1, 0, 1), 1)]:
        receiver.c[index(low, receiver.dims)] = 1.
        receiver.edge(low, a, .5)
    receiver.edge(center, 2, .5)
    # Literal v1 rho uses outgoing WEIGHT instead of phase.
    rho = min(1, (1-F(1,2)+F(1,2))/(2*F(1,2)))
    assert rho == 1 and F(1,2)-F(1,4)+rho == F(5,4)
    add("receiver-v1", receiver, 7)
    for low, a in [((0, 1, 1), 0), ((1, 0, 1), 1)]:
        receiver.edge(low, a, .5, .75)
    add("receiver-corrected", receiver)

    # Representable exact ledger, but all three subtractions tie back to 1.
    ties = Box()
    ties.c = [0.]*27
    ties.c[13] = ties.c[12] = 1.
    for a in range(3):
        ties.edge(center, a, 2.**-54)
    ties.edge((0, 1, 1), 0, 3*2.**-54)
    add("literal-fails-exact-one", ties, 8)
    almost = Box()
    almost.c = [1.]*27
    almost.edge(center, 0, 2.**-60)
    add("literal-one-exact-fails", almost, 7)

    inv = Box()
    inv.c[13] = .1
    inv.edge(center, 0, .75)
    inv.edge(center, 1, .25)
    add("rounded-donor-inventory", inv, 6)
    inv.cfl = nextafter(1., 0.)
    add("physical-CFL", inv, 5)
    missed = Box()
    missed.c[13] = 1.
    missed.edge(center, 0, .25, 0.)
    missed.edge(center, 1, 2.**-57, 0.)
    missed.b[0] = .25
    add("nearest-sum-underreports-W", missed, 10)

    # Permute both topology and axes; reflect x in physical space. This
    # maps the periodic seam and donor/receiver, not just the array order.
    base = (3, 4, 5)
    for perm in permutations(range(3)):
        for reflected in [False, True]:
            dims = tuple(base[a] for a in perm)
            box = Box(dims, tuple(a != 1 for a in perm))
            box.dt, box.h = .013, .37
            for xyz in product(*(range(v) for v in base)):
                low = list(xyz)
                if reflected:
                    low[0] = base[0]-1-low[0]
                mapped = tuple(low[k] for k in perm)
                box.c[index(mapped, dims)] = .2 + (sum(xyz)%5)*.084
                for a in range(3):
                    if a == 1 and xyz[a] == base[a]-1:
                        continue
                    lo = list(low)
                    speed = .02 * ((xyz[(a+2)%3]+a) % 5 - 2)
                    if a == 0 and reflected:
                        lo[0] = (lo[0]-1)%base[0]
                        speed = -speed
                    box.edge(tuple(lo[k] for k in perm), perm.index(a), speed, .71)
            add(f"mixed-{perm}-{reflected}", box)

    zero = Box()
    zero.c[0] = -0.
    add("zero-copy", zero)
    zero.dt = 0.
    zero.edge(center, 0, .7)
    add("dt-zero", zero)
    zero.f[0][0] = 1.
    add("wall-even-at-dt-zero", zero, 3)
    zero.periodic = (True,)*3
    zero.f[0][0] = -0.
    add("twin-sign-mismatch", zero, 3)
    zero.f[0][0] = 0.
    zero.c[0] = 1.01
    add("bad-fraction", zero, 2)

    six = check_row_capacity_box()
    add("six-nonzero-faces-periodic-2", six)
    six.f[0][six.slot((2, 0, 0), 0)] = 1./8.
    add("nonzero-periodic-twins-unequal", six, 3)
    high_wall = Box((2, 2, 2))
    high_wall.f[2][high_wall.slot((0, 0, 2), 2)] = .125
    add("high-wall-only-nonzero", high_wall, 3)

    # Rounded state is unchanged in both cells; exact R differs by one q
    # at either end. Neither rounded R nor signed net drift can certify E.
    residual = Box()
    residual.edge(center, 0, 2.**-60)
    add("hidden-residual", residual)
    residual.b[4] = 0.
    add("hidden-residual-reject", residual, 14)

    # RN(1 + tiny) = 1 is not an upper certificate of physical donor CFL.
    cfl = Box()
    cfl.edge(center, 0, 1.)
    cfl.edge(center, 1, 2.**-60)
    add("CFL-rounded-to-limit", cfl, 5)

    x = Box()
    x.edge(center, 0, .25, 1.01)
    add("bad-theta", x, 2)
    x.t = []
    x.b[5] = float("nan")
    add("invalid-ceiling", x, 4)
    x.b[5] = 1.
    x.dt = sys.float_info.min
    x.h = 2.
    add("ratio-subnormal", x, 4)
    x.dt = sys.float_info.max
    x.h = .5
    add("ratio-overflow", x, 4)
    x.dt = 1.
    x.h = 1.
    x.edge(center, 0, sys.float_info.min, 2.**-100)
    add("phase-subnormal", x, 4)
    x.c[13] = 1.
    add("q-to-zero", x, 4)
    x.edge(center, 0, 5e-324)
    add("speed-subnormal", x, 4)
    x.edge(center, 0, .25, .5)
    x.h = x.dt = 2.**400
    add("volume-overflow-late", x, 4)
    x.h = x.dt = 2.**-400
    add("volume-underflow-late", x, 4)

    for path in sorted((ROOT/"fixtures").iterdir()):
        if path.suffix == ".old":
            continue
        model = imported(path)
        add(path.name, model)
        if path.name.startswith("cg-"):
            n = model.dims[0]
            if path.name == "cg-8-1e-12":
                for perm in permutations(range(3)):
                    for reflection in [False, True]:
                        # Permute the actual projected field, not the predictor.
                        mapped = Box((n,)*3, tuple(model.periodic[i] for i in perm))
                        mapped.h, mapped.dt, mapped.b = model.h, model.dt, list(model.b)
                        for pos in product(range(n), repeat=3):
                            for a in range(3):
                                high = list(pos)
                                high[a] += 1
                                if high[a] == n and not model.periodic[a]:
                                    continue
                                u = model.f[a][model.slot(high, a)]
                                low = list(pos)
                                if reflection:
                                    low[0] = n-1-pos[0]
                                    if a == 0:
                                        low[0] = (low[0]-1)%n
                                        u = -u
                                mapped.edge(tuple(low[j] for j in perm), perm.index(a), u)
                        name = f"transformed-{perm}-{reflection}"
                        add(name, mapped)
                        y_axis = perm.index(1)
                        for pos in product(range(n), repeat=3):
                            mapped.c[index(pos, mapped.dims)] = float(pos[y_axis] < n//2)
                        add("sat-"+name, mapped, None)
            model.c = [float(i//n%n<n//2) for i in range(n**3)]
            add("sat-"+path.name, model, None)
    assert 7 <= sum(k.startswith("cg-") for k in cases) <= 9
    return cases


def batch(root, cases, expansion, certificate_witness=None):
    input_dir = root/"input"
    native = root/"native"
    debug = root/"native-debug"
    wasm = root/"wasm"
    for folder in (input_dir, native, debug, wasm):
        folder.mkdir(parents=True)
    for name, (box, _) in cases.items():
        (input_dir/name).write_bytes(box.packet())
    for name, (values, _) in expansion.items():
        (input_dir/name).write_bytes(binary([1, *values]))
    subprocess.run([ROOT/"native", input_dir, native], check=True)
    subprocess.run([ROOT/"native-debug", input_dir, debug], check=True)
    subprocess.run(["node", "scripts/phase-ledger-wasm.mjs", ROOT/"ledger.wasm",
                    input_dir, wasm], check=True)
    observed = {}
    for packet in sorted(input_dir.iterdir()):
        name = packet.name
        data = (native/name).read_bytes()
        assert data == (debug/name).read_bytes(), ("debug/release mismatch", name)
        assert data == (wasm/name).read_bytes(), ("native/WASM mismatch", name)
        out = decode(data)
        if name in expansion:
            values, expected = expansion[name]
            assert out[0] == expected, (name, out)
            if expected == 0:
                value = sum(map(F, values))
                assert out[1] == (value > 0) - (value < 0)
                assert F(out[2]) >= abs(value)
                assert F(out[2]) <= abs(value)*(1+32*F(sys.float_info.epsilon)), ("loose expansion upper", name)
            continue
        model, expected = cases[name]
        if expected is not None:
            assert out[0] == expected, (name, out[0], expected)
        else:
            assert out[0] in (0, 7, 8), ("Unexpected saturated-field admission error", name, out[0])
        if out[0] != 0:
            assert binary(out[1:7]) == binary(SENTINEL) and binary(out[7:]) == binary(model.c)
            audit_rejection(model, int(out[0]), certificate_witness)
            continue
        exact = audit(model, out)
        if name == "hidden-residual":
            assert exact[4] == F(1, 2**60) and exact[5] == exact[4]
        if name == "cycle":
            assert exact == [F(3,8), F(1,8), 0, F(3,8), 0, 0]
        if name == "receiver-corrected":
            assert out[7+13] == 1.
        if name.startswith("f1"):
            old = list(map(F, decode((ROOT/"fixtures"/(name+".old")).read_bytes())))
            new = list(map(F, out[7:7+len(model.c)]))
            assert all(0 <= v <= 1 for v in old)
            before = sum(map(F, model.c))
            print(name, "L1(old-new)", sum(abs(a-b) for a,b in zip(old,new)),
                  "signed drift old/new", sum(old)-before, sum(new)-before)
        if name == "f1":
            assert out[7+2].hex() == "0x1.c28f5c28f5c29p-4"
            assert exact[4] > 0
        observed[name] = list(out[1:7])
    print("Rational audits and atomic rejection checks passed:", len(cases),
          "MAC +", len(expansion), "expansion packets", flush=True)
    return observed


def arithmetic():
    # Keep midpoint residuals and tiny terms even when RN(a+b) loses them.
    rng = random.Random(126)
    rows = [[], [0.], [1., 2.**-53, -1.], [1., -2.**-54, -1.],
            [2.**900, -2.**-900, -2.**900],
            [sys.float_info.max, -sys.float_info.max, sys.float_info.min]]
    for _ in range(256):
        a,b,c = [rng.choice([-1, 1])*2.**rng.randrange(-900, 901) for _ in range(3)]
        row = [a, b, -a, c, -b]
        rng.shuffle(row)
        rows.extend([row, row[::-1]])
    # Dense mantissas and exact cancellation, not only isolated powers of two.
    for _ in range(128):
        a, b, c = [ldexp(1+rng.getrandbits(52)/2.**52, rng.randrange(-500, 501))
                   * rng.choice([-1, 1]) for _ in range(3)]
        row = [a, b, -a, c, -b]
        rng.shuffle(row)
        rows.extend([row, row[::-1]])
    for exponent in [-200, -20, 0, 20, 200]:
        even = ldexp(1.3, exponent)
        half = ldexp(1., exponent-53)
        for leading in [even, nextafter(even, inf)]:
            rows.extend([[leading, half, -leading], [leading, -half, -leading]])
    ex = {f"exp-{k}": (v, 0) for k, v in enumerate(rows)}
    for k, v in enumerate([[5e-324], [sys.float_info.max]*2,
                            [sys.float_info.min, -nextafter(sys.float_info.min, inf)]]):
        ex[f"range-{k}"] = (v, 4)
    ex["capacity-17"] = ([2.**k for k in range(-480, 385, 54)], 4)
    return ex


def main():
    from tempfile import mkdtemp
    work = Path(mkdtemp(prefix="audit-", dir=ROOT))
    print("Retained oracle evidence:", work, flush=True)
    cases = suite()
    # Exact unit CFL vacancy transfer and a near-unit predecessor.
    for speed in [1., nextafter(1., 0.)]:
        b = Box()
        b.c = [0.]*27
        b.c[13] = 1.
        b.edge((1,1,1), 0, speed)
        cases["vacancy-"+speed.hex()] = b, 0
    results = batch(work/"initial", cases, arithmetic())

    # Adjacent ceilings are boundary probes, not the admission budgets of the
    # pressure experiment. No rejected physical run is retuned.
    source = next(k for k in results if k.startswith("mixed-"))
    limits = results[source]
    assert all(v > 0 for v in limits)
    probe = deepcopy(cases[source][0])
    probe.b = limits.copy()
    boundary = {"all-equal": (deepcopy(probe), 0)}
    for i, v in enumerate(limits):
        b = deepcopy(probe)
        b.b[i] = nextafter(v, 0.)
        boundary[f"predecessor-{i}"] = b, 10+i
    batch(work/"ceilings", boundary, {}, limits)


if __name__ == "__main__":
    main()
