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

/// Maximum number of savers in one pool.
#[constant]
pub const MAX_SAVERS: u16 = 64;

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

/// `rearm_draw` is allowed once `current_slot > target_slot + REARM_AFTER_SLOTS`.
#[constant]
pub const REARM_AFTER_SLOTS: u64 = 400;

/// `Deposited.via` value for a deposit signed by the saver's own wallet.
pub const VIA_WALLET: u8 = 0;

/// `Deposited.via` value for a deposit credited by the relayer.
pub const VIA_CREDITED: u8 = 1;

/// Address of the SlotHashes sysvar (`SysvarS1otHashes111111111111111111111111111`).
pub const SLOT_HASHES_SYSVAR_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");
