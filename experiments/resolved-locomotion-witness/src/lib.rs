//! Isolated admission of a requested walk mode and real existing Game movement.
//! Does not synthesize gait, apply foot forces, bind Iris, or infer physiology.
use std::collections::BTreeMap;
use serde_json::json;
use this_game_partie::{Entree,Partie};
use this_game_ecran::mouvements::prets;
use this_inert_generator::cdcl_open::{Budget,Options,Solver,Witness,model_satisfies,rup_refutes};
const SPEEDS:[f64;4]=[0.,1.3,3.8,6.4];
const BUDGET:Budget=Budget{conflicts:128,decisions:128,propagations:4096,steps:16384};
fn clauses(cap:f64)->Vec<Vec<i32>>{
 let mut c=vec![vec![1,2,3,4]];
 for a in 1..=4 {for b in a+1..=4{c.push(vec![-a,-b]);}}
 for (i,s) in SPEEDS.iter().enumerate(){if *s>cap{c.push(vec![-((i+1) as i32)]);}}
 c
}
#[derive(Debug,PartialEq)]
enum Admission{Allowed(f64),Refused,Invalid}
fn choose(request:f64,cap:f64)->Admission{
 if !request.is_finite()||!cap.is_finite()||cap<0.{return Admission::Invalid}
 let Some(index)=SPEEDS.iter().position(|v|*v==request)else{return Admission::Invalid};
 let req=(index+1) as i32;
 let c=clauses(cap);
 let mut s=Solver::new(Options{proof_literals:8192,..Options::default()});
 s.reserve(4).unwrap();for clause in &c{s.add_clause(clause).unwrap();}
 let a=s.solve(&[req],BUDGET).unwrap();
 let oracle=(0u32..16).any(|mask|{
  let model=(0..4).map(|i|mask&(1<<i)!=0).collect::<Vec<_>>();
  let literal=|l:i32|model[(l.unsigned_abs()-1) as usize]==(l>0);
  literal(req)&&c.iter().all(|cl|cl.iter().any(|&l|literal(l)))
 });
 match a.witness{
  Witness::Model(m)=>{
   assert!(oracle);assert!(model_satisfies(&c,&[req],&m));assert_eq!(m.iter().filter(|v|**v).count(),1);
   Admission::Allowed(SPEEDS[m.iter().position(|v|*v).unwrap()])
  }
  Witness::Refuted{core,lemmas:Some(lemmas)}=>{
   assert!(!oracle);assert!(core.iter().all(|x|*x==req));
   assert_eq!(rup_refutes(4,&c,&core,&lemmas,262144),Some(true));
   Admission::Refused
  }
  _=>panic!("unqualified resolver result"),
 }
}
fn floor()->serde_json::Value{
 json!({"format":"this-game/1","title":"Civilian locomotion witness","rules":{},"entities":[],
 "player":{"spawn":[0,0.2,0],"speed":6.4,"jump":0,"radius":0.35},
 "scene":{"version":"2","camera":{"position":[6,4,8],"target":[0,0.5,0],"fov":40},
 "materials":[{"id":"floor","baseColor":"#808080","roughness":0.95}],
 "nodes":[{"id":"floor","primitive":{"kind":"plane","width":200,"depth":200},"position":[0,0,0],"material":"floor"}]}})
}
#[test]
fn resolved_modes_drive_real_native_game_ticks(){
 let d=floor();let mut p=Partie::new(&d,Some(12),&BTreeMap::new()).unwrap();
 let mut rows=Vec::new();
 for req in [0.,1.3,3.8,6.4,0.]{
  let Admission::Allowed(speed)=choose(req,6.4)else{panic!("expected admitted mode")};
  let start=p.joueur.apres;
  let before=p.etat.tick;
  let mut first=0.;let mut max=0f64;
  for i in 0..120 {
    p.pas(&Entree{x:speed/6.4,..Default::default()});
    let v=p.joueur.vitesse[0].hypot(p.joueur.vitesse[2]);if i==0{first=v}max=max.max(v);
  }
  let end=p.joueur.apres;let v=p.joueur.vitesse[0].hypot(p.joueur.vitesse[2]);
  let travel=(end[0]-start[0]).hypot(end[2]-start[2]);
  assert_eq!(p.etat.tick,before+120);assert!((v-speed).abs()<0.03,"requested {speed} got {v}");
  assert!(v.is_finite()&&travel.is_finite()&&max.is_finite());
  if speed>0.{assert!(travel>0.1);}
  rows.push(json!({"requested_mps":req,"actual_final_mps":v,"first_step_mps":first,"peak_mps":max,"travel_m":travel,"tick":p.etat.tick}));
 }
 assert_eq!(choose(6.4,3.8),Admission::Refused);
 assert_eq!(choose(3.8,1.3),Admission::Refused);
 assert_eq!(choose(1.3,0.),Admission::Refused);
 assert_eq!(choose(1.3,3.8),Admission::Allowed(1.3));
 assert_eq!(choose(f64::NAN,6.4),Admission::Invalid);
 assert_eq!(choose(2.,6.4),Admission::Invalid);
 assert_eq!(choose(1.3,f64::INFINITY),Admission::Invalid);
 assert_eq!(choose(1.3,-1.),Admission::Invalid);
 println!("MOTION_RESOLUTION_RECEIPT {}",json!({"ticks":600,"profiles":rows,"native_solver_models":6,"replayed_refutations":3,"invalid":4,"physical_source":"game_capsule","age_limit_calibrated":false,"foot_force_verified":false}));
}
#[test]
fn actual_shipped_gait_sources_are_available(){
 // Existing Game mocap library, not generated gait or Iris-specific rig.
 let p=prets(); let modes=[("rest",&p.repos),("walk",&p.marche),("run",&p.course),("female-rest",&p.femme[0]),("female-walk",&p.femme[1]),("female-run",&p.femme[2])];
 let mut rows=Vec::new();
 for (name,m) in modes {assert!(m.duree.is_finite()&&m.duree>0.&&m.images>1,"empty gait {name}");rows.push(json!({"name":name,"seconds":m.duree,"images":m.images}));}
 println!("GAIT_SOURCE_RECEIPT {}",json!({"packs":rows,"retargeted_iris":false,"physical_foot_contact":false}));
}
