use anchor_lang::prelude::*;

/// A deposit was added to a saver's balance.
#[event]
pub struct Deposited {
    pub owner: Pubkey,
    pub amount: u64,
    /// 0 = signed by the saver's wallet (`deposit`), 1 = credited by the relayer (`credit_deposit`).
    pub via: u8,
}

/// Funds left the vault for the saver's own token account.
#[event]
pub struct Withdrawn {
    pub owner: Pubkey,
    pub amount: u64,
    /// The signer: the owner, or the pool's relayer acting for them.
    pub by: Pubkey,
}

#[event]
pub struct PrizeFunded {
    pub funder: Pubkey,
    pub amount: u64,
}

/// `sweep_unallocated` moved vault funds that no saver could be credited for
/// into the prize pot. The money never left the vault.
#[event]
pub struct UnallocatedSwept {
    /// The pool authority.
    pub by: Pubkey,
    pub amount: u64,
}

/// Emitted by `start_draw`, and again by `rearm_draw` with the new target slot.
#[event]
pub struct DrawStarted {
    pub round_next: u32,
    pub target_slot: u64,
    pub snapshot_total: u64,
}

#[event]
pub struct DrawCompleted {
    pub round: u32,
    pub winner: Pubkey,
    pub prize: u64,
    pub ticket: u64,
    pub hash_slot: u64,
    pub slot_hash: [u8; 32],
}

/// `start_draw` found no money that had been saved through a draw (every
/// balance was deposited since the last one), so instead of drawing it made
/// all current savings count and moved the draw to `next_draw_at`.
#[event]
pub struct DrawPostponed {
    pub round_next: u32,
    pub next_draw_at: i64,
}
