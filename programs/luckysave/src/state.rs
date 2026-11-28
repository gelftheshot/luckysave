use anchor_lang::prelude::*;

use crate::{
    constants::{
        MAX_DRAW_INTERVAL_SECS, MAX_NAME_LEN, MAX_SAVERS, MIN_DEPOSIT, MIN_DRAW_INTERVAL_SECS,
    },
    error::LuckySaveError,
};

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum PoolStatus {
    Open,
    Drawing,
}

#[derive(
    AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, Default, InitSpace,
)]
pub struct Saver {
    pub owner: Pubkey,
    /// Everything this saver can withdraw: deposits plus compounded prizes.
    /// Always 0 (the entry is then removed) or at least `MIN_DEPOSIT`.
    pub balance: u64,
    pub total_won: u64,
    /// The part of `balance` deposited or credited since the last completed
    /// draw (always 0 before the first draw). It does not count in the next
    /// draw; every draw resets it to 0. Withdrawals take fresh money first.
    pub fresh: u64,
    /// True when `credit_deposit` or `sweep_deposit` created this entry (a
    /// Pollar saver, whose wallet cannot sign program instructions): the
    /// relayer may withdraw for it. A deposit signed by the owner clears it.
    /// Wallet savers can only be withdrawn by their owner.
    pub managed: bool,
}

impl Saver {
    /// This saver's weight in the next draw: money held since the last draw.
    pub fn draw_weight(&self) -> u64 {
        self.balance.saturating_sub(self.fresh)
    }
}

/// One saver as the draw saw it. `balance` is the saver's draw weight
/// (`Saver::draw_weight`: balance minus fresh money), the number of tickets the
/// verifier walks; it sums to `snapshot_total`.
#[derive(
    AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, Default, InitSpace,
)]
pub struct SaverSnapshot {
    pub owner: Pubkey,
    pub balance: u64,
}

/// PDA `["pool", pool_id.to_le_bytes()]`. A prize circle: anyone can create
/// one with an unused `pool_id`, and every circle has its own vault, savers,
/// prize pot and draws.
///
/// Vault invariant: `vault.amount >= total_principal + prize_pot`.
///
/// Fixed-size fields come first, so each keeps a fixed offset (usable in
/// `memcmp` filters); the variable-length `name` and `savers` come last.
#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub pool_id: u64,
    /// Admin: may call `update_settings` and `sweep_unallocated` only.
    pub authority: Pubkey,
    /// Server key: may `credit_deposit`, and `withdraw` for managed savers.
    pub relayer: Pubkey,
    pub mint: Pubkey,
    /// ATA(pool PDA, mint).
    pub vault: Pubkey,
    pub bump: u8,
    /// Sum of all saver balances (deposits plus compounded prizes).
    pub total_principal: u64,
    /// Prize funds not yet awarded.
    pub prize_pot: u64,
    pub draw_interval_secs: i64,
    /// Unix seconds; `start_draw` is allowed at or after this time.
    pub next_draw_at: i64,
    pub status: PoolStatus,
    /// Set by `start_draw` (and `rearm_draw`).
    pub target_slot: u64,
    /// Sum of the savers' draw weights, frozen at `start_draw`.
    pub snapshot_total: u64,
    /// Number of completed draws.
    pub round: u32,
    pub last_winner: Pubkey,
    pub last_prize: u64,
    /// The wallet that created the circle: `authority` at creation.
    pub creator: Pubkey,
    /// The circle's display name, chosen by its creator: trimmed, 1 to
    /// `MAX_NAME_LEN` bytes of UTF-8. Not unique and not verified, so a
    /// circle is identified by its address (or `pool_id`), never by its name.
    #[max_len(MAX_NAME_LEN)]
    pub name: String,
    #[max_len(MAX_SAVERS)]
    pub savers: Vec<Saver>,
}

impl Pool {
    pub fn saver_index(&self, owner: &Pubkey) -> Option<usize> {
        self.savers.iter().position(|s| s.owner == *owner)
    }

    /// Adds `amount` to `owner`'s balance, creating the saver entry if needed.
    ///
    /// `owner_signed`: true for `deposit` (the owner's wallet signed), false for
    /// `credit_deposit` (the relayer credited a payment) and `sweep_deposit`
    /// (anyone swept the owner's deposit box). A new entry created without the
    /// owner's signature is `managed`; a deposit signed by the owner clears
    /// `managed`, and other credits leave it as it is.
    /// After the first draw the amount is also `fresh`: it starts counting in
    /// draws only once a draw has completed.
    pub fn credit_saver(&mut self, owner: Pubkey, amount: u64, owner_signed: bool) -> Result<()> {
        // Before the first draw there is no earlier draw to hold money through,
        // so every deposit counts in draw 1.
        let fresh = if self.round == 0 { 0 } else { amount };
        match self.saver_index(&owner) {
            Some(i) => {
                let saver = &mut self.savers[i];
                saver.balance = saver
                    .balance
                    .checked_add(amount)
                    .ok_or(LuckySaveError::MathOverflow)?;
                saver.fresh = saver
                    .fresh
                    .checked_add(fresh)
                    .ok_or(LuckySaveError::MathOverflow)?;
                if owner_signed {
                    saver.managed = false;
                }
            }
            None => {
                require!(
                    self.savers.len() < MAX_SAVERS as usize,
                    LuckySaveError::PoolFull
                );
                self.savers.push(Saver {
                    owner,
                    balance: amount,
                    total_won: 0,
                    fresh,
                    managed: !owner_signed,
                });
            }
        }
        self.total_principal = self
            .total_principal
            .checked_add(amount)
            .ok_or(LuckySaveError::MathOverflow)?;
        Ok(())
    }

    /// Subtracts `amount` from the saver at `index`, removing the entry when it
    /// reaches 0. The rest must be 0 or at least `MIN_DEPOSIT`, so nobody can
    /// hold a slot with dust. Fresh money is withdrawn first.
    pub fn debit_saver(&mut self, index: usize, amount: u64) -> Result<()> {
        let saver = self
            .savers
            .get_mut(index)
            .ok_or(LuckySaveError::SaverNotFound)?;
        let remaining = saver
            .balance
            .checked_sub(amount)
            .ok_or(LuckySaveError::InsufficientBalance)?;
        require!(
            remaining == 0 || remaining >= MIN_DEPOSIT,
            LuckySaveError::RemainderTooSmall
        );
        saver.balance = remaining;
        saver.fresh = saver.fresh.saturating_sub(amount);
        self.total_principal = self
            .total_principal
            .checked_sub(amount)
            .ok_or(LuckySaveError::MathOverflow)?;
        if remaining == 0 {
            self.savers.swap_remove(index);
        }
        Ok(())
    }

    /// Every saver's draw weight, in vault order.
    pub fn draw_weights(&self) -> Vec<u64> {
        self.savers.iter().map(Saver::draw_weight).collect()
    }

    /// Sum of the draw weights: `snapshot_total` for the next draw.
    pub fn total_draw_weight(&self) -> Result<u64> {
        self.savers.iter().try_fold(0u64, |sum, s| {
            sum.checked_add(s.draw_weight())
                .ok_or_else(|| error!(LuckySaveError::MathOverflow))
        })
    }

    /// Makes all current savings count from the next draw on.
    pub fn clear_fresh(&mut self) {
        for saver in self.savers.iter_mut() {
            saver.fresh = 0;
        }
    }
}

/// `draw_interval_secs` must be within `MIN_DRAW_INTERVAL_SECS..=MAX_DRAW_INTERVAL_SECS`.
/// A zero or negative interval would let anyone restart a draw in the same
/// transaction that finished one; a huge one would overflow `next_draw_at`.
pub fn validate_draw_interval(draw_interval_secs: i64) -> Result<()> {
    require!(
        (MIN_DRAW_INTERVAL_SECS..=MAX_DRAW_INTERVAL_SECS).contains(&draw_interval_secs),
        LuckySaveError::InvalidDrawInterval
    );
    Ok(())
}

/// Returns the circle name to store: `name` without the whitespace at both
/// ends (Unicode `White_Space`, as `str::trim`), which must then be 1 to
/// `MAX_NAME_LEN` bytes of UTF-8. Otherwise `InvalidName`.
pub fn validate_name(name: &str) -> Result<String> {
    let name = name.trim();
    require!(
        !name.is_empty() && name.len() <= usize::from(MAX_NAME_LEN),
        LuckySaveError::InvalidName
    );
    Ok(name.to_string())
}

/// PDA `["receipt", pool, payment_id]`. Its existence marks the payment as credited.
#[account]
#[derive(InitSpace)]
pub struct CreditReceipt {
    pub pool: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
    /// sha256(payment transaction signature bytes), set by the server.
    pub payment_id: [u8; 32],
    pub credited_at: i64,
}

/// PDA `["draw", pool, round.to_le_bytes()]`: everything needed to re-verify a
/// draw. `random = sha256(slot_hash_a || slot_hash_b || pool || u32_le(round))`.
#[account]
#[derive(InitSpace)]
pub struct DrawRecord {
    pub pool: Pubkey,
    pub round: u32,
    pub target_slot: u64,
    /// Slot of hash A: the first block at or after `target_slot`.
    pub hash_slot_a: u64,
    pub slot_hash_a: [u8; 32],
    /// Slot of hash B: the first block at or after
    /// `target_slot + LEADER_GAP_SLOTS`, normally from another leader than A.
    pub hash_slot_b: u64,
    pub slot_hash_b: [u8; 32],
    pub random: [u8; 32],
    pub snapshot_total: u64,
    pub ticket: u64,
    pub winner_index: u16,
    pub winner: Pubkey,
    pub prize: u64,
    pub drawn_at: i64,
    /// Every saver at freeze time, in vault order, with their draw weight
    /// (balance minus fresh money, before the prize was added). The weights
    /// sum to `snapshot_total`; `winner_index` indexes this list.
    #[max_len(MAX_SAVERS)]
    pub savers: Vec<SaverSnapshot>,
}

#[cfg(test)]
mod tests {
    use super::*;

    // "\u{e9}" is a 2-byte letter (é), "\u{1f389}" a 4-byte emoji.

    #[test]
    fn validate_name_trims_and_accepts_1_to_32_bytes() {
        assert_eq!(validate_name("Family Circle").unwrap(), "Family Circle");
        // Whitespace at both ends is dropped (tabs, newlines and no-break
        // spaces too); inner spaces stay.
        assert_eq!(
            validate_name(" \t Book  Club \n\u{a0}").unwrap(),
            "Book  Club"
        );
        assert_eq!(validate_name("a").unwrap(), "a");
        let longest = "x".repeat(32);
        assert_eq!(validate_name(&longest).unwrap(), longest);
        // Only the trimmed name must fit.
        assert_eq!(validate_name(&format!("   {longest}\t ")).unwrap(), longest);
        // The limit counts bytes: 16 two-byte letters or 8 emoji fit.
        assert_eq!(validate_name(&"\u{e9}".repeat(16)).unwrap().len(), 32);
        assert_eq!(validate_name(&"\u{1f389}".repeat(8)).unwrap().len(), 32);
    }

    #[test]
    fn validate_name_rejects_empty_and_too_long_names() {
        let invalid: anchor_lang::error::Error = LuckySaveError::InvalidName.into();
        for empty in ["", " ", "\t\n \u{3000}"] {
            assert_eq!(validate_name(empty).unwrap_err(), invalid, "{empty:?}");
        }
        for long in [
            "x".repeat(33),
            "\u{e9}".repeat(17),
            "\u{1f389}".repeat(9),
            "y".repeat(500),
        ] {
            assert_eq!(validate_name(&long).unwrap_err(), invalid, "{long:?}");
        }
    }
}
