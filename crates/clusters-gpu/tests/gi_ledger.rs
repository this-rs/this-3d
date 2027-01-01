//! Exercise the standalone ledger kernel on a real WebGPU implementation.
//! This does not enable GI V2 in the frame, or certify the lighting renderer.
use this_3d_clusters::gi_ledger::{WGSL, WGSL_CANARY, canary};
use this_3d_clusters_gpu::{read, wait};

#[test]
fn ledger_transitions_match_the_rust_abi() {
    let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
    let adapter = match wait(instance.request_adapter(&wgpu::RequestAdapterOptions::default())) {
        Ok(a) => a,
        Err(e) => {
            assert!(std::env::var_os("THIS_3D_GPU").is_none(), "no GPU: {e}");
            eprintln!("No GPU adapter, skipping ledger dispatch");
            return;
        }
    };
    eprintln!("ledger adapter: {:?}", adapter.get_info());
    let (device, queue) =
        wait(adapter.request_device(&wgpu::DeviceDescriptor::default())).expect("GPU device");
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("GI ledger"),
        source: wgpu::ShaderSource::Wgsl(format!("{WGSL}\n{WGSL_CANARY}").into()),
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some("GI ledger"),
        layout: None,
        module: &shader,
        entry_point: Some("gi_ledger_canary"),
        compilation_options: Default::default(),
        cache: None,
    });
    let expected = canary();
    let buf = device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: std::mem::size_of_val(&expected) as u64,
        usage: wgpu::BufferUsages::STORAGE
            | wgpu::BufferUsages::COPY_SRC
            | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    // The kernel consumes and clears this runtime input before readback.
    queue.write_buffer(&buf, 18 * 4, &f32::NAN.to_le_bytes());
    let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(0),
        entries: &[wgpu::BindGroupEntry {
            binding: 0,
            resource: buf.as_entire_binding(),
        }],
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &bind, &[]);
        pass.dispatch_workgroups(1, 1, 1);
    }
    queue.submit([encoder.finish()]);
    let data = read(&device, &queue, &buf);
    assert_eq!(data.len(), std::mem::size_of_val(&expected));
    for (i, &word) in expected.iter().enumerate() {
        assert_eq!(
            data[4 * i..4 * i + 4],
            word.to_le_bytes(),
            "ledger word {i}"
        );
    }
}
