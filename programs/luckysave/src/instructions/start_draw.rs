use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::{DrawPostponed, DrawStarted},
    state::{Pool, PoolStatus},
};

/// Permissionless. Freezes the saver list and commits to a future slot whose
/// hash (unknown now) will pick the winner. Savers are weighted by money held
/// since the last draw (`balance - fresh`), so a deposit made just before (or
/// in the same transaction as) `start_draw` does not count in this draw.
#[derive(Accounts)]
pub struct StartDraw<'info> {
    #[account(
        mut,
        seeds = [POOL_SEED, pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,
}

pub fn handle_start_draw(ctx: Context<StartDraw>) -> Result<()> {
    let clock = Clock::get()?;
    let pool = &mut ctx.accounts.pool;

    require!(
        pool.status == PoolStatus::Open,
        LuckySaveError::DrawInProgress
    );
    require!(
        clock.unix_timestamp >= pool.next_draw_at,
        LuckySaveError::DrawNotReady
    );
    require!(pool.prize_pot > 0, LuckySaveError::NoPrize);
    require!(pool.total_principal > 0, LuckySaveError::NoSavers);

    let round_next = pool
        .round
        .checked_add(1)
        .ok_or(LuckySaveError::MathOverflow)?;
    let total_weight = pool.total_draw_weight()?;
    if total_weight == 0 {
        // Money is saved, but all of it arrived since the last draw (everyone
        // who held money through that draw has left). Failing here would block
        // every future draw, because fresh money only matures when a draw
        // completes. Instead, postpone the draw by one interval and let all
        // current savings count from now on: they must stay through that
        // interval to win, which a last-moment deposit would not.
        pool.clear_fresh();
        pool.next_draw_at = clock
            .unix_timestamp
            .saturating_add(pool.draw_interval_secs);
        emit!(DrawPostponed {
            round_next,
            next_draw_at: pool.next_draw_at,
        });
        return Ok(());
    }

    pool.status = PoolStatus::Drawing;
    pool.target_slot = clock
        .slot
        .checked_add(DRAW_DELAY_SLOTS)
        .ok_or(LuckySaveError::MathOverflow)?;
    pool.snapshot_total = total_weight;

    emit!(DrawStarted {
        round_next,
        target_slot: pool.target_slot,
        snapshot_total: pool.snapshot_total,
    });
    Ok(())
}
