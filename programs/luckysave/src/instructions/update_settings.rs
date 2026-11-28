use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::LuckySaveError,
    state::{validate_draw_interval, Pool},
};

/// Admin only. A demo convenience, for example to make the next draw available now.
/// The interval must stay within 60 seconds..30 days, and `next_draw_at` at most
/// 30 days ahead (it may be in the past: that makes the next draw due now).
#[derive(Accounts)]
pub struct UpdateSettings<'info> {
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED, pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump,
        has_one = authority @ LuckySaveError::Unauthorized,
    )]
    pub pool: Account<'info, Pool>,
}

pub fn handle_update_settings(
    ctx: Context<UpdateSettings>,
    draw_interval_secs: Option<i64>,
    relayer: Option<Pubkey>,
    next_draw_at: Option<i64>,
) -> Result<()> {
    let pool = &mut ctx.accounts.pool;
    if let Some(draw_interval_secs) = draw_interval_secs {
        validate_draw_interval(draw_interval_secs)?;
        pool.draw_interval_secs = draw_interval_secs;
    }
    if let Some(relayer) = relayer {
        pool.relayer = relayer;
    }
    if let Some(next_draw_at) = next_draw_at {
        let latest = Clock::get()?
            .unix_timestamp
            .saturating_add(MAX_DRAW_INTERVAL_SECS);
        require!(next_draw_at <= latest, LuckySaveError::NextDrawTooFar);
        pool.next_draw_at = next_draw_at;
    }
    Ok(())
}
