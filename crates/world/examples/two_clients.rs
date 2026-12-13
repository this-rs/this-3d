#[path = "support/two_clients.rs"]
mod two_clients;

fn main() {
    let report = match std::env::args().nth(1).as_deref() {
        None => two_clients::run(),
        Some("--loopback") => two_clients::run_loopback(),
        _ => panic!("expected no option or --loopback"),
    };
    println!("{report:#?}");
    assert!(report.converged && report.replay_exact);
}
