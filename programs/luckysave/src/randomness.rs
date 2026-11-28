//! Pure draw logic, shared by the on-chain `draw` and `rearm_draw`
//! instructions and native tests.
//!
//! A draw mixes two slot hashes from the SlotHashes sysvar:
//! - A: the entry with the smallest slot `>= target_slot`
//! - B: the entry with the smallest slot `>= target_slot + LEADER_GAP_SLOTS`
//!
//! Solana leaders produce 4 consecutive slots, so A and B normally come from
//! different leaders.
//!
//! The app's "Verify this draw" must reproduce exactly these steps:
//! 1. `random = sha256(slot_hash_a || slot_hash_b || pool || u32_le(round))`
//! 2. `ticket = u64_le(random[0..8]) % snapshot_total`
//! 3. walk the saver snapshot; the winner is the first index whose running
//!    balance sum exceeds `ticket`.

use anchor_lang::prelude::*;

use crate::{constants::LEADER_GAP_SLOTS, error::LuckySaveError};

/// One SlotHashes entry: `slot: u64` (LE) followed by `hash: [u8; 32]`.
pub const SLOT_HASH_ENTRY_LEN: usize = 8 + 32;

/// The two slot hashes a draw mixes, and the slots of their blocks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DrawHashes {
    /// The first block at or after `target_slot`.
    pub hash_slot_a: u64,
    pub slot_hash_a: [u8; 32],
    /// The first block at or after `target_slot + LEADER_GAP_SLOTS`.
    pub hash_slot_b: u64,
    pub slot_hash_b: [u8; 32],
}

/// Where a draw with a given `target_slot` stands. `draw` runs only on
/// `Ready` and `rearm_draw` only on `Expired`, so they are never both
/// possible: a draw whose outcome is already visible cannot be re-rolled, and
/// a draw that can no longer complete can always be re-armed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DrawWindow {
    /// Both hashes are in the SlotHashes window: `draw` can run now.
    Ready(DrawHashes),
    /// Too early: `current_slot <= target_slot + LEADER_GAP_SLOTS`, or B's
    /// block is not in SlotHashes yet. `draw` fails with `TargetSlotNotReached`.
    NotReached,
    /// A has left the SlotHashes window (its oldest entry is past
    /// `target_slot`). `draw` fails with `DrawExpired`; `rearm_draw` may pick
    /// a new target slot.
    Expired,
}

/// Decides a draw from the raw SlotHashes sysvar data (`u64` entry count,
/// then `(slot, hash)` entries, newest first) and the current slot:
///
/// 1. `NotReached` while `current_slot <= target_slot + LEADER_GAP_SLOTS`.
/// 2. `Expired` if the oldest entry's slot is past `target_slot`: the first
///    block at or after the target may have left the window, so A is no
///    longer known.
/// 3. `NotReached` if no entry has a slot `>= target_slot + LEADER_GAP_SLOTS`.
/// 4. Otherwise `Ready` with A and B. If the 8 slots from `target_slot` on
///    produced no block, A and B are the same block.
///
/// Errors with `InvalidSlotHashes` if the data is truncated or empty. The
/// result does not depend on the entry order; the order is only assumed by
/// the documented layout.
pub fn draw_window(slot_hashes: &[u8], target_slot: u64, current_slot: u64) -> Result<DrawWindow> {
    let threshold_b = target_slot
        .checked_add(LEADER_GAP_SLOTS)
        .ok_or(LuckySaveError::MathOverflow)?;
    if current_slot <= threshold_b {
        return Ok(DrawWindow::NotReached);
    }
    let scan = scan_slot_hashes(slot_hashes, target_slot, threshold_b)?;
    if scan.oldest_slot > target_slot {
        return Ok(DrawWindow::Expired);
    }
    // B's slot is itself >= target_slot, so A exists whenever B does.
    Ok(match (scan.a, scan.b) {
        (Some((hash_slot_a, slot_hash_a)), Some((hash_slot_b, slot_hash_b))) => {
            DrawWindow::Ready(DrawHashes {
                hash_slot_a,
                slot_hash_a,
                hash_slot_b,
                slot_hash_b,
            })
        }
        _ => DrawWindow::NotReached,
    })
}

struct SlotHashesScan {
    oldest_slot: u64,
    /// The entries with the smallest slot >= threshold A and B, if any.
    a: Option<(u64, [u8; 32])>,
    b: Option<(u64, [u8; 32])>,
}

fn scan_slot_hashes(data: &[u8], threshold_a: u64, threshold_b: u64) -> Result<SlotHashesScan> {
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
    let mut a: Option<(u64, usize)> = None;
    let mut b: Option<(u64, usize)> = None;
    for (i, entry) in entries.chunks_exact(SLOT_HASH_ENTRY_LEN).enumerate() {
        let slot = u64::from_le_bytes(entry[..8].try_into().unwrap());
        let offset = i * SLOT_HASH_ENTRY_LEN;
        oldest_slot = oldest_slot.min(slot);
        if slot >= threshold_a && a.is_none_or(|(best, _)| slot < best) {
            a = Some((slot, offset));
        }
        if slot >= threshold_b && b.is_none_or(|(best, _)| slot < best) {
            b = Some((slot, offset));
        }
    }

    let with_hash = |(slot, offset): (u64, usize)| {
        let mut hash = [0u8; 32];
        hash.copy_from_slice(&entries[offset + 8..offset + SLOT_HASH_ENTRY_LEN]);
        (slot, hash)
    };
    Ok(SlotHashesScan {
        oldest_slot,
        a: a.map(with_hash),
        b: b.map(with_hash),
    })
}

/// `random = sha256(slot_hash_a || slot_hash_b || pool || round.to_le_bytes())`,
/// where `round` is the round number the draw completes.
pub fn compute_random(
    slot_hash_a: &[u8; 32],
    slot_hash_b: &[u8; 32],
    pool: &Pubkey,
    round: u32,
) -> [u8; 32] {
    solana_sha256_hasher::hashv(&[
        slot_hash_a.as_ref(),
        slot_hash_b.as_ref(),
        pool.as_ref(),
        &round.to_le_bytes(),
    ])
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

    const GAP: u64 = LEADER_GAP_SLOTS;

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

    /// Every slot in `first..=last` produced a block, newest first.
    fn window(first: u64, last: u64) -> Vec<u8> {
        slot_hashes_data(&(first..=last).rev().collect::<Vec<_>>())
    }

    fn ready(a: u64, b: u64) -> DrawWindow {
        DrawWindow::Ready(DrawHashes {
            hash_slot_a: a,
            slot_hash_a: hash_for(a),
            hash_slot_b: b,
            slot_hash_b: hash_for(b),
        })
    }

    fn decide(data: &[u8], target_slot: u64, current_slot: u64) -> DrawWindow {
        draw_window(data, target_slot, current_slot).unwrap()
    }

    #[test]
    fn picks_a_at_the_target_and_b_one_leader_gap_later() {
        assert_eq!(GAP, 8);
        let data = window(90, 120);
        assert_eq!(decide(&data, 100, 121), ready(100, 108));
        assert_eq!(decide(&data, 105, 121), ready(105, 113));
        // The newest entry can be B.
        assert_eq!(decide(&data, 112, 121), ready(112, 120));
    }

    #[test]
    fn not_reached_until_the_slot_after_b_and_until_b_is_produced() {
        let data = window(90, 120);
        // The current slot must be past target + GAP, whatever the entries say.
        for current in [0, 100, 101, 107, 108] {
            assert_eq!(decide(&data, 100, current), DrawWindow::NotReached);
        }
        assert_eq!(decide(&data, 100, 109), ready(100, 108));
        // A is there, but no block at or after target + GAP yet.
        let data = window(95, 107);
        assert_eq!(decide(&data, 100, 109), DrawWindow::NotReached);
        assert_eq!(decide(&data, 100, 5_000), DrawWindow::NotReached);
        // Neither A nor B yet.
        assert_eq!(decide(&window(90, 99), 100, 109), DrawWindow::NotReached);
    }

    #[test]
    fn a_skipped_slot_moves_to_the_next_produced_block() {
        // Slots 100, 101 (the target) and 108, 109 (target + GAP) were skipped.
        let data = slot_hashes_data(&[112, 111, 110, 107, 106, 105, 104, 103, 102, 99]);
        assert_eq!(decide(&data, 100, 113), ready(102, 110));
    }

    #[test]
    fn a_and_b_are_the_same_block_only_after_eight_skipped_slots() {
        // Slots 100..=107 produced no block (two whole leader windows):
        // the first block after them is both A and B.
        let data = slot_hashes_data(&[110, 109, 108, 99, 98]);
        assert_eq!(decide(&data, 100, 111), ready(108, 108));
    }

    #[test]
    fn result_does_not_depend_on_entry_order() {
        let data = slot_hashes_data(&[104, 110, 102, 108, 106, 99, 112]);
        assert_eq!(decide(&data, 101, 113), ready(102, 110));
    }

    #[test]
    fn expired_exactly_when_the_oldest_entry_is_past_the_target() {
        assert_eq!(decide(&window(101, 600), 100, 601), DrawWindow::Expired);
        // The oldest entry equal to the target is still inside the window.
        assert_eq!(decide(&window(100, 600), 100, 601), ready(100, 108));
        // Expiry depends on A only: B is still in the window here.
        assert_eq!(decide(&window(105, 600), 100, 601), DrawWindow::Expired);
        // A skipped target whose next block is still in the window is not
        // expired: the oldest entry (99) predates the target.
        let data = slot_hashes_data(&[600, 300, 108, 103, 99]);
        assert_eq!(decide(&data, 100, 601), ready(103, 108));
    }

    #[test]
    fn the_slot_check_comes_first_for_draw_and_rearm_alike() {
        // Synthetic: on a real cluster the window cannot pass a target that
        // is only a few slots old. Both instructions still agree.
        let data = window(101, 105);
        assert_eq!(decide(&data, 100, 106), DrawWindow::NotReached);
        assert_eq!(decide(&data, 100, 108), DrawWindow::NotReached);
        assert_eq!(decide(&data, 100, 109), DrawWindow::Expired);
    }

    #[test]
    fn ignores_trailing_bytes_like_the_real_fixed_size_account() {
        let mut data = window(100, 120);
        data.resize(8 + 512 * SLOT_HASH_ENTRY_LEN, 0);
        assert_eq!(decide(&data, 109, 121), ready(109, 117));
    }

    #[test]
    fn full_512_entry_window() {
        // 10_000 (newest) down to 9_489 (oldest).
        let data = slot_hashes_data(&(0..512u64).map(|i| 10_000 - i).collect::<Vec<_>>());
        assert_eq!(decide(&data, 9_600, 10_001), ready(9_600, 9_608));
        assert_eq!(decide(&data, 9_489, 10_001), ready(9_489, 9_497));
        assert_eq!(decide(&data, 9_488, 10_001), DrawWindow::Expired);
        assert_eq!(decide(&data, 9_992, 10_001), ready(9_992, 10_000));
        // B would be slot 10_001, which has not been produced.
        assert_eq!(decide(&data, 9_993, 10_002), DrawWindow::NotReached);
    }

    #[test]
    fn rejects_malformed_data() {
        let invalid: anchor_lang::error::Error = LuckySaveError::InvalidSlotHashes.into();
        let check = |data: &[u8]| draw_window(data, 109, 200).unwrap_err();
        assert_eq!(check(&[]), invalid);
        assert_eq!(check(&[1, 2, 3]), invalid);
        // Empty list.
        assert_eq!(check(&0u64.to_le_bytes()), invalid);
        // Count claims more entries than the data holds.
        let mut data = window(109, 120);
        data[..8].copy_from_slice(&13u64.to_le_bytes());
        assert_eq!(check(&data), invalid);
        // Absurd count must not overflow.
        let mut data = window(109, 120);
        data[..8].copy_from_slice(&u64::MAX.to_le_bytes());
        assert_eq!(check(&data), invalid);
    }

    #[test]
    fn a_target_slot_at_the_end_of_u64_does_not_overflow() {
        assert_eq!(
            draw_window(&window(1, 3), u64::MAX - 3, u64::MAX).unwrap_err(),
            LuckySaveError::MathOverflow.into()
        );
    }

    #[test]
    fn compute_random_matches_known_answer() {
        // Independently computed with Python's hashlib (and Node's crypto):
        // sha256(bytes(range(32)) + bytes(range(32, 64)) + bytes(range(64, 96))
        //        + (1).to_bytes(4, "little"))
        let slot_hash_a: [u8; 32] = core::array::from_fn(|i| i as u8);
        let slot_hash_b: [u8; 32] = core::array::from_fn(|i| (i + 32) as u8);
        let pool = Pubkey::new_from_array(core::array::from_fn(|i| (i + 64) as u8));
        let random = compute_random(&slot_hash_a, &slot_hash_b, &pool, 1);
        assert_eq!(
            hex(&random),
            "12f1401e41337aa30e868a34594e59e62ecf2424e6bab540cad9374616bd3c4e"
        );
        assert_eq!(compute_ticket(&random, 7_500_000), Some(1_916_914));
        // The round is part of the preimage.
        assert_eq!(
            hex(&compute_random(&slot_hash_a, &slot_hash_b, &pool, 2)),
            "23b1b599c050c6b6cefc5bfc1656d9adedcc82d447708a5190d3ff61d9175dbc"
        );
        // So is the order of the two hashes: A comes first.
        assert_eq!(
            hex(&compute_random(&slot_hash_b, &slot_hash_a, &pool, 1)),
            "1bf7e2a7b4dfd8f743975776db49ffb1032a580c67059749865dc022acc63a2a"
        );
    }

    #[test]
    fn compute_random_matches_sha2_crate() {
        use sha2::{Digest, Sha256};
        let (slot_hash_a, slot_hash_b) = ([0x5Au8; 32], [0xA5u8; 32]);
        let pool = Pubkey::new_from_array([0xC3; 32]);
        let mut hasher = Sha256::new();
        hasher.update(slot_hash_a);
        hasher.update(slot_hash_b);
        hasher.update(pool.as_ref());
        hasher.update(7u32.to_le_bytes());
        let expected: [u8; 32] = hasher.finalize().into();
        assert_eq!(
            compute_random(&slot_hash_a, &slot_hash_b, &pool, 7),
            expected
        );
    }

    #[test]
    fn each_hash_changes_the_random_number() {
        // Neither block's hash alone fixes the result.
        let pool = Pubkey::new_from_array([0xC3; 32]);
        let base = compute_random(&[1; 32], &[2; 32], &pool, 1);
        assert_ne!(compute_random(&[9; 32], &[2; 32], &pool, 1), base);
        assert_ne!(compute_random(&[1; 32], &[9; 32], &pool, 1), base);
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
