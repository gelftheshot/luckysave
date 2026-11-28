//! Pure draw logic, shared by the on-chain `draw` instruction and native tests.
//!
//! The app's "Verify this draw" must reproduce exactly these steps:
//! 1. `random = sha256(slot_hash || pool || u32_le(round))`
//! 2. `ticket = u64_le(random[0..8]) % snapshot_total`
//! 3. walk the saver snapshot; the winner is the first index whose running
//!    balance sum exceeds `ticket`.

use anchor_lang::prelude::*;

use crate::error::LuckySaveError;

/// One SlotHashes entry: `slot: u64` (LE) followed by `hash: [u8; 32]`.
pub const SLOT_HASH_ENTRY_LEN: usize = 8 + 32;

/// Parses raw SlotHashes sysvar data (`u64` entry count, then `(slot, hash)`
/// entries, newest first) and returns `(hash_slot, slot_hash)`: the entry with
/// the smallest slot `>= target_slot`.
///
/// Errors:
/// - `DrawExpired` if the oldest entry's slot is already past `target_slot`
///   (the target's hash has left the window; use `rearm_draw`).
/// - `TargetSlotNotReached` if no entry has a slot `>= target_slot` yet.
/// - `InvalidSlotHashes` if the data is truncated or empty.
///
/// The result does not depend on the entry order; the order is only assumed
/// by the documented layout.
pub fn parse_slot_hashes(data: &[u8], target_slot: u64) -> Result<(u64, [u8; 32])> {
    let scan = scan_slot_hashes(data, target_slot)?;
    if scan.oldest_slot > target_slot {
        return err!(LuckySaveError::DrawExpired);
    }
    scan.best
        .ok_or_else(|| error!(LuckySaveError::TargetSlotNotReached))
}

/// True once `target_slot` has left the SlotHashes window (the oldest entry's
/// slot is past it), i.e. exactly when `parse_slot_hashes` returns
/// `DrawExpired`. `rearm_draw` requires this, so a draw whose outcome is
/// already visible can never be re-rolled.
pub fn slot_hash_window_passed(data: &[u8], target_slot: u64) -> Result<bool> {
    Ok(scan_slot_hashes(data, target_slot)?.oldest_slot > target_slot)
}

struct SlotHashesScan {
    oldest_slot: u64,
    /// The entry with the smallest slot >= target_slot, if any.
    best: Option<(u64, [u8; 32])>,
}

fn scan_slot_hashes(data: &[u8], target_slot: u64) -> Result<SlotHashesScan> {
    let count_bytes: [u8; 8] = data
        .get(..8)
        .and_then(|b| b.try_into().ok())
        .ok_or(LuckySaveError::InvalidSlotHashes)?;
    let count = usize::try_from(u64::from_le_bytes(count_bytes))
        .map_err(|_| LuckySaveError::InvalidSlotHashes)?;
    require!(count > 0, LuckySaveError::InvalidSlotHashes);
    let entries_end = count
        .checked_mul(SLOT_HASH_ENTRY_LEN)
        .and_then(|len| len.checked_add(8))
        .ok_or(LuckySaveError::InvalidSlotHashes)?;
    let entries = data
        .get(8..entries_end)
        .ok_or(LuckySaveError::InvalidSlotHashes)?;

    let mut oldest_slot = u64::MAX;
    // (slot, offset of the entry within `entries`)
    let mut best: Option<(u64, usize)> = None;
    for (i, entry) in entries.chunks_exact(SLOT_HASH_ENTRY_LEN).enumerate() {
        let slot = u64::from_le_bytes(entry[..8].try_into().unwrap());
        oldest_slot = oldest_slot.min(slot);
        if slot >= target_slot && best.is_none_or(|(best_slot, _)| slot < best_slot) {
            best = Some((slot, i * SLOT_HASH_ENTRY_LEN));
        }
    }

    let best = best.map(|(slot, offset)| {
        let mut hash = [0u8; 32];
        hash.copy_from_slice(&entries[offset + 8..offset + SLOT_HASH_ENTRY_LEN]);
        (slot, hash)
    });
    Ok(SlotHashesScan { oldest_slot, best })
}

/// `random = sha256(slot_hash || pool || round.to_le_bytes())`, where `round`
/// is the round number the draw completes.
pub fn compute_random(slot_hash: &[u8; 32], pool: &Pubkey, round: u32) -> [u8; 32] {
    solana_sha256_hasher::hashv(&[slot_hash.as_ref(), pool.as_ref(), &round.to_le_bytes()])
        .to_bytes()
}

/// `ticket = u64::from_le_bytes(random[0..8]) % snapshot_total`.
/// Returns `None` when `snapshot_total` is 0.
pub fn compute_ticket(random: &[u8; 32], snapshot_total: u64) -> Option<u64> {
    let r = u64::from_le_bytes(random[..8].try_into().unwrap());
    r.checked_rem(snapshot_total)
}

/// Walks `balances` in order with a running sum and returns the first index
/// where `running_sum > ticket`. Returns `None` if `ticket >= sum(balances)`.
pub fn pick_winner(balances: &[u64], ticket: u64) -> Option<usize> {
    let mut running: u128 = 0;
    for (index, balance) in balances.iter().enumerate() {
        running += u128::from(*balance);
        if running > u128::from(ticket) {
            return Some(index);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hash_for(slot: u64) -> [u8; 32] {
        let mut h = [0u8; 32];
        h[..8].copy_from_slice(&slot.to_le_bytes());
        h[31] = 0xEE;
        h
    }

    /// Raw sysvar bytes in the documented layout (entries given newest first).
    fn slot_hashes_data(slots: &[u64]) -> Vec<u8> {
        let mut data = (slots.len() as u64).to_le_bytes().to_vec();
        for slot in slots {
            data.extend_from_slice(&slot.to_le_bytes());
            data.extend_from_slice(&hash_for(*slot));
        }
        data
    }

    fn err_of(result: Result<(u64, [u8; 32])>) -> anchor_lang::error::Error {
        result.expect_err("expected an error")
    }

    #[test]
    fn picks_exact_target_slot() {
        let data = slot_hashes_data(&[110, 109, 108, 107, 106, 105, 104, 103, 102, 101, 100]);
        assert_eq!(parse_slot_hashes(&data, 105).unwrap(), (105, hash_for(105)));
        assert_eq!(parse_slot_hashes(&data, 100).unwrap(), (100, hash_for(100)));
        assert_eq!(parse_slot_hashes(&data, 110).unwrap(), (110, hash_for(110)));
    }

    #[test]
    fn picks_smallest_slot_at_or_after_target_when_target_was_skipped() {
        let data = slot_hashes_data(&[110, 108, 106, 104, 102]);
        assert_eq!(parse_slot_hashes(&data, 105).unwrap(), (106, hash_for(106)));
        assert_eq!(parse_slot_hashes(&data, 107).unwrap(), (108, hash_for(108)));
        assert_eq!(parse_slot_hashes(&data, 109).unwrap(), (110, hash_for(110)));
    }

    #[test]
    fn result_does_not_depend_on_entry_order() {
        let data = slot_hashes_data(&[104, 110, 102, 108, 106]);
        assert_eq!(parse_slot_hashes(&data, 105).unwrap(), (106, hash_for(106)));
    }

    #[test]
    fn target_not_reached_when_no_entry_at_or_after_target() {
        let data = slot_hashes_data(&[110, 109, 108]);
        assert_eq!(
            err_of(parse_slot_hashes(&data, 111)),
            LuckySaveError::TargetSlotNotReached.into()
        );
    }

    #[test]
    fn expired_when_oldest_entry_is_past_target() {
        let data = slot_hashes_data(&[110, 109, 108]);
        assert_eq!(
            err_of(parse_slot_hashes(&data, 107)),
            LuckySaveError::DrawExpired.into()
        );
        // The oldest entry equal to the target is still inside the window.
        assert_eq!(parse_slot_hashes(&data, 108).unwrap(), (108, hash_for(108)));
    }

    #[test]
    fn window_passed_exactly_when_draw_would_expire() {
        let data = slot_hashes_data(&[110, 109, 108]);
        assert!(slot_hash_window_passed(&data, 107).unwrap());
        assert!(!slot_hash_window_passed(&data, 108).unwrap());
        assert!(!slot_hash_window_passed(&data, 109).unwrap());
        // Not reached yet is not "passed".
        assert!(!slot_hash_window_passed(&data, 200).unwrap());
        assert_eq!(
            slot_hash_window_passed(&[], 1).unwrap_err(),
            LuckySaveError::InvalidSlotHashes.into()
        );
    }

    #[test]
    fn ignores_trailing_bytes_like_the_real_fixed_size_account() {
        let mut data = slot_hashes_data(&[110, 109, 108]);
        data.resize(8 + 512 * SLOT_HASH_ENTRY_LEN, 0);
        assert_eq!(parse_slot_hashes(&data, 109).unwrap(), (109, hash_for(109)));
    }

    #[test]
    fn full_512_entry_window() {
        let slots: Vec<u64> = (0..512u64).map(|i| 10_000 - i).collect();
        let data = slot_hashes_data(&slots);
        assert_eq!(
            parse_slot_hashes(&data, 9_600).unwrap(),
            (9_600, hash_for(9_600))
        );
        assert_eq!(
            err_of(parse_slot_hashes(&data, 9_488)),
            LuckySaveError::DrawExpired.into()
        );
        assert_eq!(
            parse_slot_hashes(&data, 9_489).unwrap(),
            (9_489, hash_for(9_489))
        );
    }

    #[test]
    fn rejects_malformed_data() {
        let invalid: anchor_lang::error::Error = LuckySaveError::InvalidSlotHashes.into();
        assert_eq!(err_of(parse_slot_hashes(&[], 1)), invalid);
        assert_eq!(err_of(parse_slot_hashes(&[1, 2, 3], 1)), invalid);
        // Empty list.
        assert_eq!(err_of(parse_slot_hashes(&0u64.to_le_bytes(), 1)), invalid);
        // Count claims more entries than the data holds.
        let mut data = slot_hashes_data(&[110, 109]);
        data[..8].copy_from_slice(&3u64.to_le_bytes());
        assert_eq!(err_of(parse_slot_hashes(&data, 109)), invalid);
        // Absurd count must not overflow.
        let mut data = slot_hashes_data(&[110]);
        data[..8].copy_from_slice(&u64::MAX.to_le_bytes());
        assert_eq!(err_of(parse_slot_hashes(&data, 110)), invalid);
    }

    #[test]
    fn compute_random_matches_known_answer() {
        // Independently computed with Python's hashlib:
        // sha256(bytes(range(32)) + bytes(range(32, 64)) + (1).to_bytes(4, "little"))
        let slot_hash: [u8; 32] = core::array::from_fn(|i| i as u8);
        let pool = Pubkey::new_from_array(core::array::from_fn(|i| (i + 32) as u8));
        let random = compute_random(&slot_hash, &pool, 1);
        assert_eq!(
            hex(&random),
            "d5bec512146d97f233281abaa84d887280e083a9ba9acdf389d7623c0566ee05"
        );
        assert_eq!(compute_ticket(&random, 7_500_000), Some(1_092_405));
        // The round is part of the preimage.
        assert_eq!(
            hex(&compute_random(&slot_hash, &pool, 2)),
            "96c6bbfed62cf955d7361beb1bc04b4a13879f0c7c00e84f0b257c66a72fc2a0"
        );
    }

    #[test]
    fn compute_random_matches_sha2_crate() {
        use sha2::{Digest, Sha256};
        let slot_hash = [0x5Au8; 32];
        let pool = Pubkey::new_from_array([0xC3; 32]);
        let mut hasher = Sha256::new();
        hasher.update(slot_hash);
        hasher.update(pool.as_ref());
        hasher.update(7u32.to_le_bytes());
        let expected: [u8; 32] = hasher.finalize().into();
        assert_eq!(compute_random(&slot_hash, &pool, 7), expected);
    }

    #[test]
    fn ticket_uses_first_eight_bytes_little_endian() {
        let mut random = [0xFFu8; 32];
        random[..8].copy_from_slice(&1_234_567_890u64.to_le_bytes());
        assert_eq!(
            compute_ticket(&random, 1_000_000),
            Some(234_567_890 % 1_000_000)
        );
        assert_eq!(compute_ticket(&random, 1), Some(0));
        assert_eq!(compute_ticket(&random, 0), None);
    }

    #[test]
    fn pick_winner_walks_running_sum() {
        let balances = [10, 20, 30];
        assert_eq!(pick_winner(&balances, 0), Some(0));
        assert_eq!(pick_winner(&balances, 9), Some(0));
        assert_eq!(pick_winner(&balances, 10), Some(1));
        assert_eq!(pick_winner(&balances, 29), Some(1));
        assert_eq!(pick_winner(&balances, 30), Some(2));
        assert_eq!(pick_winner(&balances, 59), Some(2));
        assert_eq!(pick_winner(&balances, 60), None);
        assert_eq!(pick_winner(&[], 0), None);
    }

    #[test]
    fn pick_winner_is_weighted_by_balance() {
        // Every ticket in [0, total) maps to exactly one saver, and each saver
        // owns exactly `balance` tickets.
        let balances = [3u64, 1, 4, 1, 5];
        let total: u64 = balances.iter().sum();
        let mut wins = [0u64; 5];
        for ticket in 0..total {
            wins[pick_winner(&balances, ticket).unwrap()] += 1;
        }
        assert_eq!(wins, balances);
    }

    #[test]
    fn pick_winner_handles_large_balances_without_overflow() {
        let balances = [u64::MAX, u64::MAX];
        assert_eq!(pick_winner(&balances, u64::MAX - 1), Some(0));
        assert_eq!(pick_winner(&balances, u64::MAX), Some(1));
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }
}
