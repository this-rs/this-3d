//! The 24 fps workshop and close-up experiments for the browser parity check.
use this_3d::clockwork::{Movement, STEPS_PER_SECOND};

fn main() {
    let mut watch = Movement::default();
    let inspect = std::env::args().nth(1).as_deref() == Some("--escapement");
    if inspect {
        watch.wind(0.75);
    }
    for frame in 0..288 {
        if inspect {
            if frame > 0 {
                if watch.pose().locked {
                    for _ in 0..STEPS_PER_SECOND / (24 * 5) {
                        watch.advance(1);
                        if !watch.pose().locked {
                            break;
                        }
                    }
                } else {
                    watch.advance(STEPS_PER_SECOND / (24 * 50));
                }
            }
        } else {
            if frame > 0 {
                watch.advance(STEPS_PER_SECOND / 24);
            }
            match frame {
                12 | 254 => {
                    watch.wind(0.25);
                }
                54 => watch.brake(true),
                78 => watch.brake(false),
                _ => {}
            }
        }
        let p = watch.pose();
        println!(
            "{} {} {} {} {} {} {} {} {} {}",
            p.escape,
            p.balance,
            p.lever,
            p.beats,
            p.winding,
            p.energy * 1e6,
            p.speed,
            p.braked as u8,
            p.stopped as u8,
            p.locked as u8
        );
    }
}
