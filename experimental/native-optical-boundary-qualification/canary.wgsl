
struct CanaryInput { boundary: OpticalBoundaryV1, incident: vec4<f32>, normal: vec4<f32>, entry: vec4<f32>, terminal: vec4<f32>, terminal_id: vec4<u32> }
@group(0) @binding(0) var<storage, read> inputs: array<CanaryInput>;
@group(0) @binding(1) var<storage, read_write> outputs: array<OpticalBedV1>;
@compute @workgroup_size(1)
fn optical_canary(@builtin(global_invocation_id) id: vec3<u32>) {
  if id.x >= arrayLength(&inputs) || id.x >= arrayLength(&outputs) {return;}
  let input=inputs[id.x];
  let cross=optical_cross_v1(input.boundary,input.incident.xyz,input.normal.xyz);
  outputs[id.x]=optical_to_bed_v1(input.boundary,cross,input.entry.xyz,input.terminal.xyz,input.terminal_id.x,input.terminal_id.y);
}
