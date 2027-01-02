#!/bin/sh
# Optional independent graph persistence witness, not required by the 3-D
# geometry tests. Requires the Obrain CLI with GQL support and jq. No database
# path is accepted: create a fresh temporary graph and remove it afterward.
set -eu
cd "$(dirname "$0")/.."
command -v obrain >/dev/null
command -v jq >/dev/null
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT HUP INT TERM
db="$work/graph"
cargo run --quiet --locked --example observation_graph > "$work/teach.json"
jq -e '.scope=="generated-native-virtual-fixture" and .phase=="teach" and .retarget.reached and (.hypotheses|length)==3' "$work/teach.json" >/dev/null
obrain init "$db" --mode lpg --format json >/dev/null
query() { obrain query "$db" "$1" --format json; }
query 'INSERT (:Skill {id:"synthetic-inverse-observation",scope:"generated-native-virtual-fixture",contract:"this.inverse_observation/1"})' >/dev/null
# Only numeric fields enter query text from the local native receipt.
bounds=$(jq -er '.bounds|[.min_confidence,.max_sigma_px,.max_combined_sigma_px,.max_residual_sigma,.min_parallax2]|map(numbers)|join(",")' "$work/teach.json")
IFS=, read -r confidence sigma combined residual parallax <<PARAM
$bounds
PARAM
query "MATCH (s:Skill {id:\"synthetic-inverse-observation\"}) INSERT (s)-[:USES]->(:ObservationContract {id:\"camera-ray-v1\",min_confidence:$confidence,max_sigma_px:$sigma,max_combined_sigma_px:$combined,max_residual_sigma:$residual,min_parallax2:$parallax,scope:\"virtual-camera\"})" >/dev/null
query 'MATCH (s:Skill {id:"synthetic-inverse-observation"}) INSERT (s)-[:USES]->(:NativeHypothesis {id:"two-bone/1",generator:"this-3d-kinematics::solve_two_bone",scope:"synthetic-geometric-proof"})' >/dev/null
reprojection=$(jq -er '.reprojection_max_px|numbers' "$work/teach.json")
query "MATCH (s:Skill {id:\"synthetic-inverse-observation\"}) INSERT (s)-[:VERIFIED_BY]->(:ReprojectionReceipt {id:\"teach\",max_px:$reprojection,scope:\"virtual-camera\"})" >/dev/null
for feature in 1 2 3; do
  metrics=$(jq -er --argjson f "$feature" '.hypotheses[]|select(.feature==$f)|[.position_m[],.parallax2,.ray_separation_m]|map(numbers)|join(",")' "$work/teach.json")
  IFS=, read -r px py pz parallax2 separation <<PARAM
$metrics
PARAM
  query "MATCH (s:Skill {id:\"synthetic-inverse-observation\"}) INSERT (s)-[:HAS_FEATURE]->(:ObservationFeature {id:$feature,time_ns:1,x_m:$px,y_m:$py,z_m:$pz,parallax2:$parallax2,ray_separation_m:$separation})" >/dev/null
  for view in 0 1 2; do
    # The role is selected locally; graph content cannot choose an action.
    role=Fit
    if [ "$view" = 2 ]; then role=HeldOut; fi
    metrics=$(jq -er --argjson f "$feature" --argjson v "$view" '.hypotheses[]|select(.feature==$f)|.views[$v]|[.observation,.camera,.observed_px[],.projected_px[],.residual_px,.combined_sigma_px]|map(numbers)|join(",")' "$work/teach.json")
    IFS=, read -r observation camera ox oy qx qy residual_px combined_sigma_px <<PARAM
$metrics
PARAM
    query "MATCH (:Skill {id:\"synthetic-inverse-observation\"})-[:HAS_FEATURE]->(f:ObservationFeature {id:$feature}) INSERT (f)-[:REPROJECTED]->(:ViewReceipt {id:$observation,camera:$camera,role:\"$role\",observed_x:$ox,observed_y:$oy,projected_x:$qx,projected_y:$qy,residual_px:$residual_px,combined_sigma_px:$combined_sigma_px})" >/dev/null
  done
done
rotations=$(jq -er '.retarget|[.root_rotation[],.mid_rotation[]]|map(numbers)|join(",")' "$work/teach.json")
IFS=, read -r q0 q1 q2 q3 q4 q5 q6 q7 <<PARAM
$rotations
PARAM
query "MATCH (s:Skill {id:\"synthetic-inverse-observation\"}) INSERT (s)-[:HAS_TRAJECTORY_FRAME]->(:TrajectoryFrame {time_ns:1,q0:$q0,q1:$q1,q2:$q2,q3:$q3,q4:$q4,q5:$q5,q6:$q6,q7:$q7})" >/dev/null
# Every query closes and reopens the fresh graph. Reload numeric bounds, not
# executable instructions, and independently exercise a held-out source pose.
loaded=$(query 'MATCH (s:Skill {id:"synthetic-inverse-observation"})-[:USES]->(o:ObservationContract) RETURN o.min_confidence AS confidence,o.max_sigma_px AS sigma,o.max_combined_sigma_px AS combined,o.max_residual_sigma AS residual,o.min_parallax2 AS parallax' | jq -er '.[0]|[.confidence,.sigma,.combined,.residual,.parallax]|map(tonumber)|join(" ")')
case "$loaded" in *[!0-9.eE+\ -]*) exit 1 ;; esac
# shellcheck disable=SC2086
cargo run --quiet --locked --example observation_graph -- replay $loaded > "$work/replay.json"
jq -e '.scope=="generated-native-virtual-fixture" and .phase=="replay" and .retarget.reached and (.hypotheses|length)==3' "$work/replay.json" >/dev/null
query 'MATCH (s:Skill {id:"synthetic-inverse-observation"})-[:HAS_FEATURE]->(f:ObservationFeature) RETURN count(f) AS samples' | jq -e '.[0].samples|tonumber==3' >/dev/null
query 'MATCH (:Skill {id:"synthetic-inverse-observation"})-[:HAS_FEATURE]->(:ObservationFeature)-[:REPROJECTED]->(v:ViewReceipt) RETURN count(v) AS views' | jq -e '.[0].views|tonumber==9' >/dev/null
stored=$(query 'MATCH (:Skill {id:"synthetic-inverse-observation"})-[:HAS_TRAJECTORY_FRAME]->(f:TrajectoryFrame) RETURN f.q0 AS q0,f.q1 AS q1,f.q2 AS q2,f.q3 AS q3,f.q4 AS q4,f.q5 AS q5,f.q6 AS q6,f.q7 AS q7' | jq -c '.[0]|[.q0,.q1,.q2,.q3,.q4,.q5,.q6,.q7]|map(tonumber)')
expected=$(jq -c '.retarget|[.root_rotation[],.mid_rotation[]]' "$work/teach.json")
jq -en --argjson stored "$stored" --argjson expected "$expected" 'all(range(0;8); . as $i|(($stored[$i]-$expected[$i])|fabs)<1e-12)' >/dev/null

# Record the independent verification without inserting its features as training.
heldout=$(jq -er '.reprojection_max_px|numbers' "$work/replay.json")
query "MATCH (s:Skill {id:\"synthetic-inverse-observation\"}) INSERT (s)-[:TESTED_WITH]->(:ReprojectionReceipt {id:\"replay\",max_px:$heldout,scope:\"virtual-camera\"})" >/dev/null
query 'MATCH (s:Skill {id:"synthetic-inverse-observation"})-[:TESTED_WITH]->(r:ReprojectionReceipt) RETURN r.id AS receipt,r.max_px AS max_px'
jq -c '{phase,scope,reprojection_max_px,retarget}' "$work/teach.json" "$work/replay.json"
