fn main() {
    println!("{:#?}", terrain_budget_consumer::run());
    println!("{:#?}", terrain_budget_consumer::run_union());
    println!(
        "relief digest: {}",
        terrain_budget_consumer::relief_digest()
    );
}
