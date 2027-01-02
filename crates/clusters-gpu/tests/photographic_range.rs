//! Test the opt-in display range on actual shader input, independent of geometry,
//! radiance and eye metering. The default photo path is unchanged by this option.
use this_3d_clusters_gpu::{Tone, read, wait};

const SHOW: &str = include_str!("../../clusters/gpu/show.wgsl");
const HIGH: f64 = 4.026069;

fn expected(c: [f32; 3]) -> [f64; 3] {
    let c = c.map(f64::from);
    let p = c.into_iter().fold(0., f64::max);
    if p <= 1. {
        return c;
    }
    // Independent natural-log form of the shader's log2-stop rational map.
    let top = HIGH * std::f64::consts::LN_2;
    let log_p = p.ln();
    let mapped = (1. / log_p + 1. / top).recip().exp();
    c.map(|x| (x / p) * mapped)
}
fn cases() -> Vec<[f32; 3]> {
    let mut cases = vec![[0.; 3], [0.18; 3], [1.; 3], [0.001, 0.003, 0.005]];
    for i in -240..=1200 {
        let v = 2_f32.powf(i as f32 / 10.);
        cases.extend([[v; 3], [0.25 * v, v, 0.6 * v], [v, 0.125 * v, 0.001 * v]]);
    }
    cases
}
#[test]
fn range_is_identity_below_diffuse_white_and_monotone_above() {
    assert_eq!(Tone::Photograph as u32, 6);
    assert_eq!(Tone::PhotographHdr as u32, 7);
    assert_eq!(Tone::default(), Tone::Photograph);
    assert!(Tone::Photograph.is_photographic() && Tone::PhotographHdr.is_photographic());
    assert!(!Tone::None.is_photographic() && !Tone::Agx.is_photographic());
    let mut previous = 0.;
    for c in cases().into_iter().skip(4).step_by(3) {
        let out = expected(c);
        assert!(out[0] >= previous && out[0] < 2_f64.powf(HIGH));
        if c[0] <= 1. {
            assert_eq!(out, c.map(f64::from));
        }
        previous = out[0];
    }
    // Before: both input peaks are strictly over the historical cap.
    assert!(21.7 > 2_f64.powf(HIGH));
    assert!(59.7 > 2_f64.powf(HIGH));
    assert!(expected([21.7; 3])[0] < expected([59.7; 3])[0]);
    assert_eq!(expected([0.18; 3]), [f64::from(0.18_f32); 3]);
}
#[test]
fn actual_shader_extended_range_preserves_channel_ratios() {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = match wait(instance.request_adapter(&wgpu::RequestAdapterOptions::default())) {
        Ok(a) => a,
        Err(e) => {
            assert!(std::env::var_os("THIS_3D_GPU").is_none(), "no GPU: {e}");
            return;
        }
    };
    let (device, queue) = wait(adapter.request_device(&wgpu::DeviceDescriptor {
        required_limits: adapter.limits(),
        ..Default::default()
    }))
    .expect("GPU device");
    let start = SHOW.find("const AGX_HIGH_STOP").unwrap();
    let end = SHOW[start..].find("fn agx_with_range(").unwrap() + start;
    assert!(SHOW[end..].contains("ranged = photographic_range(inset);"));
    let code = format!(
        "{}\n@group(0) @binding(0) var<storage, read> given: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> output: array<vec4<f32>>;
@compute @workgroup_size(64)
fn check(@builtin(global_invocation_id) id: vec3<u32>) {{
  if (id.x < arrayLength(&given)) {{
    output[id.x] = vec4<f32>(photographic_range(given[id.x].rgb), 1.0);
  }}
}}",
        &SHOW[start..end]
    );
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("photographic input range witness"),
        source: wgpu::ShaderSource::Wgsl(code.into()),
    });
    let pipe = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("photographic input range witness"),
        layout: None,
        module: &shader,
        entry_point: Some("check"),
        compilation_options: Default::default(),
        cache: None,
    });
    let given = cases();
    let count = given.len();
    let make = |usage| {
        device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: (count * 16) as u64,
            usage,
            mapped_at_creation: false,
        })
    };
    let input = make(wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST);
    let output = make(wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC);
    let bytes = given
        .iter()
        .flat_map(|c| [c[0], c[1], c[2], 0.])
        .flat_map(f32::to_le_bytes)
        .collect::<Vec<_>>();
    queue.write_buffer(&input, 0, &bytes);
    let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipe.get_bind_group_layout(0),
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: input.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: output.as_entire_binding(),
            },
        ],
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&pipe);
        pass.set_bind_group(0, &bind, &[]);
        pass.dispatch_workgroups((count as u32).div_ceil(64), 1, 1);
    }
    queue.submit([encoder.finish()]);
    let got = read(&device, &queue, &output);
    assert_eq!(got.len(), count * 16);
    let mut max_error = 0_f64;
    let mut previous = 0.;
    for (i, c) in given.into_iter().enumerate() {
        let v: [f32; 3] = std::array::from_fn(|k| {
            let at = i * 16 + k * 4;
            f32::from_le_bytes(got[at..at + 4].try_into().unwrap())
        });
        let wanted = expected(c);
        let peak = c.into_iter().fold(0., f32::max);
        assert!(v.iter().all(|x| x.is_finite() && *x >= 0.));
        if peak <= 1. {
            assert_eq!(
                v.map(f32::to_bits),
                c.map(f32::to_bits),
                "case {i} identity"
            );
        } else {
            assert!(v.into_iter().fold(0., f32::max) < 2_f32.powf(HIGH as f32));
        }
        let error = v
            .map(f64::from)
            .into_iter()
            .zip(wanted)
            .map(|(a, b)| (a - b).abs())
            .fold(0., f64::max);
        // Large f32 stops lose a few bits in cancellation of stop differences.
        assert!(error < 2e-4, "{i} {c:?} {v:?} {wanted:?}");
        max_error = max_error.max(error);
        if i >= 4 && (i - 4).is_multiple_of(3) {
            assert!(v[0] + 1e-5 >= previous);
            previous = v[0];
        }
    }
    eprintln!("{count} native shader samples, maximum difference {max_error}");
}
