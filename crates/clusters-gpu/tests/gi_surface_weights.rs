//! Run the actual shade/gather functions against analytic known tiles.
//! A negative witness on #460, corrected expected values on the candidate;
//! does not fake a GLB, path trace or photo.
use this_3d_clusters_gpu::{read, wait};
const SHADE: &str = include_str!("../../clusters/gpu/shade.wgsl");
const COMMON: &str = include_str!("../../clusters/gpu/common.wgsl");
const GLOW: &str = include_str!("../../clusters/gpu/glow.wgsl");
fn between<'a>(s: &'a str, a: &str, b: &str) -> &'a str {
    let start = s.find(a).expect("exact source anchor");
    let end = s[start..].find(b).expect("exact source end");
    &s[start..start + end]
}
fn kernel() -> String {
    let gather = between(SHADE, "struct Around {", "// What is seen, how far");
    let surface_argument = gather.contains("surface: vec3<f32>, normal:");
    let opened = between(COMMON, "fn opened_out(", "// How large a pixel");
    let fall = &GLOW[GLOW.find("struct Fall {").expect("exact source anchor")..];
    let prior = if surface_argument {
        "from_around(vec2<f32>(4.0),place,n,n,n,vec3<f32>(0.004))"
    } else {
        "from_around(vec2<f32>(4.0),place,n,n,vec3<f32>(0.004))"
    };
    let flat = if surface_argument {
        "told_by_tile(vec2<i32>(0),0.25,place,n,n,n,1.0)"
    } else {
        "told_by_tile(vec2<i32>(0),0.25,place,n,n,1.0)"
    };
    let tilted = if surface_argument {
        "told_by_tile(vec2<i32>(0),0.25,place,n,vec3<f32>(1.0,0.0,0.0),n,1.0)"
    } else {
        "told_by_tile(vec2<i32>(0),0.25,place,vec3<f32>(1.0,0.0,0.0),n,1.0)"
    };
    format!(
        r#"
struct View {{ tiles:vec2<u32>,tile:u32,count:u32,flags:u32,eye:vec3<f32>, }}
const view=View(vec2<u32>(2u),4u,0u,0u,vec3<f32>(0.0));
const STEADY:u32=32u;
fn pixel_wide()->f32{{return 0.5;}}
@group(0) @binding(0) var known:texture_2d<u32>;
@group(0) @binding(1) var<storage,read_write> output:array<f32,4>;
{opened}
{fall}
{gather}
@compute @workgroup_size(1)
fn check(){{
 let n=vec3<f32>(0.0,0.0,1.0);
 let place=n;
 let sum={prior};
 output[0]=sum.light.x;
 output[1]=sum.share;
 output[2]={flat}.share;
 output[3]={tilted}.share;
}}
"#
    )
}
// The actual #460 9/9/9/5-bit light packing, for scalar radiance known
// independently from the texture. Encodings 3 and 10 are exact.
fn tile(dir: u32, plane: f32, light: f32) -> [u32; 4] {
    let steps = (light.max(1e-9) * 1.002).log2().ceil().clamp(-15., 16.);
    let x = (light * 2f32.powf(9. - steps) + 0.5).clamp(0., 511.) as u32;
    let packed = x | (x << 9) | (x << 18) | (((steps + 15.) as u32) << 27);
    let lean = 512u32 | (512 << 10) | (512 << 20) | (1 << 30);
    [dir, plane.to_bits(), packed, lean]
}
#[test]
fn actual_gather_refuses_unrelated_planes_and_preserves_valid_radiance() {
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
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("exact gather oracle"),
        source: wgpu::ShaderSource::Wgsl(kernel().into()),
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("exact gather oracle"),
        layout: None,
        module: &shader,
        entry_point: Some("check"),
        compilation_options: Default::default(),
        cache: None,
    });
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: None,
        size: wgpu::Extent3d {
            width: 2,
            height: 2,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        texture_binding_view_dimension: None,
        format: wgpu::TextureFormat::Rgba32Uint,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let tv = texture.create_view(&Default::default());
    let buf = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: 16,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(0),
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&tv),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: buf.as_entire_binding(),
            },
        ],
    });
    let solve = |t: [[u32; 4]; 4]| {
        let raw: Vec<u8> = t.into_iter().flatten().flat_map(u32::to_le_bytes).collect();
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &raw,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(32),
                rows_per_image: Some(2),
            },
            texture.size(),
        );
        let mut encoder = device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_compute_pass(&Default::default());
            pass.set_pipeline(&pipeline);
            pass.set_bind_group(0, &bind, &[]);
            pass.dispatch_workgroups(1, 1, 1);
        }
        queue.submit([encoder.finish()]);
        let data = read(&device, &queue, &buf);
        std::array::from_fn::<f32, 4, _>(|i| {
            f32::from_le_bytes(data[i * 4..i * 4 + 4].try_into().unwrap())
        })
    };
    let away = tile(0, 3., 10.);
    let opposite = tile(0x7fff7fff, -1.001, 10.);
    let perpendicular = tile(0x00007fff, 0., 10.);
    for (label, other) in [
        ("disjoint plane", away),
        ("thin wall opposite", opposite),
        ("concave perpendicular", perpendicular),
    ] {
        let got = solve([other; 4]);
        assert!(
            (got[0] - 0.004).abs() < 1e-6 && got[1] == 0.,
            "{label}: {got:?}"
        );
    }
    let valid = tile(0, 1., 3.);
    let got = solve([valid; 4]);
    assert!(
        (got[0] - 3.).abs() < 1e-5 && got[1] == 1.,
        "same plane radiance changed: {got:?}"
    );
    assert_eq!(
        got[2], got[3],
        "material normal altered geometric membership"
    );
    let got = solve([valid, away, opposite, perpendicular]);
    assert!(
        (got[0] - 3.).abs() < 1e-5 && got[1] == 1.,
        "single valid tile artificially darkened: {got:?}"
    );
    let got = solve([tile(0, 1., 0.), away, opposite, perpendicular]);
    assert_eq!(got[0], 0., "bright cross-surface injection");
}
