//! Fair Grants: the FairDraw account and its pure draw logic, shared by the
//! on-chain instructions and native tests.
//!
//! A sponsor posts N grants of X USDC (or $0 allocations, such as school
//! seats), people apply for free, and the recipients are picked by a draw
//! anyone can re-check. The applicant list is locked (hashed) before any
//! random number exists, and the randomness comes from two later leader
//! windows, read from SlotHashes exactly like Save & Win
//! (`randomness::draw_window`).
//!
//! The app's verifier must reproduce exactly these steps:
//! 1. `list_hash = sha256(wallet_0 || wallet_1 || ... || wallet_{n-1})`: the
//!    locked applicant wallets (32 bytes each), in list order.
//! 2. `random = sha256(slot_hash_a || slot_hash_b || fair_draw || list_hash)`:
//!    a 128-byte preimage, hash A first.
//! 3. `k = min(winners_wanted, n)` distinct picks by a partial Fisher-Yates
//!    shuffle of `perm = [0, 1, ..., n-1]`: for `i` in `0..k`,
//!    `r_i = u64_le(sha256(random || u32_le(i))[0..8])`,
//!    `j = i + r_i % (n - i)`, swap `perm[i]` and `perm[j]`; recipient `i`
//!    is applicant `perm[i]`. `winners_wanted` is the stored value: the lock
//!    lowers it to the grants the vault can pay (see `FairDraw::lock_winners`).

use anchor_lang::prelude::*;

use crate::{
    constants::{
        MAX_CRITERIA_LEN, MAX_FAIR_ENTRANTS, MAX_FAIR_REMOVED, MAX_FAIR_WINNERS, MAX_NAME_LEN,
    },
    error::LuckySaveError,
    state::validate_name,
};

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum FairStatus {
    /// Taking applications until `closes_at`. The organizer may remove
    /// applicants until `closes_at` too; after it the list can only be locked.
    Open,
    /// The applicant list is locked (`list_hash`) and `target_slot` is set:
    /// waiting for the two slot hashes.
    Committed,
    /// The recipients are picked (`winners`); payments can be made.
    Revealed,
    /// Leftover funds went back to the organizer.
    Closed,
}

/// One applicant.
#[derive(
    AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, Default, InitSpace,
)]
pub struct FairEntrant {
    pub wallet: Pubkey,
    /// `FAIR_VIA_SELF` (0): the wallet signed itself. `FAIR_VIA_RELAYER` (1):
    /// the draw's relayer entered it for a verified Google sign-in.
    pub via: u8,
}

/// PDA `["fair", organizer, draw_id.to_le_bytes()]`. A grant draw: its
/// applicants, the locked list's hash, the draw inputs and the recipients.
/// Its vault is ATA(fair draw PDA, mint). The account is never closed, so
/// anyone can re-verify the draw later.
///
/// Fixed-size fields come first, so each keeps a fixed offset, usable in
/// `memcmp` filters (counting the 8-byte discriminator): `organizer` at byte
/// 8, `draw_id` 40, `relayer` 48, `mint` 80, `vault` 112, `status` 145 (one
/// byte: 0 Open, 1 Committed, 2 Revealed, 3 Closed), `rearms` 339. The
/// variable-length fields come last, from `name` at 341.
#[account]
#[derive(InitSpace)]
pub struct FairDraw {
    /// The sponsor who posted the draw: may remove applicants before the
    /// deadline, and close the draw.
    pub organizer: Pubkey,
    pub draw_id: u64,
    /// Server key: co-signs every entry (after its rate limit), and may
    /// enter applicants for verified Google sign-ins on its own.
    pub relayer: Pubkey,
    pub mint: Pubkey,
    /// ATA(fair draw PDA, mint): the grant vault.
    pub vault: Pubkey,
    pub bump: u8,
    pub status: FairStatus,
    /// USDC base units paid to each recipient; 0 = allocation only (school
    /// seats, housing units, turn order): nothing is funded or paid.
    pub amount_per_winner: u64,
    /// `1..=MAX_FAIR_WINNERS` at creation. The lock lowers it to the number
    /// of grants the vault can pay, if that is fewer (possibly 0), so after
    /// the lock it is the number of grants on offer. The draw picks
    /// `min(winners_wanted, applicants)`.
    pub winners_wanted: u8,
    /// Unix seconds. Applications and removals are accepted while
    /// `now < closes_at`; the list can be locked at or after it, and from
    /// then on it cannot change.
    pub closes_at: i64,
    pub created_at: i64,
    /// When the list was locked (0 before).
    pub committed_at: i64,
    /// When the recipients were picked (0 before).
    pub revealed_at: i64,
    /// sha256 of the locked applicant wallets, in list order (zero before the lock).
    pub list_hash: [u8; 32],
    /// Set by `commit_fair_draw` (and `rearm_fair_draw`).
    pub target_slot: u64,
    /// Slot of hash A: the first block at or after `target_slot`.
    pub hash_slot_a: u64,
    pub slot_hash_a: [u8; 32],
    /// Slot of hash B: the first block at or after
    /// `target_slot + LEADER_GAP_SLOTS`, normally from another leader than A.
    pub hash_slot_b: u64,
    pub slot_hash_b: [u8; 32],
    /// `sha256(slot_hash_a || slot_hash_b || fair_draw || list_hash)`.
    pub random: [u8; 32],
    /// How many times `rearm_fair_draw` set a new target slot (0 normally;
    /// saturates at `u16::MAX`). A re-arm follows a reveal nobody sent in
    /// time, so a high count is worth a look in the verify panel.
    pub rearms: u16,
    /// Display name: trimmed, 1 to `MAX_NAME_LEN` bytes of UTF-8. Not unique
    /// and not verified.
    #[max_len(MAX_NAME_LEN)]
    pub name: String,
    /// Eligibility criteria, published up front: trimmed, at most
    /// `MAX_CRITERIA_LEN` bytes of UTF-8.
    #[max_len(MAX_CRITERIA_LEN)]
    pub criteria: String,
    /// The applicants, in entry order. Locked by `commit_fair_draw`.
    #[max_len(MAX_FAIR_ENTRANTS)]
    pub entrants: Vec<FairEntrant>,
    /// The recipients: indexes into `entrants`, in pick order.
    #[max_len(MAX_FAIR_WINNERS)]
    pub winners: Vec<u16>,
    /// `paid[i]`: recipient `winners[i]` has been paid. Always false in an
    /// allocation-only draw.
    #[max_len(MAX_FAIR_WINNERS)]
    pub paid: Vec<bool>,
    /// The first `MAX_FAIR_REMOVED` wallets the organizer removed: they
    /// cannot apply again. Later removals are not remembered. Every removal,
    /// with its reason hash, is also an `EntrantRemoved` event.
    #[max_len(MAX_FAIR_REMOVED)]
    pub removed: Vec<Pubkey>,
}

// `create_fair_draw` allocates the account in one instruction, which can
// allocate at most 10,240 bytes (MAX_PERMITTED_DATA_INCREASE). 8,857 today.
const _: () = assert!(8 + FairDraw::INIT_SPACE <= 10_240);

impl FairDraw {
    pub fn entrant_index(&self, wallet: &Pubkey) -> Option<usize> {
        self.entrants.iter().position(|e| e.wallet == *wallet)
    }

    /// How many recipients the draw picks: `min(winners_wanted, applicants)`.
    pub fn winners_to_pick(&self) -> usize {
        usize::from(self.winners_wanted).min(self.entrants.len())
    }

    /// `winners_wanted` as the lock fixes it: for a paid draw, at most the
    /// number of grants `vault_balance` can pay (possibly 0). An allocation
    /// (`amount_per_winner == 0`) keeps it.
    pub fn lock_winners(&self, vault_balance: u64) -> u8 {
        match vault_balance.checked_div(self.amount_per_winner) {
            Some(affordable) => self
                .winners_wanted
                .min(u8::try_from(affordable).unwrap_or(u8::MAX)),
            None => self.winners_wanted,
        }
    }

    /// The USDC the vault must hold to pay every recipient.
    pub fn required_funding(&self) -> Result<u64> {
        let picks =
            u64::try_from(self.winners_to_pick()).map_err(|_| LuckySaveError::MathOverflow)?;
        Ok(self
            .amount_per_winner
            .checked_mul(picks)
            .ok_or(LuckySaveError::MathOverflow)?)
    }

    /// The wallet of the recipient at `winner_index` (pick order), if any.
    pub fn recipient(&self, winner_index: usize) -> Option<Pubkey> {
        let entrant = usize::from(*self.winners.get(winner_index)?);
        self.entrants.get(entrant).map(|e| e.wallet)
    }

    pub fn all_paid(&self) -> bool {
        self.paid.iter().all(|paid| *paid)
    }
}

/// The grant name to store: trimmed, 1 to `MAX_NAME_LEN` bytes (the same rule
/// as a circle name). Otherwise `InvalidFairName`.
pub fn validate_fair_name(name: &str) -> Result<String> {
    validate_name(name).map_err(|_| LuckySaveError::InvalidFairName.into())
}

/// The criteria to store: trimmed, at most `MAX_CRITERIA_LEN` bytes (may be
/// empty). Otherwise `InvalidCriteria`.
pub fn validate_criteria(criteria: &str) -> Result<String> {
    let criteria = criteria.trim();
    require!(
        criteria.len() <= usize::from(MAX_CRITERIA_LEN),
        LuckySaveError::InvalidCriteria
    );
    Ok(criteria.to_string())
}

/// `list_hash = sha256(wallet_0 || ... || wallet_{n-1})`.
pub fn compute_list_hash(entrants: &[FairEntrant]) -> [u8; 32] {
    let wallets: Vec<&[u8]> = entrants.iter().map(|e| e.wallet.as_ref()).collect();
    solana_sha256_hasher::hashv(&wallets).to_bytes()
}

/// `random = sha256(slot_hash_a || slot_hash_b || fair_draw || list_hash)`.
pub fn compute_fair_random(
    slot_hash_a: &[u8; 32],
    slot_hash_b: &[u8; 32],
    fair_draw: &Pubkey,
    list_hash: &[u8; 32],
) -> [u8; 32] {
    solana_sha256_hasher::hashv(&[
        slot_hash_a.as_ref(),
        slot_hash_b.as_ref(),
        fair_draw.as_ref(),
        list_hash.as_ref(),
    ])
    .to_bytes()
}

/// `r_i = u64_le(sha256(random || u32_le(i))[0..8])`: the number behind pick `i`.
pub fn pick_value(random: &[u8; 32], i: u32) -> u64 {
    let hash = solana_sha256_hasher::hashv(&[random.as_ref(), &i.to_le_bytes()]).to_bytes();
    u64::from_le_bytes(hash[..8].try_into().unwrap())
}

/// Picks `min(winners_wanted, entrants)` distinct applicant indexes by a
/// partial Fisher-Yates shuffle of `0..entrants`, driven by `random` (see the
/// module docs). The modulo bias is below `entrants / 2^64`.
pub fn pick_winners(random: &[u8; 32], entrants: usize, winners_wanted: usize) -> Result<Vec<u16>> {
    let n = u16::try_from(entrants).map_err(|_| LuckySaveError::MathOverflow)?;
    let k = winners_wanted.min(entrants);
    let mut perm: Vec<u16> = (0..n).collect();
    let mut winners = Vec::with_capacity(k);
    for i in 0..k {
        let remaining = u64::try_from(entrants - i).map_err(|_| LuckySaveError::MathOverflow)?;
        let step = u32::try_from(i).map_err(|_| LuckySaveError::MathOverflow)?;
        let offset = pick_value(random, step) % remaining;
        let j = i + usize::try_from(offset).map_err(|_| LuckySaveError::MathOverflow)?;
        perm.swap(i, j);
        winners.push(perm[i]);
    }
    Ok(winners)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    fn sha256(parts: &[&[u8]]) -> [u8; 32] {
        let mut hasher = Sha256::new();
        for part in parts {
            hasher.update(part);
        }
        hasher.finalize().into()
    }

    /// The spec's algorithm, written independently of the program's helpers.
    fn reference_picks(random: &[u8; 32], n: usize, wanted: usize) -> Vec<u16> {
        let mut perm: Vec<u16> = (0..n as u16).collect();
        (0..wanted.min(n))
            .map(|i| {
                let h = sha256(&[random, &(i as u32).to_le_bytes()]);
                let r = u64::from_le_bytes(h[..8].try_into().unwrap());
                let j = i + (r % (n - i) as u64) as usize;
                perm.swap(i, j);
                perm[i]
            })
            .collect()
    }

    fn entrant(i: u8) -> FairEntrant {
        FairEntrant {
            wallet: Pubkey::new_from_array([i; 32]),
            via: i % 2,
        }
    }

    #[test]
    fn list_hash_is_sha256_of_the_wallets_in_order() {
        let list: Vec<FairEntrant> = (1..=3).map(entrant).collect();
        let expected = sha256(&[&[1u8; 32], &[2u8; 32], &[3u8; 32]]);
        assert_eq!(compute_list_hash(&list), expected);
        // `via` is not part of the hash; the order is.
        let mut relabelled = list.clone();
        relabelled[0].via = 1;
        assert_eq!(compute_list_hash(&relabelled), expected);
        let reversed: Vec<FairEntrant> = list.iter().rev().copied().collect();
        assert_ne!(compute_list_hash(&reversed), expected);
        // One more applicant changes it.
        let mut longer = list.clone();
        longer.push(entrant(4));
        assert_ne!(compute_list_hash(&longer), expected);
    }

    #[test]
    fn fair_random_and_pick_values_match_known_answers() {
        // Independently computed with Python's hashlib:
        // a = bytes(range(32)); b = bytes(range(32, 64)); key = bytes(range(64, 96))
        // lh = bytes(range(96, 128)); random = sha256(a + b + key + lh)
        let slot_hash_a: [u8; 32] = core::array::from_fn(|i| i as u8);
        let slot_hash_b: [u8; 32] = core::array::from_fn(|i| (i + 32) as u8);
        let key = Pubkey::new_from_array(core::array::from_fn(|i| (i + 64) as u8));
        let list_hash: [u8; 32] = core::array::from_fn(|i| (i + 96) as u8);
        let random = compute_fair_random(&slot_hash_a, &slot_hash_b, &key, &list_hash);
        assert_eq!(
            random,
            sha256(&[&slot_hash_a, &slot_hash_b, key.as_ref(), &list_hash])
        );
        assert_eq!(
            hex(&random),
            "471fb943aa23c511f6f72f8d1652d9c880cfa392ad80503120547703e56a2be5"
        );
        // r_0 = u64_le(sha256(random || u32_le(0))[0..8]), also from hashlib.
        assert_eq!(pick_value(&random, 0), 5_308_489_581_662_170_294);
        let h0 = sha256(&[&random, &0u32.to_le_bytes()]);
        assert_eq!(
            pick_value(&random, 0),
            u64::from_le_bytes(h0[..8].try_into().unwrap())
        );
        // Hash A comes first, and the list hash is part of the preimage.
        assert_ne!(
            compute_fair_random(&slot_hash_b, &slot_hash_a, &key, &list_hash),
            random
        );
        assert_ne!(
            compute_fair_random(&slot_hash_a, &slot_hash_b, &key, &[0; 32]),
            random
        );
    }

    #[test]
    fn picks_are_distinct_in_range_and_match_the_reference() {
        for n in 1..=40usize {
            for wanted in [1usize, 2, 3, 7, 20] {
                let random = sha256(&[b"fair picks", &(n as u32).to_le_bytes(), &[wanted as u8]]);
                let picks = pick_winners(&random, n, wanted).unwrap();
                assert_eq!(picks.len(), wanted.min(n));
                assert_eq!(
                    picks,
                    reference_picks(&random, n, wanted),
                    "n {n} k {wanted}"
                );
                let mut sorted = picks.clone();
                sorted.sort_unstable();
                sorted.dedup();
                assert_eq!(sorted.len(), picks.len(), "picks must be distinct");
                assert!(picks.iter().all(|p| usize::from(*p) < n));
            }
        }
        // The full 200 x 20 case.
        let random = [0xAB; 32];
        let picks = pick_winners(&random, 200, 20).unwrap();
        assert_eq!(picks, reference_picks(&random, 200, 20));
        // A longer prefix extends a shorter one: pick i never depends on k.
        assert_eq!(pick_winners(&random, 200, 5).unwrap(), picks[..5]);
        // Everyone is picked when there are no more applicants than grants.
        let mut all = pick_winners(&random, 12, 20).unwrap();
        all.sort_unstable();
        assert_eq!(all, (0..12).collect::<Vec<u16>>());
        assert!(pick_winners(&random, 0, 3).unwrap().is_empty());
    }

    #[test]
    fn every_applicant_has_the_same_chance() {
        // 3 picks among 6 applicants, over many random numbers: each applicant
        // should be picked about half the time, and first about a sixth.
        let (n, k, rounds) = (6usize, 3usize, 6_000u32);
        let mut picked = [0u32; 6];
        let mut first = [0u32; 6];
        for round in 0..rounds {
            let random = sha256(&[b"uniformity", &round.to_le_bytes()]);
            let picks = pick_winners(&random, n, k).unwrap();
            first[usize::from(picks[0])] += 1;
            for p in picks {
                picked[usize::from(p)] += 1;
            }
        }
        for count in picked {
            assert!((2_800..=3_200).contains(&count), "picked {picked:?}");
        }
        for count in first {
            assert!((850..=1_150).contains(&count), "first {first:?}");
        }
    }

    #[test]
    fn validates_name_and_criteria() {
        assert_eq!(
            validate_fair_name("  Study grants ").unwrap(),
            "Study grants"
        );
        let invalid_name: anchor_lang::error::Error = LuckySaveError::InvalidFairName.into();
        for bad in ["", "  ", &"x".repeat(33)] {
            assert_eq!(validate_fair_name(bad).unwrap_err(), invalid_name);
        }
        assert_eq!(
            validate_criteria("  Students in Addis \n").unwrap(),
            "Students in Addis"
        );
        assert_eq!(validate_criteria("").unwrap(), "");
        assert_eq!(validate_criteria(&"c".repeat(200)).unwrap().len(), 200);
        assert_eq!(validate_criteria(&"\u{e9}".repeat(100)).unwrap().len(), 200);
        let invalid: anchor_lang::error::Error = LuckySaveError::InvalidCriteria.into();
        assert_eq!(validate_criteria(&"c".repeat(201)).unwrap_err(), invalid);
        assert_eq!(
            validate_criteria(&"\u{e9}".repeat(101)).unwrap_err(),
            invalid
        );
    }

    #[test]
    fn the_account_is_8857_bytes() {
        // The compile-time assertion above keeps it within 10,240 bytes.
        let space = 8 + FairDraw::INIT_SPACE;
        assert_eq!(space, 8_857);
    }

    fn draw(amount_per_winner: u64, winners_wanted: u8, applicants: u8) -> FairDraw {
        FairDraw {
            organizer: Pubkey::default(),
            draw_id: 1,
            relayer: Pubkey::default(),
            mint: Pubkey::default(),
            vault: Pubkey::default(),
            bump: 255,
            status: FairStatus::Open,
            amount_per_winner,
            winners_wanted,
            closes_at: 0,
            created_at: 0,
            committed_at: 0,
            revealed_at: 0,
            list_hash: [0; 32],
            target_slot: 0,
            hash_slot_a: 0,
            slot_hash_a: [0; 32],
            hash_slot_b: 0,
            slot_hash_b: [0; 32],
            random: [0; 32],
            rearms: 0,
            name: "x".to_string(),
            criteria: String::new(),
            entrants: (1..=applicants).map(entrant).collect(),
            winners: Vec::new(),
            paid: Vec::new(),
            removed: Vec::new(),
        }
    }

    #[test]
    fn the_lock_keeps_only_the_grants_the_vault_can_pay() {
        // 3 grants of 50: fully funded, over-funded, short, and empty.
        let grants = draw(50, 3, 12);
        assert_eq!(grants.lock_winners(150), 3);
        assert_eq!(grants.lock_winners(10_000), 3);
        assert_eq!(grants.lock_winners(149), 2);
        assert_eq!(grants.lock_winners(100), 2);
        assert_eq!(grants.lock_winners(50), 1);
        assert_eq!(grants.lock_winners(49), 0);
        assert_eq!(grants.lock_winners(0), 0);
        // A balance worth more than 255 grants does not wrap around.
        let many = draw(1, 20, 200);
        assert_eq!(many.lock_winners(u64::MAX), 20);
        assert_eq!(many.lock_winners(256), 20);
        assert_eq!(many.lock_winners(7), 7);
        // An allocation needs no money.
        let seats = draw(0, 4, 9);
        assert_eq!(seats.lock_winners(0), 4);
        assert_eq!(seats.lock_winners(1_000), 4);
        // The vault is checked against what the picks will cost.
        let mut locked = draw(50, 3, 2);
        assert_eq!(locked.required_funding().unwrap(), 100);
        locked.winners_wanted = locked.lock_winners(60);
        assert_eq!((locked.winners_wanted, locked.winners_to_pick()), (1, 1));
        assert_eq!(locked.required_funding().unwrap(), 50);
        locked.winners_wanted = locked.lock_winners(0);
        assert_eq!(locked.winners_to_pick(), 0);
        assert_eq!(locked.required_funding().unwrap(), 0);
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }
}
