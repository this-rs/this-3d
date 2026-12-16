//! Synchronous accounting for a closed graph of named, same-channel transfers.
//!
//! A domain scheduler proposes already-quantized amounts from the committed
//! tick. This module owns no constitutive law, clock, body, or media. It can
//! stage the budget before a mechanics step and commit only after acceptance.
//! It neither converts units nor borrows from an incoming transfer in the
//! same tick. The host chooses each channel's unit and quantum.

/// Host-defined stable ID, not a physics-body handle or a renderer node index.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct Port {
    pub anchor: u32,
    pub channel: u16,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Balance {
    pub port: Port,
    pub amount: u64,
    pub capacity: u64,
}

/// Positive amount directed from one port to another; exchange is reversible
/// by swapping the two ports. No cross-channel conversion is supported.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Transfer {
    pub from: Port,
    pub to: Port,
    pub amount: u64,
}

#[derive(Clone, Copy, Default)]
pub struct Scratch {
    out: u128,
    incoming: u128,
    next: u64,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Refusal {
    Bounds,
    Tick,
    InvalidBalance,
    InvalidLink,
    UnknownPort,
    Insufficient,
    Capacity,
}

pub const MAX_PORTS: usize = 4096;
pub const MAX_TRANSFERS: usize = 4096;

#[must_use = "drop the stage unchanged, or commit it after the host accepts the tick"]
pub struct Staged<'a> {
    balances: &'a mut [Balance],
    scratch: &'a [Scratch],
    observed_tick: u64,
}

impl Staged<'_> {
    pub fn observed_tick(&self) -> u64 {
        self.observed_tick
    }

    /// The projected balance is evidence for this stage, not committed state.
    pub fn projected(&self, port: Port) -> Option<u64> {
        let i = self.balances.binary_search_by_key(&port, |b| b.port).ok()?;
        Some(self.scratch[i].next)
    }

    /// Infallible after admission of the same host tick; no internal clock is advanced.
    pub fn commit(self) {
        for (balance, staged) in self.balances.iter_mut().zip(self.scratch) {
            balance.amount = staged.next;
        }
    }
}

/// Ports must be strictly sorted. Balances stay unchanged on rejection
/// or if the stage is dropped. Caller-owned scratch is disposable on error.
/// The host must associate its accepted solver receipt with observed_tick+1;
/// this pure module cannot roll back a host solver or prove it ran.
pub fn stage<'a>(
    observed_tick: u64,
    transfers_at: u64,
    balances: &'a mut [Balance],
    transfers: &[Transfer],
    scratch: &'a mut [Scratch],
) -> Result<Staged<'a>, Refusal> {
    if observed_tick != transfers_at || observed_tick == u64::MAX {
        return Err(Refusal::Tick);
    }
    if balances.len() > MAX_PORTS
        || transfers.len() > MAX_TRANSFERS
        || scratch.len() != balances.len()
    {
        return Err(Refusal::Bounds);
    }
    if balances.windows(2).any(|p| p[0].port >= p[1].port)
        || balances.iter().any(|b| b.amount > b.capacity)
    {
        return Err(Refusal::InvalidBalance);
    }
    scratch.fill(Scratch::default());
    let index = |port| {
        balances
            .binary_search_by_key(&port, |b| b.port)
            .map_err(|_| Refusal::UnknownPort)
    };
    for tr in transfers {
        if tr.from == tr.to || tr.from.channel != tr.to.channel {
            return Err(Refusal::InvalidLink);
        }
        let (from, to) = (index(tr.from)?, index(tr.to)?);
        scratch[from].out += u128::from(tr.amount);
        scratch[to].incoming += u128::from(tr.amount);
    }
    for (b, s) in balances.iter().zip(scratch.iter_mut()) {
        let remaining = u128::from(b.amount)
            .checked_sub(s.out)
            .ok_or(Refusal::Insufficient)?;
        let next = remaining + s.incoming;
        if next > u128::from(b.capacity) {
            return Err(Refusal::Capacity);
        }
        s.next = next as u64;
    }
    Ok(Staged {
        balances,
        scratch,
        observed_tick,
    })
}
