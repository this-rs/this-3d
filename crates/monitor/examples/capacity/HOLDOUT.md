# Allocation holdout, protocol v1

Freeze [24 additional coupons](holdout.json) on top of `31f6b41` before
any evaluation. All zero-based indices 0–23 are held out. No donor rows,
substitutions, tuning or exclusions. Each of six synthetic families has
two dry and two prewetted coupons. Geometry, pore structure, exposure
and viscosity vary. Material names describe parameter families of the
same horizontal model and imply no validation on actual specimens.

Reuse the [original protocol](PROTOCOL.md) for all physical units, fresh
inventories, cuts, classes, balances, rounding and independent reference.
For this holdout only, assign probe 5 by shuffling a supply schedule
independently of every coupon parameter and outcome. The committed
array is authoritative. The generation procedure in Python 3 was

```python
import random

schedule = [200, 600, 1200, 2400, 4800] * 4 + [600, 1200, 2400, 1200]
random.Random(511024).shuffle(schedule)
```

Expose only the cuts and novel supply in advance. Use probes 0–3 for
selection. Keep probe 4 (250 000 nL supply), probe 5, all references and
unbought responses hidden until the policy has committed its decisions.
The producer audit checks all 144 addresses after policy freeze. Require
exact agreement, report every disagreement and retain ambiguous cases.
Use separate object and stream names `3d/holdout-{index}-{probe}`.
