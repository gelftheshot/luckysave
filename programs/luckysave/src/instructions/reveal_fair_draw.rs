use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::FairDrawRevealed,
    fair::{compute_fair_random, pick_winners, FairDraw, FairStatus},
    randomness::{draw_window, DrawWindow},
};

/// Permissionless. Picks the recipients from two slot hashes: the first blocks
/// at or after `target_slot` and `target_slot + LEADER_GAP_SLOTS`, read from
/// the SlotHashes sysvar exactly like Save & Win's `draw`.
#[derive(Accounts)]
pub struct RevealFairDraw<'info> {
    #[account(
        mut,
        seeds = [FAIR_SEED, fair_draw.organizer.as_ref(), fair_draw.draw_id.to_le_bytes().as_ref()],
        bump = fair_draw.bump,
    )]
    pub fair_draw: Box<Account<'info, FairDraw>>,

    /// CHECK: Address-constrained to the SlotHashes sysvar. Its raw data is
    /// parsed by `draw_window` (too large to deserialize as a whole).
    #[account(address = SLOT_HASHES_SYSVAR_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
}

pub fn handle_reveal_fair_draw(ctx: Context<RevealFairDraw>) -> Result<()> {
    let clock = Clock::get()?;
    let fair_draw = ctx.accounts.fair_draw.key();
    let fair = &mut ctx.accounts.fair_draw;

    require!(
        fair.status == FairStatus::Committed,
        LuckySaveError::FairNotCommitted
    );

    // The same decision as Save & Win: `rearm_fair_draw` runs exactly when
    // this fails with RevealExpired.
    let hashes = {
        let data = ctx.accounts.slot_hashes.try_borrow_data()?;
        match draw_window(&data, fair.target_slot, clock.slot)? {
            DrawWindow::Ready(hashes) => hashes,
            DrawWindow::NotReached => return err!(LuckySaveError::TargetSlotNotReached),
            DrawWindow::Expired => return err!(LuckySaveError::RevealExpired),
        }
    };

    let random = compute_fair_random(
        &hashes.slot_hash_a,
        &hashes.slot_hash_b,
        &fair_draw,
        &fair.list_hash,
    );
    let winners = pick_winners(
        &random,
        fair.entrants.len(),
        usize::from(fair.winners_wanted),
    )?;
    let wallets: Vec<Pubkey> = winners
        .iter()
        .map(|i| fair.entrants[usize::from(*i)].wallet)
        .collect();

    fair.hash_slot_a = hashes.hash_slot_a;
    fair.slot_hash_a = hashes.slot_hash_a;
    fair.hash_slot_b = hashes.hash_slot_b;
    fair.slot_hash_b = hashes.slot_hash_b;
    fair.random = random;
    fair.paid = vec![false; winners.len()];
    fair.winners = winners.clone();
    fair.revealed_at = clock.unix_timestamp;
    fair.status = FairStatus::Revealed;

    emit!(FairDrawRevealed {
        fair_draw,
        list_hash: fair.list_hash,
        hash_slot_a: hashes.hash_slot_a,
        slot_hash_a: hashes.slot_hash_a,
        hash_slot_b: hashes.hash_slot_b,
        slot_hash_b: hashes.slot_hash_b,
        random,
        winners,
        wallets,
    });
    Ok(())
}
