//! Actual production shadow support and bias on analytic coplanar/occluded/sliver witnesses.
//! This is an ignored GPU canary. Select explicitly with THIS_3D_GPU=1.
use this_3d_clusters_gpu::{read, wait};
const SHADE: &str = include_str!("../../clusters/gpu/shade.wgsl");
const ITEMS: [&str; 11] = [
    "struct Sixteen",
    "fn right_of",
    "fn down_of",
    "fn weight_of",
    "fn weighed",
    "struct Reach",
    "fn bits_of",
    "fn marks_of",
    "fn some_of",
    "fn exact_solar_slack",
    "fn exact_solar_support",
];
fn item<'a>(s: &'a str, name: &str) -> &'a str {
    let a = s
        .find(&format!("{name}("))
        .or_else(|| s.find(&format!("{name} ")))
        .expect("exact shader item");
    let p = s[a..].find('{').unwrap() + a;
    let mut level = 0;
    for (i, b) in s.as_bytes()[p..].iter().enumerate() {
        if *b == b'{' {
            level += 1;
        } else if *b == b'}' {
            level -= 1;
            if level == 0 {
                return &s[a..p + i + 1];
            }
        }
    }
    panic!("unbalanced shader item");
}
fn kernel() -> String {
    let mut body = ITEMS
        .iter()
        .map(|name| item(SHADE, name))
        .collect::<Vec<_>>()
        .join("\n");
    body.push_str(
        r#"
@group(0) @binding(0) var<storage,read_write> output:array<vec4<f32>,6>;
@compute @workgroup_size(1)
fn check() {
 let it=Sixteen(vec2<f32>(0.0),false,vec2<f32>(0.5),0.0,0.0,0.0);
 let all_inside=Reach(vec3<f32>(0.25,0.25,0.5),vec3<f32>(0.0),vec3<f32>(0.0));
 let sliver=Reach(vec3<f32>(-0.1,0.5,0.6),vec3<f32>(0.2,-0.2,0.0),vec3<f32>(0.0));
 let outside=Reach(vec3<f32>(-0.1,0.5,0.6),vec3<f32>(0.0),vec3<f32>(0.0));
 let tol=exact_solar_slack(0.000008,2.5);
 var slope:mat4x4<f32>;
 var mixed:mat4x4<f32>;
 for(var k=0u;k<4u;k++){
   let x=right_of(k);
   let h=vec4<f32>(5.1)+x*0.3/128.0+down_of(k)*0.7/128.0;
   slope[k]=trunc(h*131072.0)/131072.0-h;
   mixed[k]=select(vec4<f32>(0.0),vec4<f32>(0.003),(x>=vec4<f32>(1.0)) & (x<=vec4<f32>(2.0)));
 }
 let blocker=mat4x4<f32>(vec4<f32>(0.0015),vec4<f32>(0.0015),vec4<f32>(0.0015),vec4<f32>(0.0015));
 let flat=mat4x4<f32>(vec4<f32>(0.0),vec4<f32>(0.0),vec4<f32>(0.0),vec4<f32>(0.0));
 output[0]=exact_solar_support(it,slope,all_inside,tol);
 output[1]=exact_solar_support(it,blocker,all_inside,tol);
 output[2]=exact_solar_support(it,mixed,sliver,tol);
 output[3]=exact_solar_support(it,blocker,outside,tol);
 output[4]=exact_solar_support(it,flat,outside,tol);
 output[5]=vec4<f32>(tol,0.0015,1.5*0.0078125*2.5,0.0);
}

"#,
    );
    body
}
#[test]
#[ignore = "actual GPU canary: run explicitly with THIS_3D_GPU=1"]
fn exact_sun_support_caster_and_no_acne_canary() {
    assert!(
        std::env::var_os("THIS_3D_GPU").is_some(),
        "explicit GPU required"
    );
    let inst = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = wait(inst.request_adapter(&wgpu::RequestAdapterOptions::default()))
        .expect("native GPU adapter");
    let (device, queue) = wait(adapter.request_device(&wgpu::DeviceDescriptor {
        required_limits: adapter.limits(),
        ..Default::default()
    }))
    .expect("GPU device");
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("exact solar support oracle"),
        source: wgpu::ShaderSource::Wgsl(kernel().into()),
    });
    let pipe = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("exact solar support oracle"),
        layout: None,
        module: &shader,
        entry_point: Some("check"),
        compilation_options: Default::default(),
        cache: None,
    });
    let buf = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: 96,
        usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        mapped_at_creation: false,
    });
    let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipe.get_bind_group_layout(0),
        entries: &[wgpu::BindGroupEntry {
            binding: 0,
            resource: buf.as_entire_binding(),
        }],
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&pipe);
        pass.set_bind_group(0, &bind, &[]);
        pass.dispatch_workgroups(1, 1, 1);
    }
    queue.submit([encoder.finish()]);
    let raw = read(&device, &queue, &buf);
    let got: [[f32; 4]; 6] = std::array::from_fn(|i| {
        std::array::from_fn(|j| {
            f32::from_le_bytes(
                raw[(i * 4 + j) * 4..(i * 4 + j + 1) * 4]
                    .try_into()
                    .unwrap(),
            )
        })
    });
    let expected = [
        [1., 0., 0., 1.],
        [0., 1., 0.0015, 1.],
        [0., 1., 0.003, 1.],
        [0., 0., 0., 0.],
        [1., 0., 0., 1.],
        [
            (2. * 0.000008 + 2. / 131072.) * 2.5,
            0.0015,
            1.5 * 0.0078125 * 2.5,
            0.,
        ],
    ];
    for (i, row) in got.iter().enumerate() {
        for (k, &v) in row.iter().enumerate() {
            assert!(
                (v - expected[i][k]).abs() < 2e-6,
                "case {i} lane {k}: {v}, expected {}",
                expected[i][k]
            );
        }
    }
    println!("native exact solar support canary: {got:?}");
}
