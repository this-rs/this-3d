//! Isolated source registry audit. Does not grant runtime capabilities.
//! EXPECTED_* facts come from immutable source objects, not a mutable branch.
use serde_json::Value;
use std::{collections::{BTreeMap,BTreeSet}, fs, path::Path};
const MAIN:&str="e83de63117d3949bf02a92d9b9497b233a92ecab";
const HELD:&str="45babd877bfb75e78e9b24eb3e2cb50882bf20fd";
const MAIN_BLOB:&str="08fc06fcd4fc55d92de6bd7cd6bff1957537993d";
const HELD_BLOB:&str="59c033ce1643652225f24deed5cae3e86963b104";
const WEAR:&str="fa658713dc9f8161c79fff39a3604126f50d2bb7";
const VASCULAR:&str="ca79e8bbd6b5574c82809fdbee931ead57b159a4";
const HAIR_BINDING:&str="1d5f7ad3b6bcfecc60921002b742acc882b9a08c";
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Scope {Native, Browser, Declared, Analogy}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
enum Status {ExecutedPass, Declared}
#[derive(Clone,Debug)]
struct Receipt<'a>{
    pins:[Option<&'a str>;10], // producer commit/tree/blob, consumer commit/blob, proof digest, interface, units, domain, scale
    scope:Scope,status:Status,uncertainty:f64,
}
fn admitted(r:&Receipt<'_>, expected:&Receipt<'_>, max_uncertainty:f64)->bool {
    r.status==Status::ExecutedPass && r.scope==Scope::Native &&
    r.uncertainty.is_finite() && r.uncertainty>=0.0 &&
    max_uncertainty.is_finite() && r.uncertainty<=max_uncertainty &&
    r.pins.iter().zip(expected.pins).all(|(a,b)|a.is_some_and(|s|!s.is_empty()) && *a==b)
}
fn rowmap(raw:&str)->BTreeMap<String,Value>{
    let obj:Value=serde_json::from_str(raw).expect("registry JSON");
    assert_eq!(obj["schema"], "this.capabilities/1");
    let rows=obj["capabilities"].as_array().expect("rows");
    let map=rows.iter().map(|r|(r["id"].as_str().expect("id").to_owned(),r.clone())).collect::<BTreeMap<_,_>>();
    assert_eq!(map.len(),rows.len(),"duplicate logical IDs within source");
    map
}
fn read(root:&Path, file:&str)->String{fs::read_to_string(root.join(file)).expect(file)}
fn verified_blob(root:&Path,file:&str,expect:&str){
    let out=std::process::Command::new("git").arg("hash-object").arg(root.join(file)).output().expect("git hash-object");
    assert!(out.status.success());
    assert_eq!(String::from_utf8(out.stdout).unwrap().trim(),expect);
}
#[test]
fn exact_source_lineages_and_no_promotion(){
    let root=std::path::PathBuf::from(std::env::var("REGISTRY_FIXTURES").expect("qualified immutable fixture root"));
    verified_blob(&root,"main.json",MAIN_BLOB);
    verified_blob(&root,"held.json",HELD_BLOB);
    verified_blob(&root,"wear.rs",WEAR);
    verified_blob(&root,"vascular.rs",VASCULAR);
    verified_blob(&root,"hair_binding.rs",HAIR_BINDING);
    verified_blob(&root,"surface_tests.rs","f42f039f62ae9d02157270d39056d1f1d932470c");
    verified_blob(&root,"flora.toml","317dc787ddaa284c3f65a718b3eaee2d6c52b9d9");
    verified_blob(&root,"liquids_consumer.mts","8c2b6576df4057f77c2ee7306a6893deba3f94bf");
    verified_blob(&root,"lattice_consumer.mts","f3fecde626ba1e206c56a08344893b01a0128299");
    verified_blob(&root,"surface.rs","0f406b1ba0813b031b75ef9b6070b96c1ee2b416");
    let main=rowmap(&read(&root,"main.json"));
    let held=rowmap(&read(&root,"held.json"));
    let all: BTreeMap<_,_>=main.iter().map(|(k,v)|((0,k),v)).chain(held.iter().map(|(k,v)|((1,k),v))).collect();
    let ids:BTreeSet<_>=main.keys().chain(held.keys()).collect();
    assert_eq!((main.len(),held.len(),all.len(),ids.len()),(70,77,147,78));
    assert_eq!(main.iter().filter(|(k,_)|held.contains_key(*k)).count(),69);
    assert_eq!(main.iter().filter(|(k,v)|held.get(*k)==Some(*v)).count(),67);
    assert!(main.contains_key("surface")&&!held.contains_key("surface"));
    let wear_n=|r:&Value|r["witnesses"]["native"].as_array().unwrap().iter().filter(|w|w["file"].as_str().unwrap_or("").ends_with("/wear.rs")).count();
    assert_eq!(wear_n(&main["people"]),3);assert_eq!(wear_n(&held["people"]),0);
    assert_eq!(held["planet-geology"]["levels"]["native"],"absent");
    // Typed physical families are a source index, not execution evidence.
    let families=[("structure.deformation","generic-layer","surface"),("structure.deformation","skin-layer","people"),("structure.deformation","branch-tree","trees"),("structure.deformation","member","beam-response"),("structure.deformation","cloth-sheet","springs-cloth"),("transport.balance","cell-basin","shallow-water"),("transport.balance","film-coupon","films-porous"),("transport.balance","port-network","coupling"),("transport.balance","cell-catchment","planet-geology")];
    assert!(families.iter().all(|(_,_,id)|main.contains_key(*id)||held.contains_key(*id)));
    assert_eq!(families.iter().map(|(_,scale,id)|(scale,id)).collect::<BTreeSet<_>>().len(),families.len());
    assert!(main["people"]["consumers"].as_array().unwrap().is_empty());
    assert!(main["trees"]["consumers"].as_array().unwrap().is_empty());
    let wear=read(&root,"wear.rs");
    assert!(wear.contains("use this_3d_surface::{Ask, Folds, Layer, Load, Sheet, Tensor, Way, fold}"));
    assert!(wear.contains("fold(&Ask"));
    let surface=read(&root,"surface_tests.rs");
    assert!(surface.contains("fn a_plate_folds_across_what_presses_it_as_far_apart_as_its_thickness_says"));
    assert!(surface.contains("fn a_trunk_that_swells_tears_along_its_height"));
    let flora=read(&root,"flora.toml");
    assert!(!flora.contains("this-3d-surface"),"do not promote analogy to native reuse");
    let liquids=read(&root,"liquids_consumer.mts");
    let lattice=read(&root,"lattice_consumer.mts");
    for consumer in [&liquids,&lattice] {
       assert!(consumer.contains("createCouplingNetwork"));assert!(consumer.contains("@this-rs/3d/coupling-network"));
    }
    let declared=Receipt{pins:[None;10],scope:Scope::Declared,status:Status::Declared,uncertainty:f64::NAN};
    assert!(!admitted(&declared,&declared,0.0),"source declarations alone cannot gain native consumer admission");
    assert_ne!(MAIN,HELD);
    println!("CAPABILITY_SOURCE_RECEIPT main=70 held=77 variants=147 identifiers=78 source_links=3 analogy_only=2 real_native_admissions=0");
}
#[test]
fn synthetic_admission_gates_only(){
    let p=Receipt{pins:[Some("fixture-producer"),Some("fixture-tree"),Some("fixture-blob"),Some("fixture-consumer"),Some("fixture-consumer-blob"),Some("test-only-proof"),Some("stock/1"),Some("inert-count"),Some("neutral"),Some("two-cells")],scope:Scope::Native,status:Status::ExecutedPass,uncertainty:0.0};
    assert!(admitted(&p,&p,0.0));
    for i in 0..10{
        let mut bad=p.clone();bad.pins[i]=None;assert!(!admitted(&bad,&p,0.0),"missing {i}");
        bad.pins[i]=Some("wrong");assert!(!admitted(&bad,&p,0.0),"wrong {i}");
        bad.pins[i]=Some("");assert!(!admitted(&bad,&p,0.0),"empty {i}");
    }
    for scope in [Scope::Browser,Scope::Declared,Scope::Analogy]{let mut bad=p.clone();bad.scope=scope;assert!(!admitted(&bad,&p,0.0));}
    let mut bad=p.clone();bad.status=Status::Declared;assert!(!admitted(&bad,&p,0.0));
    for u in [f64::NAN,f64::INFINITY,-0.01,0.01]{let mut bad=p.clone();bad.uncertainty=u;assert!(!admitted(&bad,&p,0.0));}
    println!("CAPABILITY_GATE_RECEIPT synthetic_admit=1 rejected=38 real_native_admissions=0");
}
