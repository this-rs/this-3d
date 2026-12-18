# Hydraulic model disagreement witness

This integration test holds the reservoir geometry, starting heights, gravity and discharge coefficient fixed. It compares the production quasi-static submerged link with a test-only, uncalibrated model with an inertial flow state initially at rest. The second model treats inertia as a lumped parameter, not a prediction of waves, viscosity or measured apparatus.

The bounded generator enumerates 144 admissible cases per geometry, then retains the largest absolute transfer difference. The selected case is rerun with finer integration and smaller quasi-static steps. The test only accepts disagreement that survives refinement, and includes equilibrium and dry-domain controls. This separates sensitivity to an assumption from sensitivity to the timestep on these witnesses. It does not decide which model better describes real equipment.

There are no new production APIs or dependencies. The reduced inertial equation includes an energy check and is used only while both surfaces stay above the port. It is not a free-surface simulation.
