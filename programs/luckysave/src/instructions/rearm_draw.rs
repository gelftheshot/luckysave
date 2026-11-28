use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::DrawStarted,
    randomness::{draw_window, DrawWindow},
    state::{Pool, PoolStatus},
};

/// Permissionless. If nobody called `draw` while hash A (the first block at or
/// after the target slot) was still in the SlotHashes window, commit to a new
/// future slot.
#[derive(Accounts)]
pub struct RearmDraw<'info> {
    #[account(
        mut,
        seeds = [POOL_SEED, pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,

    /// CHECK: Address-constrained to the SlotHashes sysvar; parsed manually.
    #[account(address = SLOT_HASHES_SYSVAR_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
}

pub fn handle_rearm_draw(ctx: Context<RearmDraw>) -> Result<()> {
    let clock = Clock::get()?;
    let pool = &mut ctx.accounts.pool;

    require!(
        pool.status == PoolStatus::Drawing,
        LuckySaveError::RearmNotAllowed
    );

    // Allowed exactly when `draw` fails with DrawExpired (the same decision):
    // while both hashes are available the outcome is already visible, and a
    // rearm then would let anyone who dislikes it re-roll it.
    let window = {
        let data = ctx.accounts.slot_hashes.try_borrow_data()?;
        draw_window(&data, pool.target_slot, clock.slot)?
    };
    require!(
        window == DrawWindow::Expired,
        LuckySaveError::RearmNotAllowed
    );

    pool.target_slot = clock
        .slot
        .checked_add(DRAW_DELAY_SLOTS)
        .ok_or(LuckySaveError::MathOverflow)?;

    emit!(DrawStarted {
        round_next: pool.round.saturating_add(1),
        target_slot: pool.target_slot,
        snapshot_total: pool.snapshot_total,
    });
    Ok(())
}
