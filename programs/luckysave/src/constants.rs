use anchor_lang::prelude::*;

/// Seed of the Pool PDA: `["pool", pool_id.to_le_bytes()]`.
#[constant]
pub const POOL_SEED: &[u8] = b"pool";

/// Seed of a CreditReceipt PDA: `["receipt", pool, payment_id]`.
#[constant]
pub const RECEIPT_SEED: &[u8] = b"receipt";

/// Seed of a DrawRecord PDA: `["draw", pool, round.to_le_bytes()]` (round: u32).
#[constant]
pub const DRAW_SEED: &[u8] = b"draw";

/// Seed of a saver's deposit box: the PDA `["deposit", pool, owner]`. The box
/// holds no data and is never created. USDC sent to its address lands in
/// ATA(deposit box, mint), and only `sweep_deposit` can move it: into this
/// pool's vault, credited to `owner`.
#[constant]
pub const DEPOSIT_SEED: &[u8] = b"deposit";

/// Maximum number of savers in one pool.
#[constant]
pub const MAX_SAVERS: u16 = 64;

/// Longest prize circle (pool) name, in bytes of UTF-8 after trimming the
/// whitespace at both ends. Emoji and accented letters take 2 to 4 bytes each.
#[constant]
pub const MAX_NAME_LEN: u16 = 32;

/// Minimum deposit or credit: 1 USDC (6 decimals). A saver's balance is always
/// either 0 (entry removed) or at least this much, so filling all 64 slots
/// costs at least 64 USDC of locked savings.
#[constant]
pub const MIN_DEPOSIT: u64 = 1_000_000;

/// Shortest allowed `draw_interval_secs` (1 minute).
#[constant]
pub const MIN_DRAW_INTERVAL_SECS: i64 = 60;

/// Longest allowed `draw_interval_secs` (30 days). `update_settings` also
/// cannot schedule `next_draw_at` further ahead than this.
#[constant]
pub const MAX_DRAW_INTERVAL_SECS: i64 = 2_592_000;

/// `start_draw` sets `target_slot = current_slot + DRAW_DELAY_SLOTS`.
#[constant]
pub const DRAW_DELAY_SLOTS: u64 = 8;

/// Distance between the draw's two slot hashes. `draw` mixes hash A, from the
/// first block at or after `target_slot`, and hash B, from the first block at
/// or after `target_slot + LEADER_GAP_SLOTS`. Solana leaders produce 4
/// consecutive slots, so A and B normally come from different leaders. `draw`
/// (and `rearm_draw`) need `current_slot > target_slot + LEADER_GAP_SLOTS`.
#[constant]
pub const LEADER_GAP_SLOTS: u64 = 8;

/// `Deposited.via` value for a deposit signed by the saver's own wallet.
pub const VIA_WALLET: u8 = 0;

/// `Deposited.via` value for a deposit credited by the relayer.
pub const VIA_CREDITED: u8 = 1;

/// `Deposited.via` value for a sweep of the saver's deposit box (`sweep_deposit`).
pub const VIA_DEPOSIT_BOX: u8 = 2;

/// Address of the SlotHashes sysvar (`SysvarS1otHashes111111111111111111111111111`).
pub const SLOT_HASHES_SYSVAR_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");

// ------------------------------------------------------------- Fair Grants

/// Seed of a FairDraw PDA: `["fair", organizer, draw_id.to_le_bytes()]`
/// (draw_id: u64). Its vault is ATA(fair draw PDA, mint).
#[constant]
pub const FAIR_SEED: &[u8] = b"fair";

/// Most applicants one fair draw can hold (keeps the account under the
/// 10,240 bytes an instruction can allocate).
#[constant]
pub const MAX_FAIR_ENTRANTS: u16 = 200;

/// Most recipients (grants) one fair draw can pick: `winners_wanted` is
/// `1..=MAX_FAIR_WINNERS`.
#[constant]
pub const MAX_FAIR_WINNERS: u8 = 20;

/// Longest eligibility criteria text, in bytes of UTF-8 after trimming.
#[constant]
pub const MAX_CRITERIA_LEN: u16 = 200;

/// Removed applicants a fair draw remembers, so they cannot apply again: the
/// first this many. The organizer can always remove more before the deadline
/// (to free places), but those wallets are not remembered.
#[constant]
pub const MAX_FAIR_REMOVED: u16 = 50;

/// A fair draw's deadline (`closes_at`) is at most this far ahead of its
/// creation (365 days, in seconds).
#[constant]
pub const MAX_FAIR_OPEN_SECS: i64 = 31_536_000;

/// After the recipients are picked, anyone can pay them for this long (30
/// days, in seconds) before the organizer may close the draw with some still
/// unpaid (a recipient whose token account cannot receive, for example a
/// frozen one or one whose owner was changed, must not lock the vault forever).
#[constant]
pub const FAIR_PAYOUT_GRACE_SECS: i64 = 2_592_000;

/// `FairEntrant.via` for an applicant whose own wallet signed `enter_fair_draw`
/// (co-signed by the draw's relayer).
#[constant]
pub const FAIR_VIA_SELF: u8 = 0;

/// `FairEntrant.via` for an applicant entered by the draw's relayer (a
/// verified Google sign-in, whose wallet cannot sign program instructions).
#[constant]
pub const FAIR_VIA_RELAYER: u8 = 1;
