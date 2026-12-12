//! Byte transport only: the same driver calls the real no_std library on each target.
use this_3d_planar_liquid_momentum::*;
fn get(b:&[u8],i:usize)->f64 { f64::from_bits(u64::from_le_bytes(b[8*i..8*i+8].try_into().unwrap())) }
fn append(out:&mut Vec<u8>,v:f64){out.extend(v.to_bits().to_le_bytes());}
fn interval(out:&mut Vec<u8>,v:Interval){append(out,v.lo);append(out,v.hi);}
fn run(b:&[u8])->Vec<u8>{
    let n=[get(b,0) as usize,get(b,1) as usize,get(b,2) as usize];
    let axis=match get(b,3) as usize{0=>Axis::X,1=>Axis::Y,_=>Axis::Z};
    let orientation=if get(b,4)==0.0{Orientation::LowWall}else{Orientation::HighWall};
    let spec=GridSpec{shape:n,h:get(b,5),density:get(b,6),geometry_epoch:17};
    let dt=get(b,7);let ps=get(b,8);let fault_code=get(b,9) as usize;let fault=match if fault_code==0{0}else{(fault_code-1)%6+1} {0=>Fault::None,1=>Fault::AfterForce,2=>Fault::AfterSolve,3=>Fault::AfterCorrection,4=>Fault::AfterPressure,5=>Fault::AfterCertificate,_=>Fault::BeforeCommit};
    let epoch=if get(b,10)==0.0{17}else{18};let cap=get(b,11) as usize;
    let count=n.iter().product();let c:Vec<f64>=(0..count).map(|i|get(b,12+i)).collect();
    let mut out=Vec::new();
    let g=match PlanarSlab::from_fractions(spec,axis,orientation,&c,&mut[]){Ok(g)=>g,Err(e)=>{append(&mut out,error(e) as f64);return out;}};
    let f=g.face_count();let p=g.cell_count();
    let j0:Vec<_>=(0..f).map(|i|get(b,12+count+i)).collect();let a:Vec<_>=(0..f).map(|i|get(b,12+count+f+i)).collect();
    let mut arrays:Vec<Vec<f64>>=(0..11).map(|k|(0..if k<7{f}else{p}).map(|i|f64::from_bits(if i%2==0{0x8000000000000000}else{0x7ff8000000000051+k as u64})).collect()).collect();
    let mut report=MomentumStageReport{geometry_epoch:711,source_revision:321,impulse_interval_dt:f64::from_bits(0x7ff8000000000032),volume_max:-0.0,..Default::default()};
    let mut scratch=vec![f64::NAN;g.workspace_len().unwrap()];
    let mut apply=|arrays:&mut [Vec<f64>],report:&mut MomentumStageReport,fault| {
      let [j,u,body,press,wall,atm,imp,lambda,pa,vol,conv]=arrays else{panic!()};
      prepare_planar_momentum_stage(&g,MomentumAtGeometry{geometry_epoch:epoch,source_revision:23,momentum:&j0},FaceAcceleration{geometry_epoch:17,source_revision:23,values:&a},dt,MomentumStageOutput{momentum:j,velocity:u,body_impulse:body,pressure_impulse:press,wall_impulse:wall,atmosphere_impulse:atm,impulse_upper:imp,lambda,pressure_pa:pa,volume_upper:vol,conversion_upper:conv,report},&mut scratch,StageOptions{atmosphere:ps,max_iterations:cap,fault})
    };
    if fault_code>6 {apply(&mut arrays,&mut report,Fault::None).unwrap();assert!(arrays[7].iter().any(|&v|v!=0.0));}
    let old_report=report_bits(report);let old:Vec<_>=arrays.iter().flatten().map(|x|x.to_bits()).collect();
    let result=apply(&mut arrays,&mut report,fault);
    if let Err(e)=result {assert_eq!(old,arrays.iter().flatten().map(|x|x.to_bits()).collect::<Vec<_>>());assert_eq!(old_report,report_bits(report));append(&mut out,error(e) as f64);return out;}
    assert_eq!(report.geometry_epoch,spec.geometry_epoch);
    assert_eq!(report.source_revision,23);
    assert_eq!(report.impulse_interval_dt.to_bits(),dt.to_bits());
    assert_eq!(report.pressure_kind,PressureKind::FrozenGeometryMultiplier);
    append(&mut out,0.0);append(&mut out,f as f64);append(&mut out,p as f64);append(&mut out,report.iterations as f64);
    for i in 0..f{let x=g.face(i).unwrap();append(&mut out,x.mass);append(&mut out,x.aperture);interval(&mut out,x.mass_exact);interval(&mut out,x.aperture_exact);}
    for c in 0..p{let x=g.cell(c).unwrap();append(&mut out,x.volume);interval(&mut out,x.volume_exact);interval(&mut out,x.centroid_from_wall);}
    for a in &arrays{for &x in a{append(&mut out,x);}}
    for x in [report.volume_max,report.impulse_max,report.conversion_max]{append(&mut out,x);}
    for x in report.global_impulse_upper{append(&mut out,x);}
    for x in [report.energy_input,report.energy_star,report.energy_output,report.projection_loss,report.force_work,report.force_rounding_work,report.pressure_residual_work,report.boundary_work,report.projection_rounding_work]{interval(&mut out,x);}
    for x in [report.force_work_error_upper,report.projection_work_error_upper,report.resistance_sum_upper,report.residual_squared_upper,report.lambda_error_squared_upper,report.velocity_error_squared_upper]{append(&mut out,x);}
    out
}
fn error(e:Error)->u32 {match e{Error::Geometry=>1,Error::Length=>2,Error::Index=>3,Error::Epoch=>4,Error::Input=>5,Error::Arithmetic=>6,Error::Solver=>7,Error::Volume=>8,Error::Impulse=>9,Error::Work=>10,Error::Injected(f)=>20+f as u32}}
#[cfg(not(target_arch="wasm32"))]
fn main(){use std::io::{Read,Write};let mut b=Vec::new();std::io::stdin().read_to_end(&mut b).unwrap();std::io::stdout().write_all(&run(&b)).unwrap();}
#[cfg(target_arch="wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn allocate(n:usize)->*mut u8 {let mut v=vec![0u8;n];let p=v.as_mut_ptr();std::mem::forget(v);p}
#[cfg(target_arch="wasm32")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn execute(p:*mut u8,n:usize)->u64 {let b=unsafe{Vec::from_raw_parts(p,n,n)};let mut result=run(&b);let size=result.len();let ptr=result.as_mut_ptr();std::mem::forget(result);((size as u64)<<32)|(ptr as u64)}

pub fn report_bits(r: MomentumStageReport) -> Vec<u64> {
    let mut b = vec![
        r.geometry_epoch,
        r.source_revision,
        r.iterations as u64,
        r.pressure_kind as u64,
    ];
    for x in [
        r.impulse_interval_dt,
        r.volume_max,
        r.impulse_max,
        r.conversion_max,
        r.force_work_error_upper,
        r.projection_work_error_upper,
        r.resistance_sum_upper,
        r.residual_squared_upper,
        r.lambda_error_squared_upper,
        r.velocity_error_squared_upper,
    ] {
        b.push(x.to_bits());
    }
    for x in r.global_impulse_upper {
        b.push(x.to_bits());
    }
    for x in [
        r.energy_input,
        r.energy_star,
        r.energy_output,
        r.projection_loss,
        r.force_work,
        r.force_rounding_work,
        r.pressure_residual_work,
        r.boundary_work,
        r.projection_rounding_work,
    ] {
        b.extend([x.lo.to_bits(), x.hi.to_bits()]);
    }
    b
}
