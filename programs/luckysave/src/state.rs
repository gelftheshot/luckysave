use anchor_lang::prelude::*;

use crate::{
    constants::{MAX_DRAW_INTERVAL_SECS, MAX_SAVERS, MIN_DEPOSIT, MIN_DRAW_INTERVAL_SECS},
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
    /// True when `credit_deposit` created this entry (a Pollar saver, whose
    /// wallet cannot sign program instructions): the relayer may withdraw for
    /// it. A deposit signed by the owner clears it. Wallet savers can only be
    /// withdrawn by their owner.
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

/// PDA `["pool", pool_id.to_le_bytes()]`.
///
/// Vault invariant: `vault.amount >= total_principal + prize_pot`.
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
    /// `credit_deposit` (the relayer credited a payment). A new entry created by
    /// a credit is `managed`; a deposit signed by the owner clears `managed`.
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

/// PDA `["draw", pool, round.to_le_bytes()]`: everything needed to re-verify a draw.
#[account]
#[derive(InitSpace)]
pub struct DrawRecord {
    pub pool: Pubkey,
    pub round: u32,
    pub target_slot: u64,
    /// The slot whose hash was used.
    pub hash_slot: u64,
    pub slot_hash: [u8; 32],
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
