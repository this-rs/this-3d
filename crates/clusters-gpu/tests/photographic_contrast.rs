//! Exercise the actual WGSL contrast used by both native and web frame presentation.
//! No light, exposure, spill, temporal or geometry change belongs to this test.
use this_3d_clusters_gpu::{read, wait};

const SHOW: &str = include_str!("../../clusters/gpu/show.wgsl");
const WEIGHT: [f64; 3] = [0.2126, 0.7152, 0.0722];

fn luminance(c: [f64; 3]) -> f64 {
    c.into_iter().zip(WEIGHT).map(|(x, w)| x * w).sum()
}

// Independent reference: affine log-odds rather than the shader's two powers.
fn contrast(c: [f32; 3]) -> [f64; 3] {
    let c = c.map(f64::from);
    let grey = luminance(c);
    let g = grey.clamp(0., 1.);
    if g == 0. || g == 1. {
        return [g; 3];
    }
    let logit = |x: f64| x.ln() - (-x).ln_1p();
    let y = 1. / (1. + (-1.16 * logit(g) + 0.16 * logit(0.18)).exp());
    let chroma = c.map(|x| (x - grey) * 1.12);
    let share = chroma.iter().fold(1_f64, |s, &d| {
        if d > 0. {
            s.min((1. - y) / d)
        } else if d < 0. {
            s.min(-y / d)
        } else {
            s
        }
    });
    chroma.map(|d| y + share * d)
}
fn cases() -> Vec<[f32; 3]> {
    let mut given = (0..=10_000)
        .map(|i| [i as f32 / 10_000.; 3])
        .collect::<Vec<_>>();
    for r in 0..=20 {
        for g in 0..=20 {
            for b in 0..=20 {
                given.push([r, g, b].map(|x| x as f32 / 20.));
            }
        }
    }
    given.extend([
        [-0.05, 0.1, 0.9],
        [1.12, 0.8, 0.6],
        [1.1, 1.1, 1.1],
        [-0.01; 3],
        [0.18; 3],
        [0.78939; 3],
        [0.95; 3],
        [0.0000001; 3],
        [0.9999999; 3],
    ]);
    given
}
#[test]
fn contrast_preserves_endpoints_and_old_premature_clip_is_not_the_reference() {
    assert_eq!(contrast([0.; 3]), [0.; 3]);
    assert_eq!(contrast([1.; 3]), [1.; 3]);
    assert!((contrast([0.18; 3])[0] - 0.18).abs() < 1e-8);
    let highlight = 0.8_f64;
    let old = highlight * (highlight / 0.18).powf(0.16);
    assert!(old > 1., "historical curve must fail the highlight witness");
    assert!(contrast([0.8; 3])[0] < 0.9);
    assert!(contrast([0.95; 3])[0] > contrast([0.8; 3])[0]);
    let given = cases();
    let mut last = -1.;
    for c in given.iter().take(10_001) {
        let v = contrast(*c)[0];
        assert!(v >= last);
        last = v;
    }
    for c in given {
        let out = contrast(c);
        assert!(
            out.iter()
                .all(|v| v.is_finite() && *v >= -1e-15 && *v <= 1. + 1e-15)
        );
    }
}

#[test]
fn actual_shader_contrast_matches_log_odds_and_keeps_highlights_distinct() {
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
    let start = SHOW
        .find("fn photographic_contrast(")
        .expect("native contrast");
    let end = SHOW[start..]
        .find("fn photographed(")
        .expect("native caller")
        + start;
    assert!(SHOW[end..].contains("return photographic_contrast(c);"));
    let given = cases();
    let count = given.len();
    let code = format!(
        "{}\n@group(0) @binding(0) var<storage, read> input: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> output: array<vec4<f32>>;
@compute @workgroup_size(64)
fn check(@builtin(global_invocation_id) id: vec3<u32>) {{
  if (id.x < arrayLength(&input)) {{
    output[id.x] = vec4<f32>(photographic_contrast(input[id.x].rgb), 1.0);
  }}
}}",
        &SHOW[start..end]
    );
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("photographic contrast witness"),
        source: wgpu::ShaderSource::Wgsl(code.into()),
    });
    let pipe = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("photographic contrast witness"),
        layout: None,
        module: &shader,
        entry_point: Some("check"),
        compilation_options: Default::default(),
        cache: None,
    });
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
    let mut previous = -1_f64;
    let mut max_error = 0_f64;
    for (i, c) in given.into_iter().enumerate() {
        let v: [f64; 3] = std::array::from_fn(|k| {
            let at = i * 16 + k * 4;
            f32::from_le_bytes(got[at..at + 4].try_into().unwrap()).into()
        });
        let expected = contrast(c);
        assert!(v.iter().all(|x| x.is_finite() && *x >= 0. && *x <= 1.));
        let error = v
            .into_iter()
            .zip(expected)
            .map(|(a, b)| (a - b).abs())
            .fold(0., f64::max);
        assert!(error < 3e-6, "case {i}: {c:?}, {v:?}, {expected:?}");
        max_error = max_error.max(error);
        if i <= 10_000 {
            assert!(v[0] + 1e-7 >= previous, "nonmonotone case {i}");
            previous = v[0];
        }
    }
    eprintln!("{count} native shader samples, maximum difference {max_error}");
}
