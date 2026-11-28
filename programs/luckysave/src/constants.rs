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
