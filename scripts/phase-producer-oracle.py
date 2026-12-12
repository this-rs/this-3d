#!/usr/bin/env python3
"""Independent exact auditor of freshly executed Rust producer output.
No optimizer or supplied theta. Standard-library Fraction checks primal/dual,
original-phi caps, theta images, labelled intervals, literal RN, six bounds.
All generated packets, target outputs, timings and summary are retained.
"""
import copy
import hashlib
import json
import math
import os
import random
import struct
import subprocess
import sys
import time
from collections import Counter
from fractions import Fraction as Q
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DELTA = Q(1, 2**52)
M = 2**52
CAPS = [1024, 5242880, 24000000, 2631680]


def require(value, message):
    if not value:
        raise ValueError(message)


def binary(xs):
    return struct.pack('<' + 'd'*len(xs), *xs)


def words(raw):
    require(len(raw) % 8 == 0, 'unaligned')
    return list(struct.unpack('<' + 'd'*(len(raw)//8), raw))


def uint(x):
    return struct.unpack('<Q', struct.pack('<d', x))[0]


def sint(x):
    v = uint(x)
    return v if v < 2**63 else v-2**64


def idx(p, d):
    return p[0] + d[0]*(p[1]+d[1]*p[2])


def box(d=(2, 2, 2), per=(False,)*3):
    n = math.prod(d)
    return dict(d=list(d), per=list(per), dt=1., h=1., cfl=1., b=[1.]*6,
                eta=1e-8, caps=CAPS.copy(), fault=0, short=0, c=[.5]*n,
                f=[[0.]*(n+n//a) for a in d])


def edge(b, low, a, speed):
    d = b['d'].copy()
    d[a] += 1
    p = list(low)
    p[a] += 1
    b['f'][a][idx(p, d)] = speed
    if p[a] == b['d'][a]:
        require(b['per'][a], 'wall fixture')
        p[a] = 0
        b['f'][a][idx(p, d)] = speed


def packet(b):
    return binary([*b['d'], *b['per'], b['dt'], b['h'], b['cfl'], *b['b'],
                   b['eta'], *b['caps'], b['fault'], b['short'], *b['c'],
                   *(x for a in b['f'] for x in a)])


def enumerate_faces(b):
    """Independent LOW-side enumeration, including periodic twins, reversed
    axes/receiver cells (producer enumerates HIGH sides in ascending order)."""
    d = b['d']
    n = len(b['c'])
    out = {}
    scale = Q(float(Q(b['dt'])/Q(b['h'])))
    for a in reversed(range(3)):
        fd = d.copy()
        fd[a] += 1
        for cell in reversed(range(n)):
            p = [cell % d[0], cell//d[0] % d[1], cell//d[0]//d[1]]
            previous = p.copy()
            previous[a] = (p[a]-1) % d[a]
            low = idx(previous, d)
            # Nonperiodic seam stores zero. Both high/low wall are audited.
            speed = b['f'][a][idx(p, fd)]
            if p[a] == 0:
                high = p.copy()
                high[a] = d[a]
                twin = b['f'][a][idx(high, fd)]
                require(binary([speed]) == binary([twin]) if b['per'][a]
                        else speed == twin == 0., 'boundary')
            donor, receiver = (low, cell) if speed >= 0 else (cell, low)
            weight = float(scale*abs(Q(speed)))
            phi = float(Q(weight)*Q(b['c'][donor])) if speed else 0.
            physical = Q(b['dt'])/Q(b['h'])*abs(Q(speed))*Q(b['c'][donor])
            out[3*low+a] = (donor, receiver, Q(phi), physical, abs(Q(speed)))
    require(len(out) == 3*n, 'unique topology')
    return out


def unpack(b, raw):
    out = words(raw)
    n = len(b['c'])
    require(len(out) >= 19+n, 'truncated header')
    stats = out[8+n:19+n]
    result = dict(status=int(out[0]), detail=int(out[1]), report=out[2:8], c=out[8:8+n],
                  aug=int(stats[0]), graph=int(stats[1]), heap=int(stats[2]), audit=int(stats[3]),
                  products=int(stats[4]), peak=int(stats[5]), flow=uint(stats[6]),
                  cost=uint(stats[7])+(sint(stats[8]) << 64), calls=int(stats[9]), payload=int(stats[10]))
    require(result['aug'] <= b['caps'][0], 'augmentation bound')
    for field, cap in zip(['graph', 'heap', 'audit'], b['caps'][1:]):
        require(result[field] <= cap+1, field+' bound (includes rejecting tick)')
    require(result['products'] <= 63*3*n and result['peak'] <= n+2, 'products/heap bound')
    require(result['payload'] <= 288*1024 and result['calls'] <= 1, 'payload/certificate calls')
    if result['status'] in (0, 32):
        require(len(out) == 19+n+12*n+n+n+2, 'evidence length')
        offset = 19+n
        for name, length, decode in [('phi', 3*n, float), ('q', 3*n, float), ('theta', 3*n, float),
                                     ('withheld', 3*n, uint), ('storage', n, uint), ('potential', n+2, sint)]:
            result[name] = list(map(decode, out[offset:offset+length]))
            offset += length
    else:
        require(len(out) == 19+n, 'trailing failure data')
    return result


def audit_network(b, r):
    n = len(b['c'])
    fs = enumerate_faces(b)
    original = list(map(Q, b['c']))
    ks = [int(x/DELTA) for x in original]
    residues = [x-k*DELTA for x, k in zip(original, ks)]
    hs = [M if rem == 0 else M-1 for rem in residues]
    demand = ks.copy()
    ledger = ks.copy()
    flow_balance = [0]*(n+2)
    potentials = r['potential']
    cost = 0
    outgoing = [Q(0)]*n
    weights = [Q(0)]*n

    def arc(u, v, capacity, flow, price):
        nonlocal cost
        require(type(capacity) is int and type(flow) is int and 0 <= flow <= capacity, 'capacity')
        flow_balance[u] -= flow
        flow_balance[v] += flow
        cost += flow*price
        if flow < capacity:
            require(price+potentials[u]-potentials[v] >= 0, 'forward residual')
        if flow:
            require(-price+potentials[v]-potentials[u] >= 0, 'reverse residual')

    for f, (u, v, phi, physical, speed) in fs.items():
        p = int(phi/DELTA)
        floor_loss = phi-p*DELTA
        cap = min(p, math.floor((Q(b['eta'])-floor_loss)/DELTA))
        # Independent exact rational division vs runtime residue comparison.
        require(cap >= 0, 'negative cap')
        # Fraction preserves the RN magnitude but erases signed zero. The
        # moving-face chain has sign(dt) XOR sign(C): h and abs(speed) are
        # nonnegative. Inactive faces keep their canonical +0 amount.
        sign = (uint(b['dt']) ^ uint(b['c'][u])) >> 63
        expected_phi = math.copysign(float(phi), -1. if sign else 1.) if speed else 0.
        require(binary([r['phi'][f]]) == binary([expected_phi]), 'rebuilt phi bits')
        withheld = r['withheld'][f]
        arc(u, v, cap, withheld, 1)
        m = p-withheld
        require(Q(r['q'][f]) == m*DELTA, 'target q unchanged')
        demand[u] -= p
        demand[v] += p
        ledger[u] -= m
        ledger[v] += m
        outgoing[u] += phi
        weights[u] += Q(b['dt'])/Q(b['h'])*speed
    for i in range(n):
        require(outgoing[i] <= original[i], 'exact donor precheck')
        require(weights[i] <= Q(b['cfl']), 'physical CFL with zero phase')
        require(0 <= ledger[i] <= hs[i] and ledger[i] == r['storage'][i], 'storage ledger')
        arc(n, i, hs[i], r['storage'][i], 0)
        arc(i, n+1, demand[i], demand[i], 0)
    require(flow_balance == [0]*n+[-sum(ks), sum(ks)], 'primal conservation')
    require(cost == r['cost'] and r['flow'] == sum(ks), 'objective/target')
    return fs, ks, residues, ledger


def audit_success(b, r):
    fs, ks, residues, ledger = audit_network(b, r)
    n = len(b['c'])
    require(r['calls'] == 1, 'exactly one final certifier')
    old = list(map(Q, b['c']))
    q = list(map(Q, r['q']))
    errors = []
    deviations = []
    carries = 0
    w = wm = physical_error = Q(0)
    for f, (u, v, phi, physical, _) in fs.items():
        theta = r['theta'][f]
        require(0 <= theta <= 1, 'theta range')
        require(binary([theta*r['phi'][f]]) == binary([r['q'][f]]), 'theta image')
        require(Q(float(Q(theta)*phi)) == Q(r['q'][f]), 'exact rational RN image')
        require(q[f] != 0 or theta == 0, 'zero theta rule')
        w += phi-q[f]
        wm = max(wm, phi-q[f])
        physical_error += abs(phi-physical)
    for i in range(n):
        candidate = b['c'][i]
        label = ks[i]
        rp = old[i]
        for outgoing in (True, False):
            for f, (u, v, phi, _, _) in sorted(fs.items()):
                if (u if outgoing else v) != i:
                    continue
                sign = -1 if outgoing else 1
                rp += sign*phi
                m = int(q[f]/DELTA)
                label += sign*m
                if m:
                    candidate = float(Q(candidate)+sign*q[f])
                require(0 <= label <= (M if residues[i] == 0 else M-1), 'label bounds')
                if residues[i]:
                    require(label*DELTA <= Q(candidate) <= (label+1)*DELTA, 'closed interval')
                    carries += Q(candidate) == (label+1)*DELTA
                else:
                    require(Q(candidate) == label*DELTA, 'exact zero-residue path')
        require(binary([candidate]) == binary([r['c'][i]]), 'literal candidate bits')
        rq = ledger[i]*DELTA+residues[i]
        errors.append(abs(Q(candidate)-rq))
        deviations.append(abs(Q(candidate)-rp))
    volume = Q(b['h'])**3
    exact = [w*volume, wm*volume, physical_error*volume,
             (w+physical_error)*volume, sum(errors)*volume, sum(deviations)*volume]
    drift = abs(sum(map(Q, r['c']))-sum(old))*volume
    require(drift <= exact[4], 'inventory drift bounded by E')
    for upper, value, limit in zip(r['report'], exact, b['b']):
        require(math.isfinite(upper) and value <= Q(upper) <= Q(limit), 'six budget enclosure')
    require(exact[4] <= n*DELTA*volume, 'residual theorem bound')
    return dict(exact=list(map(str, exact)), drift=str(drift), carries=carries,
                positive_faces=sum(phi > 0 for _, _, phi, _, _ in fs.values()),
                erased_faces=sum(phi > 0 and not q[f] for f, (_, _, phi, _, _) in fs.items()))


def audit_nonimage(b, r):
    fs, _, _, _ = audit_network(b, r)
    require(r['calls'] == 0, 'no certificate after nonimage')
    f = r['detail']
    phi, q = fs[f][2], Q(r['q'][f])
    # Independent exact midpoint interval criterion; NOT a second bit-search.
    prev = Q(math.nextafter(float(q), -math.inf))
    nxt = Q(math.nextafter(float(q), math.inf))
    lo, hi = (prev+q)/(2*phi), (q+nxt)/(2*phi)
    first = float(lo)
    if Q(first) < lo or (Q(first) == lo and uint(float(q)) & 1):
        first = math.nextafter(first, math.inf)
    require(Q(first) > hi or (Q(first) == hi and uint(float(q)) & 1), 'genuine nonimage interval')


def audit_case(b, raw, expected):
    r = unpack(b, raw)
    if expected is not None:
        require(r['status'] in expected, 'expected '+str(expected)+' got '+str(r['status']))
    if r['status']:
        require(binary(r['c']) == binary(b['c']), 'failure C bit rollback')
        require(binary(r['report']) == binary([-17.]*6), 'failure report rollback')
        if r['status'] == 32:
            audit_nonimage(b, r)
        return r, None
    return r, audit_success(b, r)


def corpus():
    cases = {}
    def put(name, b, expected=(0,)):
        cases[name] = (b, expected)
    b = box()
    b['c'][0] = -0.
    put('negative-zero', b)
    b = box(); b['c'] = [-0.]*8
    edge(b, (0, 0, 0), 0, .25)
    put('moving-negative-zero', b)
    # Cross source signs independently of Fraction's zero normalization.
    for dt_name, dt in [('positive', 0.), ('negative', -0.)]:
        for phase_name, phase in [('positive', 0.), ('negative', -0.), ('occupied', .5)]:
            for speed_name, speed in [('positive', .25), ('negative', -.25),
                                      ('positive-zero', 0.), ('negative-zero', -0.)]:
                b = box(); b['dt'] = dt; b['c'] = [phase]*8
                edge(b, (0, 0, 0), 0, speed)
                put(f'zero-dt-{dt_name}-phase-{phase_name}-speed-{speed_name}', b)
    b = box(); b['c'][0] = float.fromhex('0x1.0000000000000p-1022')
    put('min-normal-no-transport', b)
    b = box(); b['c'][0] = 2.**-1022
    edge(b, (0, 0, 0), 0, .5)
    put('subnormal-product', b, (4,))
    b = box(); b['caps'][0] = 1025
    put('augmentation-config-too-large', b, (22,))
    b = box(); b['eta'] = float('nan')
    put('zero-flow-nan-eta', b, (4,))
    for numerator, denominator, power, name, status in [(22, 15, -40, '22-15', 32),
                                                       (49, 1, -36, '49-1', 0),
                                                       (3, 1, -40, 'fresh-saturated', 0)]:
        b = box((4, 2, 2), (True, False, False))
        b['c'] = [1.]*16
        for i, x in enumerate([numerator, numerator, denominator, numerator]):
            edge(b, (i, 0, 0), 0, math.ldexp(x, power))
        put(name, b, (status,))
    b = box()
    b['c'][1] = math.nextafter(.5, 0.)
    edge(b, (0, 0, 0), 0, float(2*DELTA))
    put('carry-nonzero-drift', b)
    b = box()
    b['dt'] = .1
    b['h'] = .7
    edge(b, (0, 0, 0), 0, math.ldexp(1., -30))
    put('nonbinary-physical-reference', b)
    # Existing immutable velocities, NEW C fields; no theta consumed.
    source = json.loads((ROOT/'tests/fixtures/phase-feasibility/metadata/cg-8-1e-12-lattice52.json').read_text())
    for profile in ['nearfull', 'mixed', 'subgrid', 'saturated']:
        b = box(tuple(source['d']), tuple(source['per']))
        for key in ['dt', 'h', 'cfl', 'b', 'f']:
            b[key] = copy.deepcopy(source[key])
        pool = [.1, .2, .3, math.nextafter(.5, 0.), .7, math.nextafter(.75, 0.)]
        if profile == 'nearfull':
            b['c'] = [math.nextafter(1., 0.) if i//8 % 8 < 4 else 0. for i in range(512)]
        elif profile == 'mixed':
            b['c'] = [pool[i % 6] for i in range(512)]
        elif profile == 'subgrid':
            b['c'] = [2.**-54]*512
        else:
            b['c'] = source['c'].copy()
        put('n8-'+profile, b, (0,))
    # Fixed independent fresh-field seed, not success-filtered. Includes feasible
    # lattice targets that legitimately lack theta images; no fixture retuning.
    rng = random.Random(0xC055)
    for index in range(48):
        side = 2+index % 3
        b = box((side,)*3, (True,)*3)
        pool = [0., .1, .2, .3, .5, .7, math.nextafter(1., 0.), 1., 2.**-54]
        b['c'] = [rng.choice(pool) for _ in b['c']]
        for cell in range(len(b['c'])):
            xyz = (cell % side, cell//side % side, cell//side//side)
            for a in range(3):
                speed = math.ldexp(rng.choice([-3, -1, 0, 1, 3]), -35-index % 18)
                edge(b, xyz, a, speed)
        put(f'seeded-{index:02}', b, (0, 32))
    # Individually specified structural, resource, range, and late failure gates.
    for short in range(1, 21):
        b = box(); b['short'] = short
        put(f'short-{short:02}', b, (21,))
    for i, name, status in [(0, 'augmentation', 25), (1, 'graph', 26), (2, 'heap', 27), (3, 'audit', 28)]:
        b = box(); b['caps'][i] = 0
        put('cap-'+name, b, (status,))
    for fault, name, status in [(1, 'index', (24,)), (2, 'overflow', (23,)), (3, 'primal', (31,)),
                                (4, 'residual', (23, 31)), (5, 'reconstruction', (33,)), (6, 'late', (34,))]:
        b = box(); b['fault'] = fault
        put('fault-'+name, b, status)
    b = box(); b['c'][0] = 2.**-1074
    put('subnormal-C', b, (4,))
    b = box(); b['h'] = 2.**1023; b['dt'] = 2.**-1022
    put('underflow-scale', b, (4,))
    b = box(); b['dt'] = 0.; b['b'][0] = -1.
    put('zero-dt-invalid-budget', b, (22,))
    b = box(); b['c'] = [0.]*8; b['cfl'] = .5
    edge(b, (0, 0, 0), 0, .75)
    put('zero-phase-physical-CFL', b, (5,))
    b = box(); b['f'][0][2] = .25
    put('highwall', b, (3,))
    b = box((2,)*3, (True,)*3); b['f'][0][0] = -0.
    put('signed-zero-twin', b, (3,))
    b = box(); b['f'][2][-1] = float('nan')
    put('zero-transport-nan-speed', b, (4,))
    b = box(); b['eta'] = 0.; edge(b, (0, 0, 0), 0, 2.**-53)
    put('eta-floor-loss-infeasible', b, (29,))
    return cases


def run_targets(out, directory, timings):
    results = []
    for target in ['native-debug', 'native', 'wasm']:
        result = out/(directory.name+'-'+target)
        result.mkdir()
        cmd = ([str(out/target), str(directory), str(result)] if target != 'wasm' else
               [os.environ.get('NODE', 'node'), str(ROOT/'scripts/phase-ledger-wasm.mjs'),
                str(out/'producer.wasm'), str(directory), str(result)])
        start = time.perf_counter()
        subprocess.run(cmd, check=True, timeout=600)
        timings[directory.name+'-'+target] = time.perf_counter()-start
        results.append(result)
    return results


def compare(b, paths, name):
    raws = [p.joinpath(name+'.bin').read_bytes() for p in paths]
    # size_of(usize) affects certificate scratch payload only. Every other byte,
    # including work counters, errors, theta, potentials, C/report, must agree.
    payload_word = 18+len(b['c'])
    normalized = [r[:8*payload_word]+b'\0'*8+r[8*(payload_word+1):] for r in raws]
    require(len(set(normalized)) == 1, name+' cross-target bits')
    return raws


def main():
    out = Path(sys.argv[1]).resolve()
    cases = corpus()
    directory = out/'fresh'
    directory.mkdir()
    for name, (b, _) in cases.items():
        (directory/(name+'.bin')).write_bytes(packet(b))
    timings = {}
    paths = run_targets(out, directory, timings)
    checked = {}
    summaries = {}
    for name, (b, expected) in cases.items():
        raws = compare(b, paths, name)
        try:
            r, summary = audit_case(b, raws[0], expected)
            for raw in raws[1:]:
                audit_case(b, raw, expected)
        except Exception as e:
            raise ValueError(name+': '+str(e)) from e
        checked[name] = r
        if summary:
            summaries[name] = summary
    require(Q(summaries['carry-nonzero-drift']['drift']) > 0, 'nonzero carry drift')
    require(summaries['carry-nonzero-drift']['carries'] > 0, 'upper labelled endpoint')
    require(Q(summaries['n8-mixed']['drift']) > 0, 'arbitrary C nonzero drift')
    require(summaries['n8-subgrid']['positive_faces'] == 768 and
            summaries['n8-subgrid']['erased_faces'] == 768, 'explicit 100 percent subgrid erasure')
    require(any(checked[n]['status'] == 0 for n in checked if n.startswith('seeded-')), 'fresh seeded positives')
    # Six separate inclusive report boundaries and predecessor rejections. Inputs
    # are unchanged; ceilings are test vectors, never adjusted after a failure.
    boundaries = {}
    for budget in range(6):
        name = next(n for n, r in checked.items() if r['status'] == 0 and r['report'][budget] > 0)
        for adjacent in (False, True):
            b = copy.deepcopy(cases[name][0])
            value = checked[name]['report'][budget]
            b['b'][budget] = math.nextafter(value, 0.) if adjacent else value
            key = f'budget-{budget}-'+('predecessor' if adjacent else 'inclusive')
            boundaries[key] = (b, (10+budget,) if adjacent else (0,))
    for i, key, status in [(0, 'aug', 25), (1, 'graph', 26), (2, 'heap', 27), (3, 'audit', 28)]:
        for adjacent in (False, True):
            b = copy.deepcopy(cases['49-1'][0])
            b['caps'][i] = checked['49-1'][key]-int(adjacent)
            name = 'resource-'+key+'-'+('predecessor' if adjacent else 'inclusive')
            boundaries[name] = (b, (status,) if adjacent else (0,))
    directory = out/'boundaries'; directory.mkdir()
    for name, (b, _) in boundaries.items():
        (directory/(name+'.bin')).write_bytes(packet(b))
    boundary_paths = run_targets(out, directory, timings)
    for name, (b, expected) in boundaries.items():
        for raw in compare(b, boundary_paths, name):
            audit_case(b, raw, expected)
    # Actual checker mutation gates: never fake the validator with a second hash.
    b = cases['49-1'][0]
    pristine = checked['49-1']
    mutations = []
    for label, change in [
        ('q', lambda r: r['q'].__setitem__(0, math.nextafter(r['q'][0], math.inf))),
        ('phi', lambda r: r['phi'].__setitem__(0, r['phi'][0]*2)),
        ('capacity', lambda r: r['withheld'].__setitem__(0, M)),
        ('conservation', lambda r: r['storage'].__setitem__(0, r['storage'][0]-1)),
        ('dual', lambda r: r['potential'].__setitem__(0, 2**60)),
        ('theta', lambda r: r['theta'].__setitem__(0, 1.)),
        ('candidate', lambda r: r['c'].__setitem__(0, .5)),
        ('budget', lambda r: r['report'].__setitem__(0, 0.)),
    ]:
        altered = copy.deepcopy(pristine); change(altered)
        try:
            audit_success(b, altered)
        except ValueError:
            mutations.append(label)
        else:
            raise AssertionError('mutation escaped: '+label)
    altered = copy.deepcopy(checked['moving-negative-zero'])
    altered['phi'][0] = 0.
    try:
        audit_success(cases['moving-negative-zero'][0], altered)
    except ValueError:
        mutations.append('signed-zero-phi')
    else:
        raise AssertionError('signed-zero phi mutation escaped')
    for phase in ['occupied', 'negative']:
        name = f'zero-dt-negative-phase-{phase}-speed-positive'
        altered = copy.deepcopy(checked[name])
        altered['phi'][0] = -altered['phi'][0]
        try:
            audit_success(cases[name][0], altered)
        except ValueError as error:
            require(str(error) == 'rebuilt phi bits', 'wrong zero-sign mutation gate')
            mutations.append('signed-zero-dt-'+phase)
        else:
            raise AssertionError('dt/C signed-zero phi mutation escaped')
    hashes = {str(p.relative_to(out)): hashlib.sha256(p.read_bytes()).hexdigest()
              for p in sorted(out.rglob('*.bin'))}
    report = dict(cases=len(cases), boundary_cases=len(boundaries), targets=3,
                  status_counts=dict(Counter(r['status'] for r in checked.values())),
                  maxima={key: max(r[key] for r in checked.values())
                          for key in ['aug', 'graph', 'heap', 'audit', 'products', 'peak', 'payload']},
                  timings_seconds=timings, mutations=mutations, successes=summaries,
                  cases_stats={n: {k: v for k, v in r.items() if k in ['status', 'detail', 'aug', 'graph', 'heap', 'audit', 'products', 'peak', 'calls', 'payload']}
                               for n, r in checked.items()}, hashes=hashes,
                  scope='Private partial producer, not completeness, relative fidelity, pressure or physics')
    (out/'producer-summary.json').write_text(json.dumps(report, indent=2)+'\n')
    print(json.dumps({k: report[k] for k in ['cases', 'boundary_cases', 'targets', 'status_counts', 'maxima', 'timings_seconds', 'mutations']}, indent=2))


if __name__ == '__main__':
    main()
