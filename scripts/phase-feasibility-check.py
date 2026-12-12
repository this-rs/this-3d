#!/usr/bin/env python3
"""Independent frozen packet and min-cost witness validator; no optimizer."""
import hashlib
import copy
import json
import math
import struct
import sys
from fractions import Fraction as F
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent.parent / 'tests/fixtures/phase-feasibility'
EPS = F(1, 2**52)
ETA = F(1e-8)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def same(a, b):
    return struct.pack('<d', a) == struct.pack('<d', b)


def integrity(path, root=ROOT):
    manifest = root / 'MANIFEST.sha256'
    require(hashlib.sha256(manifest.read_bytes()).hexdigest() ==
            '126f938ec976626b6130df314ce8e3750e31d39e955636fb5f8aabb3136f7644',
            'manifest hash mismatch')
    expected = {}
    for line in manifest.read_text().splitlines():
        digest, name = line.split('  ', 1)
        expected[name] = digest
    name = path.relative_to(root).as_posix()
    require(name in expected, 'missing hash: ' + name)
    require(hashlib.sha256(path.read_bytes()).hexdigest() == expected[name],
            'hash mismatch: ' + name)


def load_packet(name):
    packet = ROOT / 'packets' / name
    metadata = ROOT / 'metadata' / (name + '.json')
    integrity(packet)
    integrity(metadata)
    raw = packet.read_bytes()
    require(len(raw) % 8 == 0, 'unaligned packet')
    words = struct.unpack('<' + str(len(raw) // 8) + 'd', raw)
    require(all(math.isfinite(x) for x in words), 'nonfinite packet')
    require(len(words) >= 16 and words[0] == 0, 'packet header')
    dims = words[1:4]
    require(all(x.is_integer() and 2 <= x <= 32 for x in dims), 'dimensions')
    dims = tuple(int(x) for x in dims)
    periodic = words[4:7]
    require(all(x in (0, 1) for x in periodic), 'periodic flags')
    n = math.prod(dims)
    expected = 16 + n + sum(n + n // d for d in dims) + 3*n
    require(len(words) == expected, 'packet length or trailing data')
    dt, h, cfl = words[7:10]
    budgets = words[10:16]
    require(dt >= 0 and h > 0 and 0 <= cfl <= 1, 'scalars')
    require(all(x >= 0 for x in budgets), 'budgets')
    if name.startswith('cg-8-'):
        expected_budgets = (1e-8, float(ETA*F(h)**3), float(64*EPS),
                            float(ETA+64*EPS), float(64*EPS), float(2*ETA+64*EPS))
        require(all(same(x, y) for x, y in zip(budgets, expected_budgets)), 'frozen budgets')
    pos = 16
    c = words[pos:pos+n]
    pos += n
    require(all(0 <= x <= 1 for x in c), 'fraction range')
    velocity = []
    for d in dims:
        size = n + n // d
        velocity.append(words[pos:pos+size])
        pos += size
    theta = words[pos:]
    require(len(theta) == 3*n and all(0 <= x <= 1 for x in theta), 'theta range')
    data = json.loads(metadata.read_text())
    require(set(data) == {'d', 'per', 'dt', 'h', 'cfl', 'b', 'c', 'f', 't'}, 'metadata keys')
    require(len(data['d']) == 3 and all(type(x) is int for x in data['d']) and
            len(data['per']) == 3 and all(type(x) is bool for x in data['per']) and
            len(data['b']) == 6 and len(data['c']) == n and len(data['f']) == 3 and
            all(len(data['f'][i]) == n+n//dims[i] for i in range(3)) and
            len(data['t']) == 3*n, 'metadata lengths/types')
    flat = [0., *data['d'], *data['per'], data['dt'], data['h'], data['cfl'],
            *data['b'], *data['c'], *(x for array in data['f'] for x in array), *data['t']]
    require(len(flat) == len(words) and all(same(a, b) for a, b in zip(flat, words)), 'metadata mismatch')
    return dict(d=dims, per=periodic, dt=dt, h=h, cfl=cfl, b=budgets,
                c=c, f=velocity, t=theta)


def idx(x, d):
    return x[0] + d[0] * (x[1] + d[1]*x[2])


def faces(b):
    dims = b['d']
    n = math.prod(dims)
    out = {}
    scale = F(float(F(b['dt']) / F(b['h'])))
    # Enumerate receiver-side low faces in reverse order, independently of
    # the kernel's forward high-face traversal. Check both seam copies first.
    for a in range(2, -1, -1):
        shape = list(dims)
        shape[a] += 1
        for j in range(n-1, -1, -1):
            high = [j % dims[0], j // dims[0] % dims[1], j // (dims[0]*dims[1])]
            v = b['f'][a][idx(high, shape)]
            if high[a] == 0:
                twin = high.copy()
                twin[a] = dims[a]
                if b['per'][a]:
                    require(same(v, b['f'][a][idx(twin, shape)]), 'periodic twin mismatch')
                else:
                    require(v == 0 and b['f'][a][idx(twin, shape)] == 0, 'nonzero boundary')
                    continue
            low = high.copy()
            low[a] = (low[a]-1) % dims[a]
            i = idx(low, dims)
            donor, receiver = (i, j) if v >= 0 else (j, i)
            weight = F(b['dt']) * abs(F(v)) / F(b['h'])
            ideal = weight * F(b['c'][donor])
            phi = F(float(F(float(scale * abs(F(v)))) * F(b['c'][donor])))
            if v:
                out[3*i+a] = (donor, receiver, phi, ideal, weight)
    return out


def check_network(n, arcs, total, prices):
    balance = [F(0)] * (n+2)
    for u, v, cap, flow, cost in arcs:
        require(0 <= flow <= cap, 'primal arc capacity')
        balance[u] -= flow
        balance[v] += flow
        if flow < cap:
            require(cost + prices[u] - prices[v] >= 0, 'negative forward residual cost')
        if flow > 0:
            require(-cost + prices[v] - prices[u] >= 0, 'negative reverse residual cost')
    require(balance[n] == -total and balance[n+1] == total and
            all(x == 0 for x in balance[:n]), 'primal conservation')


def check_witness(b, witness, lattice):
    fs = faces(b)
    entries = witness['witness']
    ids = [e['fid'] for e in entries]
    require(all(type(i) is int for i in ids) and len(ids) == len(set(ids)) and
            set(ids) == {fid for fid, x in fs.items() if x[2] > 0}, 'duplicate/missing face IDs')
    q = {fid: F(0) for fid in fs}
    for e in entries:
        fid = e['fid']
        donor, receiver, phi, _, _ = fs[fid]
        require((e['donor'], e['receiver'], F(e['phi'])) == (donor, receiver, phi), 'endpoint/phi')
        q[fid] = F(e['q'])
        require(0 <= q[fid] <= phi, 'q range')
    n = len(b['c'])
    prices = witness['price']
    require(len(prices) == n + 2 and all(type(p) is int for p in prices), 'integer prices')
    inventories = list(map(F, b['c']))
    pre = inventories.copy()
    cfl = [F(0)]*n
    donor_phi = [F(0)]*n
    rows = [[] for _ in range(n)]
    arcs = []
    loss = quant_loss = F(0)
    for fid, (d, r, phi, _, weight) in fs.items():
        cfl[d] += weight
        donor_phi[d] += phi
        q0 = (phi // EPS) * EPS if lattice else phi
        cap = min(q0, ETA - (phi-q0))
        if lattice:
            cap = (cap // EPS)*EPS
            require(q[fid] % EPS == 0, 'q lattice')
        delta = q0-q[fid]
        require(0 <= delta <= cap, 'capacity')
        pre[d] -= q0
        pre[r] += q0
        inventories[d] -= q[fid]
        inventories[r] += q[fid]
        rows[d].append((0, fid, -q[fid]))
        rows[r].append((1, fid, q[fid]))
        arcs.append((d, r, cap, delta, 1))
        loss += delta
        quant_loss += phi-q0
    require(all(x <= F(b['cfl']) for x in cfl), 'CFL precheck')
    require(all(x <= F(y) for x, y in zip(donor_phi, b['c'])), 'inventory precheck')
    require(all(0 <= x <= 1 for x in inventories), 'primal inventory bounds')
    require([str(x) for x in inventories] == witness['final'], 'primal final mismatch')
    require(loss == F(witness['network_withheld']) and
            quant_loss == F(witness['prequantized_withheld']), 'objective mismatch')
    require(type(witness['cost']) is int and type(witness['denominator']) is int and
            witness['denominator'] > 0 and F(witness['cost'], witness['denominator']) == loss,
            'scaled objective mismatch')
    total = sum(map(F, b['c']))
    require(sum(inventories) == total and all(x >= 0 for x in pre) and sum(pre) == total, 'supply')
    for i in range(n):
        arcs.extend(((n, i, F(1), inventories[i], 0), (i, n+1, pre[i], pre[i], 0)))
    check_network(n, arcs, total, prices)
    if lattice:
        candidate = []
        for old, row in zip(b['c'], rows):
            value = old
            for _, _, amount in sorted(row):
                value = float(F(value) + amount)
            candidate.append(F(value))
        require(candidate == inventories and sum(candidate) == total, 'lattice E/drift')
        for fid, (_, _, phi, _, _) in fs.items():
            require((not phi or q[fid] > 0) and F(float(F(b['t'][fid])*phi)) == q[fid], 'theta product')
    return q


def diagnostics(b):
    fs = faces(b)
    c = list(map(F, b['c']))
    rq, rp = c.copy(), c.copy()
    cfl, inventory = [F(0)]*len(c), [F(0)]*len(c)
    rows = [[] for _ in c]
    withholding = maximum = physical = F(0)
    values = {}
    for fid, (d, r, phi, ideal, weight) in fs.items():
        require(math.isfinite(b['t'][fid]) and 0 <= b['t'][fid] <= 1, 'theta range')
        q = F(float(F(b['t'][fid])*phi))
        require(0 <= q <= phi, 'theta product range')
        values[fid] = (phi, q)
        cfl[d] += weight
        inventory[d] += phi
        rq[d] -= q
        rq[r] += q
        rp[d] -= phi
        rp[r] += phi
        rows[d].append((0, fid, -q))
        rows[r].append((1, fid, q))
        withholding += phi-q
        maximum = max(maximum, phi-q)
        physical += abs(phi-ideal)
    require(all(x <= F(b['cfl']) for x in cfl), 'CFL precheck')
    require(all(x <= y for x, y in zip(inventory, c)), 'inventory precheck')
    candidate = []
    for old, row in zip(b['c'], rows):
        x = old
        for _, _, amount in sorted(row):
            x = float(F(x) + amount)
        candidate.append(x)
    error = sum((abs(F(a)-b) for a, b in zip(candidate, rq)), F(0))
    deviation = sum((abs(F(a)-b) for a, b in zip(candidate, rp)), F(0))
    volume = F(b['h'])**3
    metrics = [volume*x for x in (withholding, maximum, physical,
                                    withholding+physical, error, deviation)]
    drift = volume * sum((F(x)-old for x, old in zip(candidate, c)), F(0))
    return fs, values, rq, candidate, metrics, drift


def audit_output(name, b, raw):
    require(len(raw) % 8 == 0, 'output alignment')
    out = struct.unpack('<' + str(len(raw)//8) + 'd', raw)
    n = len(b['c'])
    require(len(out) >= 7+n and all(math.isfinite(x) for x in out), 'output size/nonfinite')
    fs, values, rq, candidate, metrics, drift = diagnostics(b)
    if name.endswith('theta1-negative'):
        require(len(out) == 7+n and out[0] == 7, 'expected ledger rejection')
        first = next((7 if not 0 <= r <= 1 else 8 for r, c in zip(rq, candidate)
                      if not 0 <= r <= 1 or not 0 <= c <= 1), None)
        require(first == 7, 'earlier candidate or missing ledger cause')
        require(all(same(x, -17.) for x in out[1:7]) and
                all(same(x, y) for x, y in zip(out[7:], b['c'])), 'rollback')
        return
    require(out[0] == 0 and len(out) == 7+n+6*n, 'accepted output shape/status')
    require(all(0 <= x <= 1 for x in rq) and all(0 <= x <= 1 for x in candidate), 'ledger/candidate bounds')
    require(all(same(x, y) for x, y in zip(candidate, out[7:7+n])), 'literal candidate')
    for fid in range(3*n):
        expected = values.get(fid, (F(0), F(0)))
        actual = out[7+n+2*fid:9+n+2*fid]
        require(all(same(float(x), y) for x, y in zip(expected, actual)), 'face output')
    for exact, upper, budget in zip(metrics, out[1:7], b['b']):
        require(exact <= F(upper) <= F(budget), 'report/budget')
    require(abs(drift) <= F(out[5]), 'inventory drift certificate')
    if name.endswith('lattice52'):
        require(metrics[4] == 0 and drift == 0 and
                all(q > 0 for phi, q in values.values() if phi > 0), 'lattice positivity/E/drift')


def expect_failure(label, function):
    try:
        function()
    except (ValueError, KeyError, TypeError):
        return
    raise ValueError('mutation not rejected: ' + label)


def mutations():
    # Semantic mutations call the validator directly, past the hash stage.
    prefix = 'cg-8-1e-14'
    path = ROOT / (prefix + '-lattice52.json')
    integrity(path)
    proof = json.loads(path.read_text())
    b = load_packet(prefix + '-lattice52')
    # Exercise the actual manifest-bound validator, not a second hash helper.
    # Only disposable copies are corrupted; committed fixture bytes stay frozen.
    with TemporaryDirectory(prefix='phase-feasibility-mutations-') as directory:
        temporary = Path(directory)
        (temporary / 'MANIFEST.sha256').write_bytes((ROOT / 'MANIFEST.sha256').read_bytes())
        for label, original in (
                ('proof hash', path),
                ('packet hash', ROOT / 'packets' / (prefix + '-lattice52'))):
            corrupted = temporary / original.relative_to(ROOT)
            corrupted.parent.mkdir(parents=True, exist_ok=True)
            corrupted.write_bytes(original.read_bytes() + b'!')
            expect_failure(label, lambda p=corrupted: integrity(p, temporary))
    def bad(mutator):
        w = copy.deepcopy(proof)
        mutator(w)
        check_witness(b, w, True)
    expect_failure('duplicate', lambda: bad(lambda w: w['witness'].__setitem__(0, w['witness'][1])))
    expect_failure('missing', lambda: bad(lambda w: w['witness'].pop()))
    expect_failure('endpoint', lambda: bad(lambda w: w['witness'][0].__setitem__('donor', -1)))
    expect_failure('q', lambda: bad(lambda w: w['witness'][0].__setitem__('q', '-1')))
    expect_failure('primal balance', lambda: bad(lambda w: w['final'].__setitem__(0, '1/2')))
    # Source and sink totals, capacities and residual costs all pass. Only the
    # two disconnected internal balances fail, isolating that conservation gate.
    expect_failure('network conservation', lambda: check_network(
        2, [(2, 0, F(1), F(1), 0), (1, 3, F(1), F(1), 0)], F(1), [0, 0, 0, 0]))
    expect_failure('noninteger price', lambda: bad(lambda w: w['price'].__setitem__(0, 0.5)))
    expect_failure('negative residual', lambda: bad(lambda w: w['price'].__setitem__(0, 10**9)))
    invalid = copy.deepcopy(b)
    invalid['t'] = list(invalid['t'])
    invalid['t'][proof['witness'][0]['fid']] = -1.
    expect_failure('theta range', lambda: diagnostics(invalid))
    mismatch = copy.deepcopy(b)
    mismatch['t'] = list(mismatch['t'])
    fid = proof['witness'][0]['fid']
    bits = struct.unpack('<Q', struct.pack('<d', mismatch['t'][fid]))[0]
    mismatch['t'][fid] = struct.unpack('<d', struct.pack('<Q', bits ^ (1 << 51)))[0]
    require(0 <= mismatch['t'][fid] <= 1, 'one-bit theta mutation range')
    expect_failure('product mismatch', lambda: check_witness(mismatch, proof, True))


def controls():
    # Exact hand checks; the bottleneck's cut separates the saturated source
    # component from the unsatisfied demand when withholding is forbidden.
    require(F(1,2)-F(1,4)+2*F(1,2) == F(5,4), 'receiver negative')
    require(F(1,2)-F(1,4)+2*F(3,8) == 1, 'receiver feasible')
    require(3*(F(1,4)-F(1,8)) == F(3,8), 'cycle withholding')
    require(3*F(1,4)+F(1,8)-4*F(1,8) == F(3,8), 'bottleneck minimum')
    path = ROOT/'small.json'
    integrity(path)
    data = json.loads(path.read_text())
    cut = next(x for x in data if x['name'] == 'bottleneck-zero-W')
    source_side = set(cut['cut'])
    # Zero-withholding residual network has source->cell capacity 1 and
    # cell->sink capacity x=C+B*phi. Cut capacity is strictly below demand.
    phi = (F(1,4), F(1,4), F(1,8), F(1,4))
    x = [F(1) + phi[(i-1)%4] - phi[i] for i in range(4)]
    cut_capacity = sum((F(1) for i in range(4) if i not in source_side), F(0))
    cut_capacity += sum((x[i] for i in range(4) if i in source_side), F(0))
    require(4 in source_side and 5 not in source_side and cut['feasible'] is False and
            cut_capacity == F(cut['sent'], 8) and F(cut['want'], 8) == 4 and
            cut_capacity < 4, 'infeasible cut')


def main():
    packets = sorted((ROOT / 'packets').iterdir())
    require(len(packets) == 10, 'packet count')
    for p in packets:
        load_packet(p.name)
    # Original exported pressure fixtures differed only in experimental budgets;
    # reconstruct their exact bytes and check the recorded historical digests.
    integrity(ROOT / 'inputs.sha256')
    source_hashes = {}
    for line in (ROOT / 'inputs.sha256').read_text().splitlines():
        digest, name = line.split('  ', 1)
        source_hashes[Path(name).name] = digest
    for name in ('cg-8-1e-8', 'cg-8-1e-12', 'cg-8-1e-14', 's0b'):
        base = name + ('-passive-control' if name != 's0b' else '-control')
        b = load_packet(base)
        raw = (ROOT / 'packets' / base).read_bytes()[8:-24*len(b['c'])]
        if name != 's0b':
            raw = bytearray(raw)
            raw[9*8:15*8] = struct.pack('<6d', 0., 0., *([float(64*EPS)]*4))
        require(hashlib.sha256(raw).hexdigest() == source_hashes[name], 'original source provenance')
        if name == 's0b':
            continue
        saturated = load_packet(name + '-theta1-negative')
        lattice = load_packet(name + '-lattice52')
        for field in ('d', 'per', 'dt', 'h', 'cfl', 'b', 'f'):
            require(b[field] == saturated[field] == lattice[field], 'frozen paired input mismatch')
        require(all(x == .5 for x in b['c']) and all(x == 1 for x in b['t']) and
                all(x == 1 for x in saturated['t']) and saturated['c'] == lattice['c'] and
                all(v == float(i//8%8 < 4) for i, v in enumerate(lattice['c'])), 'control composition')
    for tolerance in ('1e-8', '1e-12', '1e-14'):
        prefix = 'cg-8-' + tolerance
        for mode in ('exact', 'lattice52'):
            proof = ROOT / (prefix + '-' + mode + '.json')
            integrity(proof)
            b = load_packet(prefix + ('-lattice52' if mode == 'lattice52' else '-theta1-negative'))
            q = check_witness(b, json.loads(proof.read_text()), mode == 'lattice52')
            if mode == 'exact':
                rounded = list(map(F, b['c']))
                for fid, (d, r, _, _, _) in faces(b).items():
                    value = F(float(q[fid]))
                    rounded[d] -= value
                    rounded[r] += value
                expected = {'1e-8': 57, '1e-12': 73, '1e-14': 70}[tolerance]
                require(sum(not 0 <= x <= 1 for x in rounded) == expected, 'rounded ideal bound count')
                not_binary = sum(F(float(value)) != value for value in q.values())
                require(not_binary == {'1e-8': 141, '1e-12': 158, '1e-14': 147}[tolerance], 'ideal representation count')
    controls()
    mutations()
    if len(sys.argv) > 1:
        require(len(sys.argv) == 4, 'expected native-debug native-release wasm output directories')
        for packet in packets:
            results = [(Path(directory)/packet.name).read_bytes() for directory in sys.argv[1:]]
            require(results[0] == results[1] == results[2], 'cross-target mismatch')
            audit_output(packet.name, load_packet(packet.name), results[0])
            if packet.name == 'cg-8-1e-14-lattice52':
                altered = load_packet(packet.name)
                altered['b'] = (0., *altered['b'][1:])
                expect_failure('failed budget', lambda: audit_output(packet.name, altered, results[0]))
        print('PASS: 10 packets on native-debug, native-release and executed WASM')
    print('PASS: 10 packet identities, 6 primal/residual witness certificates')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, IndexError, TypeError) as error:
        print('FAIL:', error, file=sys.stderr)
        sys.exit(1)
