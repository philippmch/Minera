"""Capture public Monte Carlo simulations whose simulated cases can be empty.

    TZ=UTC python scripts/capture-monte-carlo-empty-case-bank.py \\
        --output docs/monte-carlo-empty-case-bank.json.gz

Seeded nets with silent paths from the source to the sink (a silent bypass,
a choice with a silent branch, silent chains, a silent fork and join around
two optional activities, and a loop with a silent skip), with explicit
stochastic maps or a map fitted from a source log that holds empty traces,
go through the public PETRI_SEMAPH_FIFO simulation after numpy.random.seed,
as in scripts/capture-monte-carlo-numpy-bank.py (whose helpers this script
reuses). Some simulated cases then fire only silent transitions.

The reference hands its weighted choice the enabled transitions in Python set
order, which follows object identity. With four transitions enabled at once
that order need not agree with one order of all transitions (set slots
collide), while the native test reproduces an outcome under some single
transition order. numpy.random.choice is wrapped to record the lists it
receives, and only outcomes of runs whose lists agree with one transition
order are kept. Each call runs eight times on freshly built nets under four
hash seeds; every distinct kept outcome is stored.
"""
import argparse
import gzip
import importlib.util
import itertools
import json
import os
from pathlib import Path
import random
import subprocess
import sys

BANK_SEED = 20261126
CASES = 120
REPEATS = 8
HASH_SEEDS = [0, 1, 2, 3]

_spec = importlib.util.spec_from_file_location(
    'numpy_bank', Path(__file__).with_name('capture-monte-carlo-numpy-bank.py'))
numpy_bank = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(numpy_bank)


def topology(shape):
    # (places, transitions [(name, label)], arcs [(source, target)], initial, final)
    if shape == 'bypass':
        transitions = [('t0', 'A'), ('t1', 'B'), ('t2', None)]
        arcs = [('p0', 't0'), ('t0', 'p1'), ('p1', 't1'), ('t1', 'p2'), ('p0', 't2'), ('t2', 'p2')]
        return ['p0', 'p1', 'p2'], transitions, arcs, {'p0': 1}, {'p2': 1}
    if shape == 'choice_tau':
        transitions = [('t0', 'A'), ('t1', 'B'), ('t2', None)]
        arcs = [a for name in ('t0', 't1', 't2') for a in [('p0', name), (name, 'p1')]]
        return ['p0', 'p1'], transitions, arcs, {'p0': 1}, {'p1': 1}
    if shape == 'tau_chain':
        transitions = [('t0', None), ('t1', 'A'), ('t2', None)]
        arcs = [('p0', 't0'), ('t0', 'p1'), ('p1', 't1'), ('t1', 'p2'), ('p1', 't2'), ('t2', 'p2')]
        return ['p0', 'p1', 'p2'], transitions, arcs, {'p0': 1}, {'p2': 1}
    if shape == 'tau_par':
        transitions = [('t0', None), ('t1', 'A'), ('t2', None), ('t3', 'B'), ('t4', None), ('t5', None)]
        arcs = [('p0', 't0'), ('t0', 'p1'), ('t0', 'p2'), ('p1', 't1'), ('t1', 'p3'), ('p1', 't2'),
                ('t2', 'p3'), ('p2', 't3'), ('t3', 'p4'), ('p2', 't4'), ('t4', 'p4'), ('p3', 't5'),
                ('p4', 't5'), ('t5', 'p5')]
        return [f'p{i}' for i in range(6)], transitions, arcs, {'p0': 1}, {'p5': 1}
    # loop_skip: a silent skip to the end, or A and then B to the end or a silent loop back
    transitions = [('t0', 'A'), ('t1', 'B'), ('t2', None), ('t3', None)]
    arcs = [('p0', 't0'), ('t0', 'p1'), ('p1', 't1'), ('t1', 'p2'), ('p1', 't2'), ('t2', 'p0'),
            ('p0', 't3'), ('t3', 'p2')]
    return ['p0', 'p1', 'p2'], transitions, arcs, {'p0': 1}, {'p2': 1}


def specs():
    rng = random.Random(BANK_SEED)
    shapes = ['bypass', 'choice_tau', 'tau_chain', 'tau_par', 'loop_skip']
    for index in range(CASES):
        shape = shapes[index % len(shapes)]
        places, transitions, arcs, initial, final = topology(shape)
        if index % 3 == 2:
            # Fitted from a source log, some of whose traces are empty.
            spec = dict(name=f'me-{index:03d}', shape=shape, places=places, transitions=transitions,
                        arcs=arcs, initial=initial, final=final,
                        seed=rng.choice([1, 7, 42, 2026, 5, 9]), simulations=rng.randint(2, 9),
                        capacity=rng.choice([1, 1, 2]))
            if index % 2:
                spec['arrival'] = rng.choice([0.5, 1, 3, 10, 50])
            traces = [[] if rng.random() < 0.3 else numpy_bank.playout(spec, rng)
                      for _ in range(rng.randint(2, 8))]
            if not any(traces):
                traces[0] = numpy_bank.playout(spec, rng)
            spec['traces'] = traces
            yield spec
            continue
        weights = {name: rng.choice([1, 1, 2, 3, 0.5, 5]) for name, _ in transitions}
        yield dict(name=f'me-{index:03d}', shape=shape, places=places, transitions=transitions,
                   arcs=arcs, initial=initial, final=final,
                   laws={name: numpy_bank.law(rng) for name, _ in transitions}, weights=weights,
                   seed=rng.choice([1, 7, 42, 2026, 5, 9, 11, 13]), simulations=rng.randint(2, 9),
                   arrival=rng.choice([0.5, 1, 3, 10, 50]), capacity=rng.choice([1, 1, 1, 2, 3]))


def child():
    import numpy
    received = []
    choice = numpy.random.choice

    def recording_choice(values, *args, **kwargs):
        try:
            received.append(tuple(transition.name for transition in values))
        except (TypeError, AttributeError):
            pass
        return choice(values, *args, **kwargs)

    numpy.random.choice = recording_choice
    rows = {}
    for spec in specs():
        seen = []
        for _ in range(REPEATS):
            received.clear()
            observed = numpy_bank.outcome(spec)
            lists = set(received)
            names = sorted({name for entry in lists for name in entry})
            consistent = any(all(sorted(entry, key=order.index) == list(entry) for entry in lists)
                             for order in itertools.permutations(names))
            if consistent and observed not in seen:
                seen.append(observed)
        rows[spec['name']] = seen
    json.dump(rows, sys.stdout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--child', action='store_true')
    args = parser.parse_args()
    if args.child:
        child()
        return
    assert os.environ.get('TZ') == 'UTC', 'Run captures with TZ=UTC for reproducible public timestamps'
    import pm4py
    assert pm4py.__version__ == '2.7.22'
    observations = {}
    for hash_seed in HASH_SEEDS:
        output = subprocess.run([sys.executable, __file__, '--child'], check=True, capture_output=True,
                                env=dict(os.environ, PYTHONHASHSEED=str(hash_seed))).stdout
        for name, seen in json.loads(output).items():
            bucket = observations.setdefault(name, [])
            for observed in seen:
                if observed not in bucket:
                    bucket.append(observed)
    cases = [dict(spec, observed=observations[spec['name']]) for spec in specs()
             if observations.get(spec['name'])]
    document = dict(reference='2.7.22', bank_seed=BANK_SEED, hash_seeds=HASH_SEEDS, repeats=REPEATS,
                    environment=dict(TZ='UTC'), cases=cases)
    args.output.write_bytes(gzip.compress(json.dumps(document, sort_keys=True).encode(), mtime=0))
    outcomes = [observed for case in cases for observed in case['observed']]
    print(len(cases), 'cases,', len(outcomes), 'outcomes,',
          sum('error' in observed for observed in outcomes), 'errors,',
          sum('traces' in observed and any(not trace for trace in observed['traces']) for observed in outcomes),
          'with empty cases')


if __name__ == '__main__':
    main()
