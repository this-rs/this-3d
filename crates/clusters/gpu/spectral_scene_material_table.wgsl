// Every optical coefficient is explicitly supplied by a source-authored
// per-object spectral table. No RGB-to-spectrum inverse is permitted.
// Rho/eta/k/absorption are dimensionless/dimensionless/dimensionless/m^-1;
// emission is radiance times the admitted spectral quadrature weight.
struct MaterialBand{
  optical:vec4<f32>, // rho, eta, k, absorption_per_m
  source:vec4<f32>, // weighted emission, eta low word, phase-owner ID+1 (otherwise 0), authored GGX slope alpha (0 Lambertian)
}
@group(0) @binding(11) var<storage, read> material_bands:array<MaterialBand>;
fn material_band(owner:u32,band:u32)->MaterialBand{return material_bands[owner*camera.image.w+band];}
fn material_table_valid()->bool{return arrayLength(&material_bands)==arrayLength(&scene_objects)*camera.image.w;}
fn material_valid(owner:u32,band:u32)->bool{
  let m=material_band(owner,band);
  let law=scene_objects[owner].half_law.w;
  if !all(m.optical>=vec4<f32>(0.0))||!(m.optical.x<=1.0&&m.optical.y<=10.0&&m.optical.z<=20.0&&m.optical.w<=1e6)||!(m.source.x>=0.0&&m.source.x<=1e6)||!(abs(m.source.y)<=1e-5)||m.source.z!=0.0||m.source.w!=0.0{return false;}
  if law==0.0{return all(m.optical==vec4<f32>(0.0))&&all(m.source==vec4<f32>(0.0));}
  if law==1.0{return all(m.optical==vec4<f32>(0.0))&&m.source.y==0.0;}
  if law==2.0{return m.optical.x==0.0&&m.optical.y>=0.1&&m.optical.z==0.0&&m.source.x==0.0;}
  if law==3.0||law==4.0{return m.optical.x==0.0&&m.optical.y>=0.1&&m.optical.z>=1e-4&&m.optical.w==0.0&&m.source.x==0.0&&m.source.y==0.0;}
  if law==5.0{return m.optical.y==0.0&&m.optical.z==0.0&&m.optical.w==0.0&&all(m.source==vec4<f32>(0.0));}
  return false;
}
// Original owner rows keep their exact optical law. Extra rows may only
// describe explicitly declared opaque Lambertian source phases.
fn material_slot_count()->u32{
  if camera.image.w==0u||arrayLength(&material_bands)%camera.image.w!=0u{return 0u;}
  let total=arrayLength(&material_bands)/camera.image.w;
  let owners=arrayLength(&scene_objects);
  if total<owners||total>owners+128u{return 0u;}
  return total;
}
fn material_phase_valid(slot:u32,band:u32)->bool{
  let m=material_band(slot,band);
  let owner_id=m.source.z;
  if !(owner_id>=1.0&&owner_id<=f32(arrayLength(&scene_objects))&&owner_id==floor(owner_id)){return false;}
  let owner=u32(owner_id)-1u;
  if scene_objects[owner].position_shape.w!=6.0||scene_objects[owner].half_law.w!=5.0||!(m.optical.x>=0.0&&m.optical.x<=1.0)||m.optical.z!=0.0||m.optical.w!=0.0||m.source.x!=0.0||m.source.y!=0.0{return false;}
  if m.source.w==0.0{return m.optical.y==0.0;}
  // Explicit authored dielectric interface and slope; not inferred from
  // measured substrate reflectance, source RGB or quoted height Ra.
  return m.source.w>=0.001&&m.source.w<=1.0&&m.optical.y>=1.0&&m.optical.y<=10.0;
}
fn material_area(b:SceneBand,band:u32,point:vec3<f32>,normal:vec3<f32>,ray_d:vec3<f32>,receiver:u32,alpha:f32,rough:bool)->f32{
  let rec=material_band(receiver,band);var receiver_band=b;
  if rough{receiver_band.optical.y=rec.optical.y;receiver_band.optical.z=rec.optical.z;}
  var sum=0.0;
  for(var id=0u;id<arrayLength(&scene_objects);id++){
    // The geometric quadrature and real visibility are shared with the
    // qualified legacy source law. Only admitted spectral material input changes.
    sum+=area_weight(receiver_band,point,normal,ray_d,receiver,id,alpha,rough)*material_band(id,band).source.x;
  }
  return select(sum*rec.optical.x/PI_AREA,sum,rough);
}
