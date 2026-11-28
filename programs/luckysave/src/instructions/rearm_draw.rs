use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::DrawStarted,
    randomness::slot_hash_window_passed,
    state::{Pool, PoolStatus},
};

/// Permissionless. If nobody called `draw` while the target slot's hash was
/// still in the SlotHashes window, commit to a new future slot.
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
    let rearm_after = pool
        .target_slot
        .checked_add(REARM_AFTER_SLOTS)
        .ok_or(LuckySaveError::MathOverflow)?;
    require!(clock.slot > rearm_after, LuckySaveError::RearmNotAllowed);

    // While the target's hash is still available, `draw` must be used: allowing
    // a rearm then would let anyone who dislikes the (already visible) outcome
    // re-roll it. Rearm is therefore allowed exactly when `draw` fails with
    // DrawExpired.
    let window_passed = {
        let data = ctx.accounts.slot_hashes.try_borrow_data()?;
        slot_hash_window_passed(&data, pool.target_slot)?
    };
    require!(window_passed, LuckySaveError::RearmNotAllowed);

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
