//! Same opt-in per-band interface shader and fixed CPU reference as the WebGPU
//! witness. No geometry-provider or spectral image is qualified by this example.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{fs, path::Path, time::Instant};
use this_3d_clusters_gpu::{read, wait};

const SHADER: &str = include_str!("../../clusters/gpu/spectral_interface_probe.wgsl");
const FIXTURE: &[u8] = include_bytes!("../../../web/test/fixtures/spectral-interface-probe.json");
const ORACLE: &[u8] =
    include_bytes!("../../../web/test/fixtures/spectral-interface-cpu-oracle.json");

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn flatten(value: &Value, width: usize) -> Vec<f64> {
    value
        .as_array()
        .expect("record array")
        .iter()
        .flat_map(|row| {
            let row = row.as_array().expect("record");
            assert_eq!(row.len(), width);
            row.iter().map(|v| v.as_f64().expect("finite scalar"))
        })
        .collect()
}
fn main() {
    let output = std::env::args().nth(1).expect("output folder");
    let output = Path::new(&output);
    assert_eq!(
        hex(&Sha256::digest(FIXTURE)),
        "d310b1807be86f2c9fbd514313c5097d6cd879e52a70cbfc766cb93ad42121b8"
    );
    assert_eq!(
        hex(&Sha256::digest(ORACLE)),
        "036637cd4cc21a0143b60b30481b9e7d4683b0550acdb37b57d5728ed305642f"
    );
    let fixture: Value = serde_json::from_slice(FIXTURE).expect("fixture");
    let values = flatten(&fixture["samples"], 24);
    let groups = fixture["groups"].as_array().expect("groups");
    let group_bytes: Vec<u8> = groups
        .iter()
        .flat_map(|g| {
            [
                g["first"].as_u64().expect("first") as u32,
                g["count"].as_u64().expect("count") as u32,
                0,
                0,
            ]
            .into_iter()
            .flat_map(u32::to_le_bytes)
        })
        .collect();
    let input_bytes: Vec<u8> = values
        .iter()
        .flat_map(|&v| (v as f32).to_le_bytes())
        .collect();
    let samples = values.len() / 24;
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = wait(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::HighPerformance,
        ..Default::default()
    }))
    .expect("native GPU");
    let info = adapter.get_info();
    let description = format!(
        "{:?} {:?} {} {}",
        info.device_type, info.backend, info.name, info.driver
    )
    .to_lowercase();
    assert!(
        info.device_type != wgpu::DeviceType::Cpu
            && ![
                "swiftshader",
                "llvmpipe",
                "software",
                "basic render",
                "lavapipe"
            ]
            .iter()
            .any(|name| description.contains(name)),
        "nonsoftware native GPU required"
    );
    let (device, queue) = wait(adapter.request_device(&wgpu::DeviceDescriptor {
        required_limits: adapter.limits(),
        ..Default::default()
    }))
    .expect("device");
    let buffer = |label, size, usage| {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(label),
            size,
            usage,
            mapped_at_creation: false,
        })
    };
    let input = buffer(
        "spectral records",
        input_bytes.len() as u64,
        wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
    );
    let group = buffer(
        "spectral cases",
        group_bytes.len() as u64,
        wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
    );
    let record = buffer(
        "spectral results",
        (samples * 96) as u64,
        wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
    );
    let sum = buffer(
        "spectral XYZ",
        (groups.len() * 32) as u64,
        wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
    );
    queue.write_buffer(&input, 0, &input_bytes);
    queue.write_buffer(&group, 0, &group_bytes);
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("spectral interface probe"),
        source: wgpu::ShaderSource::Wgsl(SHADER.into()),
    });
    let pipeline = |name| {
        device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some(name),
            layout: None,
            module: &module,
            entry_point: Some(name),
            compilation_options: Default::default(),
            cache: None,
        })
    };
    let evaluate = pipeline("spectral_evaluate");
    let integrate = pipeline("spectral_integrate");
    let binding = |pipeline: &wgpu::ComputePipeline, entries: &[(u32, &wgpu::Buffer)]| {
        let entries: Vec<_> = entries
            .iter()
            .map(|(binding, buffer)| wgpu::BindGroupEntry {
                binding: *binding,
                resource: buffer.as_entire_binding(),
            })
            .collect();
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &pipeline.get_bind_group_layout(0),
            entries: &entries,
        })
    };
    let a = binding(&evaluate, &[(0, &input), (1, &record)]);
    let b = binding(&integrate, &[(1, &record), (2, &group), (3, &sum)]);
    let at = Instant::now();
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&evaluate);
        pass.set_bind_group(0, &a, &[]);
        pass.dispatch_workgroups((samples as u32).div_ceil(64), 1, 1);
    }
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&integrate);
        pass.set_bind_group(0, &b, &[]);
        pass.dispatch_workgroups(groups.len() as u32, 1, 1);
    }
    queue.submit([encoder.finish()]);
    let mut raw = read(&device, &queue, &record);
    raw.extend(read(&device, &queue, &sum));
    let elapsed = at.elapsed().as_secs_f64() * 1000.;
    let results: Vec<_> = raw
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b) as f64)
        .collect();
    let expected: Vec<_> = flatten(&fixture["expected"], 24)
        .into_iter()
        .chain(flatten(&fixture["sums"], 8))
        .collect();
    assert_eq!(results.len(), expected.len());
    fs::create_dir_all(output).expect("output");
    fs::write(output.join("spectral-native.raw"), &raw).expect("raw readback");
    let mut max = 0_f64;
    let mut failures = 0;
    for (&a, &b) in results.iter().zip(&expected) {
        let d = (a - b).abs();
        if !a.is_finite() || !b.is_finite() || d > 3e-5 + 2e-5 * b.abs() {
            failures += 1;
        }
        max = max.max(d);
    }
    let mut energy = 0_f64;
    for i in 0..samples {
        let row = 24 * i;
        if results[row + 7] != expected[row + 7] {
            failures += 1;
        }
        if expected[row + 7] != 0. {
            energy = energy.max((results[row..row + 4].iter().sum::<f64>() - 1.).abs());
        }
    }
    if energy > 1e-6 {
        failures += 1;
    }
    let receipt = json!({"status":if failures==0{"pass"}else{"failure"},"scope":fixture["provenance"]["scope"],
        "shaderSHA256":hex(&Sha256::digest(SHADER.as_bytes())),"fixtureSHA256":hex(&Sha256::digest(FIXTURE)),"oracleSHA256":hex(&Sha256::digest(ORACLE)),
        "adapter":{"name":info.name,"backend":format!("{:?}",info.backend),"deviceType":format!("{:?}",info.device_type)},
        "samples":samples,"groups":groups.len(),"scalars":results.len(),"failures":failures,"maxAbsolute":max,"maxEnergyResidual":energy,
        "elapsedMs":elapsed,"timingScope":"host submit and two GPU readbacks, not timestamp-query"});
    fs::write(output.join("spectral-native.json"), receipt.to_string()).expect("receipt");
    println!("{receipt}");
    assert_eq!(failures, 0, "spectral native parity failed");
}
