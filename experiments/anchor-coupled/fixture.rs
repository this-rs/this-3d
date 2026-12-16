#![no_std]
use this_3d::anchor_transfer::{Balance, Port, Scratch, Transfer, stage};

#[panic_handler]
fn panic(_: &core::panic::PanicInfo<'_>) -> ! {
    core::arch::wasm32::unreachable()
}

/// Fixture ABI only. A successful result packs two u32 balances; MAX refuses.
#[unsafe(no_mangle)]
pub extern "C" fn stage_two(tick: u32, observed_at: u32, a: u32, b: u32, amount: i32) -> u64 {
    let ports = [
        Port {
            anchor: 11,
            channel: 1,
        },
        Port {
            anchor: 17,
            channel: 1,
        },
    ];
    let mut balances = [0, 1].map(|i| Balance {
        port: ports[i],
        amount: u64::from([a, b][i]),
        capacity: 100,
    });
    let edge = |from: usize, to: usize| Transfer {
        from: ports[from],
        to: ports[to],
        amount: u64::from(amount.unsigned_abs()),
    };
    let transfers = [if amount < 0 { edge(1, 0) } else { edge(0, 1) }];
    let mut scratch = [Scratch::default(); 2];
    let Ok(draft) = stage(
        tick.into(),
        observed_at.into(),
        &mut balances,
        &transfers,
        &mut scratch,
    ) else {
        return u64::MAX;
    };
    let left = draft.projected(ports[0]).unwrap();
    let right = draft.projected(ports[1]).unwrap();
    left << 32 | right
}
