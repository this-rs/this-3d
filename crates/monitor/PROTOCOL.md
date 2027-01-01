# Porous transfer, version 1

Frozen before the first capture on This-3D `bb7fbc4f8fa1ca56383dd49f5d09d6e334a69ad8`. [The ten inputs](examples/inputs.ndjson) contain only measured initial volumes and imposed parameters. No training or hidden random state. Each line starts an independent experiment `3d/patch-NN` numbered from 01. Stream per object, version and epoch 1, capture equal to the line number, tick equal to elapsed milliseconds at 1000 Hz.

One backward Euler step of `porous::Patch::advance`. Record available and absorbed volume before and after the step, amount transferred and capacity in nL and final wet depth in µm. Round each independently to the nearest integer, halfway away from zero. Keep all seven codes for every line.

For a separate analytical check of the discrete step let p be porosity in fractions and A the void area in mm². For initial depth x in µm, the depth increment d satisfies

    d (x + d) = k_nm² · suction_Pa · dt_ms / (1000 · viscosity_µPa·s · p)
    x = initial_absorbed_nL / A

Use the positive quadratic root, limited by supply and remaining pore space. Required agreement is exact at the seven stated resolutions, including the zero-permeability and zero-suction controls. Also require no new volume at either control, no negative reservoir and no excess uptake beyond capacity. Failure of one case fails the check. This checks the finite-step implementation. It does not validate the constitutive law against measured materials or bound time discretization error.
