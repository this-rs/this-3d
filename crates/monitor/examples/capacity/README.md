# A single porous supply challenge

[Protocol and limits](PROTOCOL.md) · [Frozen inputs](cases.json) · [Rust producer](main.rs)

The inputs and protocol were frozen in `a5f4714` before evaluation.
From the repository root, request one fresh measurement by zero-based
coupon and probe number.

```sh
cargo run --locked -p this-3d-monitor --example capacity -- 6 2
```

The original bank accepts exactly two integer arguments. Coupons are numbered
0–17. Probes 0–3 each return a binary response to one cut, probe 4 returns
an integer transfer in nL under excess supply, and probe 5 returns a binary
response to an unseen supply. An invalid address, rejected step or failed
volume balance terminates the command with a nonzero exit code.

Each requested address calls `this_3d_monitor::Input::advance` once. The existing
bridge runs `porous::Patch::advance_observed`, registers the actual before
and after inventories and converts committed transfers to nL. The example
checks the balances before reducing the result to one reading. No other
supply is exercised for that address. The engine is stateless across calls.

Each response contains one JSON line with exactly two fields.

* `frame` carries a transport object and stream named
  `3d/run-{index}-{probe}`, version and epoch 1, capture number
  `6 * index + probe + 1`, elapsed milliseconds as tick at 1000 Hz,
  a horizontal coupon context including family and role, the exact
  imposed `input` in bridge units, and a single `readings.value`.
* `oracle` is the corresponding reference code computed separately
  from that stimulus by the closed form in the protocol. It has no role
  in committing the transfer. The host can challenge the receipt with it.

The application owns the choice and billing of each probe. It should show
the solver only `cuts` and `novel` before any purchase. After a purchase it
can disclose the measured bit. Hold back the excess supply and novel probes
until the relevant predictions are committed. The frame input supports
replay and could reveal the answer if exposed to the research policy.

## Separate allocation holdout

The [24 new coupons](holdout.json) and their [protocol](HOLDOUT.md)
were frozen in `6dbe330`.

**Protocol deviation.** The frozen document miscounts the initial
wetting conditions in two families. Felt has three dry coupons and one
prewetted coupon. Textile has one dry and three prewetted. The other four
families have two of each. The total is 12 dry and 12 prewetted.
The first producer test exposed the discrepancy. All 24 frozen inputs
remain in place, and the test checks the exact counts by family.

Probe meanings and wire fields stay unchanged.
Object and stream now use `3d/holdout-{index}-{probe}`. The following
example buys one challenge, with indices 0–23 and probes 0–5.

```sh
cargo run --locked -p this-3d-monitor --example capacity -- --holdout 6 2
```

For a complete audit after freezing the policy, omit the two numbers.
Keep this output out of the selection process. It contains every
measurement and reference.

```sh
cargo run --locked -p this-3d-monitor --example capacity -- --holdout > holdout.jsonl
```

The batch emits 144 independent responses in ascending coupon order,
probes 0 through 5 within each coupon. The runtime CI job checks its
length and compares the last line to the same probe bought separately.

## Fresh cohort

The [next 24 coupons](fresh.json) use six additional synthetic material
families. The [frozen protocol and generation procedure](FRESH.md) are
available at `6fac1f1`, before evaluation. Each family has two dry
coupons and two prewetted coupons. The cuts, analytical control and
discrete physical law are shared across cohorts.

Use the same zero-based addressing with `--fresh`. The two commands below
request one measurement and the full 144-record audit respectively.

```sh
cargo run --locked -p this-3d-monitor --example capacity -- --fresh 10 2
cargo run --locked -p this-3d-monitor --example capacity -- --fresh > fresh.jsonl
```

Each frame uses object and stream `3d/fresh-{index}-{probe}`. The batch
orders addresses exactly as `--holdout` does. Keep the audit file and
the raw input parameters outside the host's probe selection process.

## Reproduce the producer checks

```sh
cargo fmt -p this-3d-monitor -- --check
cargo clippy --locked -p this-3d-monitor --all-targets -- -D warnings
cargo test --locked -p this-3d-monitor --all-targets
```

The example tests explicitly exercise all three grids outside the adaptive
study. Each call produces its own independent reference. After all six
calls per coupon they also compare the binary readings to the independently
acquired excess-supply reading and check for collisions in stream identity.
Separate controls reject invalid probe addresses and corrupted balances.
The runtime CI job additionally compares two command-line captures of the
same novel challenge byte for byte.

## Frozen producer audit

The local run of all 108 addresses in the frozen bank conserved both
inventories at nL resolution and matched the reference on every call.
All 18 high-supply probes returned a positive uptake, spanning 60–5 159 nL.
This is a full producer audit, separate from the host's adaptive budget.

| Split | Class 0 | Class 1 | Class 2 | Class 3 | Class 4 |
|---|---:|---:|---:|---:|---:|
| Six donors | 1 | 1 | 2 | 1 | 1 |
| Twelve blind targets | 1 | 4 | 2 | 3 | 2 |

Although every novel supply differs from all four cuts, the frozen cycle
happened to place all 18 outside the corresponding true class interval.
Thus an exact class is sufficient to infer each novel binary in this bank.
These cases provide no evidence for prediction inside an unresolved interval.

To reproduce the raw sequence and its digest, use Bash at the repository root.

```bash
set -eo pipefail
cargo build --locked -p this-3d-monitor --example capacity
for index in {0..17}; do
    for probe in {0..5}; do
        "${CARGO_TARGET_DIR:-target}/debug/examples/capacity" "$index" "$probe"
    done
done | sha256sum
```

Local SHA-256 of those 108 newline-terminated records was
`b67d94d90f38be3db45e46f1f9b854bb55624c9182616d6d48040715bc37c38a`.
