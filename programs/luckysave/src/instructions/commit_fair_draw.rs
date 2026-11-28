use anchor_lang::prelude::*;
use anchor_spl::token::TokenAccount;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::FairDrawCommitted,
    fair::{compute_list_hash, FairDraw, FairStatus},
};

/// Permissionless, at or after the deadline. Locks the applicant list: its
/// hash is fixed before any random number exists, and the draw commits to a
/// future slot whose hash (unknown now) will pick the recipients.
///
/// A non-empty list can always be locked: if the vault cannot pay every
/// grant, the lock lowers `winners_wanted` to the grants it can pay (possibly
/// 0). So nothing stays stuck in an underfunded draw, and the organizer
/// cannot hold a list hostage by leaving it underfunded.
#[derive(Accounts)]
pub struct CommitFairDraw<'info> {
    #[account(
        mut,
        seeds = [FAIR_SEED, fair_draw.organizer.as_ref(), fair_draw.draw_id.to_le_bytes().as_ref()],
        bump = fair_draw.bump,
        has_one = vault,
    )]
    pub fair_draw: Box<Account<'info, FairDraw>>,

    /// The grant vault: its balance decides how many grants are on offer.
    pub vault: Account<'info, TokenAccount>,
}

pub fn handle_commit_fair_draw(ctx: Context<CommitFairDraw>) -> Result<()> {
    let clock = Clock::get()?;
    let vault_balance = ctx.accounts.vault.amount;
    let fair_draw = ctx.accounts.fair_draw.key();
    let fair = &mut ctx.accounts.fair_draw;

    require!(fair.status == FairStatus::Open, LuckySaveError::FairNotOpen);
    require!(
        clock.unix_timestamp >= fair.closes_at,
        LuckySaveError::DeadlineNotReached
    );
    require!(!fair.entrants.is_empty(), LuckySaveError::NoEntrants);

    // Only as many grants as the vault can pay are on offer. Every recipient
    // is then paid in full: nothing can leave the vault until all of them
    // are paid (or the payout grace period has passed).
    fair.winners_wanted = fair.lock_winners(vault_balance);
    require!(
        vault_balance >= fair.required_funding()?,
        LuckySaveError::Underfunded
    );

    fair.list_hash = compute_list_hash(&fair.entrants);
    fair.target_slot = clock
        .slot
        .checked_add(DRAW_DELAY_SLOTS)
        .ok_or(LuckySaveError::MathOverflow)?;
    fair.committed_at = clock.unix_timestamp;
    fair.status = FairStatus::Committed;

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
