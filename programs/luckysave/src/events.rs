use anchor_lang::prelude::*;

/// A deposit was added to a saver's balance.
#[event]
pub struct Deposited {
    pub owner: Pubkey,
    pub amount: u64,
    /// 0 = signed by the saver's wallet (`deposit`), 1 = credited by the
    /// relayer (`credit_deposit`), 2 = swept from the saver's deposit box
    /// (`sweep_deposit`, which anyone can call).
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

/// The same draw inputs and outcome as the DrawRecord of `round`.
#[event]
pub struct DrawCompleted {
    pub round: u32,
    pub winner: Pubkey,
    pub prize: u64,
    pub ticket: u64,
    /// Slot of hash A: the first block at or after `target_slot`.
    pub hash_slot_a: u64,
    pub slot_hash_a: [u8; 32],
    /// Slot of hash B: the first block at or after `target_slot + LEADER_GAP_SLOTS`.
    pub hash_slot_b: u64,
    pub slot_hash_b: [u8; 32],
}

/// `start_draw` found no money that had been saved through a draw (every
/// balance was deposited since the last one), so instead of drawing it made
/// all current savings count and moved the draw to `next_draw_at`.
#[event]
pub struct DrawPostponed {
    pub round_next: u32,
    pub next_draw_at: i64,
}

// ------------------------------------------------------------- Fair Grants

/// `create_fair_draw` posted a grant draw.
#[event]
pub struct FairDrawCreated {
    pub fair_draw: Pubkey,
    pub organizer: Pubkey,
    pub draw_id: u64,
    pub mint: Pubkey,
    pub relayer: Pubkey,
    /// USDC base units per recipient; 0 = allocation only (no payments).
    pub amount_per_winner: u64,
    pub winners_wanted: u8,
    pub closes_at: i64,
}

/// `fund_fair_draw` added USDC to the grant vault.
#[event]
pub struct FairDrawFunded {
    pub fair_draw: Pubkey,
    pub funder: Pubkey,
    pub amount: u64,
    /// The vault balance after this deposit.
    pub vault_balance: u64,
}

/// An applicant joined the list.
#[event]
pub struct FairEntered {
    pub fair_draw: Pubkey,
    pub entrant: Pubkey,
    /// 0 = signed by the applicant's own wallet, 1 = entered by the draw's
    /// relayer (a verified Google sign-in).
    pub via: u8,
    /// Applicants on the list after this entry.
    pub entrants: u16,
}

/// The organizer removed an applicant before the list was locked.
#[event]
pub struct EntrantRemoved {
    pub fair_draw: Pubkey,
    pub entrant: Pubkey,
    /// sha256 of the organizer's published reason (the text stays off-chain).
    pub reason_hash: [u8; 32],
    /// Applicants left on the list.
    pub entrants: u16,
}

/// Emitted by `commit_fair_draw` (the list is locked), and again by
/// `rearm_fair_draw` with the new target slot.
#[event]
pub struct FairDrawCommitted {
    pub fair_draw: Pubkey,
    /// Applicants on the locked list.
    pub entrants: u16,
    /// sha256 of the locked list's wallets, in order.
    pub list_hash: [u8; 32],
    pub target_slot: u64,
    /// Recipients the reveal will pick: min(winners_wanted, entrants), where
    /// the lock lowered winners_wanted to the grants the vault can pay.
    pub winners_to_pick: u16,
    /// 0 from the commit; n from the n-th `rearm_fair_draw`.
    pub rearms: u16,
}

/// `reveal_fair_draw` picked the recipients: the same inputs and outcome as
/// the FairDraw account.
#[event]
pub struct FairDrawRevealed {
    pub fair_draw: Pubkey,
    pub list_hash: [u8; 32],
    /// Slot of hash A: the first block at or after `target_slot`.
    pub hash_slot_a: u64,
    pub slot_hash_a: [u8; 32],
    /// Slot of hash B: the first block at or after `target_slot + LEADER_GAP_SLOTS`.
    pub hash_slot_b: u64,
    pub slot_hash_b: [u8; 32],
    pub random: [u8; 32],
    /// Indexes into the locked applicant list, in pick order.
    pub winners: Vec<u16>,
    /// The recipients' wallets, in the same order.
    pub wallets: Vec<Pubkey>,
}

/// `pay_fair_winner` paid one recipient from the grant vault.
#[event]
pub struct FairWinnerPaid {
    pub fair_draw: Pubkey,
    /// Position in `FairDraw.winners` (pick order).
    pub winner_index: u8,
    pub wallet: Pubkey,
    pub amount: u64,
}

/// `close_fair_draw` returned what was left in the vault to the organizer.
#[event]
pub struct FairDrawClosed {
    pub fair_draw: Pubkey,
    pub organizer: Pubkey,
    /// USDC base units returned to the organizer's token account.
    pub reclaimed: u64,
}
