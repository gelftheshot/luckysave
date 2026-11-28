use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::FairDrawCommitted,
    fair::{FairDraw, FairStatus},
    randomness::{draw_window, DrawWindow},
};

/// Permissionless. If nobody called `reveal_fair_draw` while hash A (the
/// first block at or after the target slot) was still in the SlotHashes
/// window, commit to a new future slot. The locked list does not change.
/// Every re-arm is counted in `rearms`: a re-arm means the outcome the old
/// slots gave was never sent, which someone who disliked it could cause by
/// waiting, so an always-on crank reveals promptly and the count is shown.
#[derive(Accounts)]
pub struct RearmFairDraw<'info> {
    #[account(
        mut,
        seeds = [FAIR_SEED, fair_draw.organizer.as_ref(), fair_draw.draw_id.to_le_bytes().as_ref()],
        bump = fair_draw.bump,
    )]
    pub fair_draw: Box<Account<'info, FairDraw>>,

    /// CHECK: Address-constrained to the SlotHashes sysvar; parsed manually.
    #[account(address = SLOT_HASHES_SYSVAR_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
}

pub fn handle_rearm_fair_draw(ctx: Context<RearmFairDraw>) -> Result<()> {
    let clock = Clock::get()?;
    let fair_draw = ctx.accounts.fair_draw.key();
    let fair = &mut ctx.accounts.fair_draw;

    require!(
        fair.status == FairStatus::Committed,
        LuckySaveError::FairRearmNotAllowed
    );

    // Allowed exactly when `reveal_fair_draw` fails with RevealExpired (the
    // same decision): while both hashes are available the outcome is already
    // visible, and a rearm then would let anyone who dislikes it re-roll it.
    let window = {
        let data = ctx.accounts.slot_hashes.try_borrow_data()?;
        draw_window(&data, fair.target_slot, clock.slot)?
    };
    require!(
        window == DrawWindow::Expired,
        LuckySaveError::FairRearmNotAllowed
    );

    fair.target_slot = clock
        .slot
        .checked_add(DRAW_DELAY_SLOTS)
        .ok_or(LuckySaveError::MathOverflow)?;
    // Saturating: a counter must never make a re-arm (and so the draw) fail.
    fair.rearms = fair.rearms.saturating_add(1);

    emit!(FairDrawCommitted {
        fair_draw,
        entrants: u16::try_from(fair.entrants.len()).map_err(|_| LuckySaveError::MathOverflow)?,
        list_hash: fair.list_hash,
        target_slot: fair.target_slot,
        winners_to_pick: u16::try_from(fair.winners_to_pick())
            .map_err(|_| LuckySaveError::MathOverflow)?,
        rearms: fair.rearms,
    });
    Ok(())
}
