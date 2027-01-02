# Committed porous transfers

The dependency-free `this_3d::porous` core accepts an observer on a single call.
`Patch::advance_observed` runs the same `advance` step, then passes copies of both
inventories, duration, capacity and uptake to the observer. A rejected step never
calls it. An observer error does not roll back physics. The caller owns the clock,
the archive and any retry of delivery.

Opt into `this-3d-monitor` as a separate crate for integer transport or receipt
inspection. The core retains its `no_std` build and existing entry points. Neither
crate requires a This service or account.

## Connect a host

An application already running the simulation can pass `Readings::try_from`
to `advance_observed` in place of its own observer. For example, with `patch`
and `inventory` initialized by the application, the following performs a single
step. Reuse the returned inventory when stepping again.

```rust
use this_3d_monitor::Readings;
let (uptake, result) = patch.advance_observed(&mut inventory, 0.125, Readings::try_from)?;
let readings = result?;
```

For reproducible one-step experiments, `this_3d_monitor::capture(stamp, input)`
constructs a patch and inventory from integer parameters and returns a JSON
object. It executes the step itself. The caller supplies the identity, version,
context and timestamp of this observation. Publish successive versions in order.

| Field | Contract |
|---|---|
| `object`, `version` | `3d/` followed by a nonempty identity and a positive revision |
| `context`, `stream`, `epoch`, `capture`, `tick`, `hz` | Nonempty context and stream, integer clock fields and positive ticks per second |
| `input` | [Imposed parameters and starting state](examples/inputs.ndjson), including dt in ms, permeability in nm², suction in Pa and viscosity in µPa·s |
| `readings` | Independent rounding of quantities in the committed transfer, volumes in nL and wet depth in µm |

The observer accepts at most one cubic metre per volume and one metre of wet depth.
For a half-way reading it rounds away from zero. The host should account for
quantization when combining rounded measurements. Exact integer balance is
checked only on the frozen cases.

## Replay the example

From the repository root, run

```sh
cargo test --locked -p this-3d --test porous_imbibition
cargo test --locked -p this-3d-monitor --all-targets
cargo run --locked --quiet -p this-3d-monitor --example porous_capture > captures.ndjson
```

The example appends an `oracle` object to each capture for a **separate**
qualification channel. Keep this object out of the stimulus and search policy.
[The frozen protocol](PROTOCOL.md) covers ten cases including a partly filled
patch, viscosity changes, supply and capacity limits, sealed and undriven
controls. The first step transfers 5 000 nL and advances the front to 500 µm.
Changing only viscosity by a factor of four gives 2 500 nL and 250 µm. These
are simulations of planar capillary uptake with an independent analytical
check of the same discretization. They do not measure real samples, splashes,
surface rendering or coupled outlet flow.

## Read the monitor response

Supply the complete trusted `Monitor::view()` JSON from
[This #729](https://github.com/this-rs/this/pull/729) on standard input.

```sh
cargo run --locked --quiet -p this-3d-monitor --example porous_capture -- --inspect < monitor.json
```

The example accepts at most 64 MiB. The library function `inspect` selects
`3d/` rows and diagnoses from `this.monitor/1` and returns them unchanged,
including invalidated history, refusals and unknowns. `receipt_by_id` contains
the corresponding complete receipts under their original decimal IDs. Those
IDs are local to the supplied view. The consumer checks consistency of
origin, revision, instrument, value and proof references. It never grants
authority, infers a winner, rescales readings or promotes a withdrawn result.
Refresh from the current host view to see invalidations. Only the host can
authenticate input, check proof replay and decide which receipts are live.
