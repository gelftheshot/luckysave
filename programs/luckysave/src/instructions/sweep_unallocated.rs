use anchor_lang::prelude::*;
use anchor_spl::token::TokenAccount;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::UnallocatedSwept,
    state::{Pool, PoolStatus},
};

/// Authority only. Moves unallocated vault funds into the prize pot: tokens
/// that reached the vault but can never be credited (a Pollar payment below
/// `MIN_DEPOSIT`, or one from a new saver while the pool was full). Nothing
/// leaves the vault, so the money stays with the savers (the next winner).
/// Principal and the existing prize pot can never be swept.
#[derive(Accounts)]
pub struct SweepUnallocated<'info> {
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED, pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump,
        has_one = authority @ LuckySaveError::Unauthorized,
        has_one = vault,
    )]
    pub pool: Account<'info, Pool>,

    pub vault: Account<'info, TokenAccount>,
}

pub fn handle_sweep_unallocated(ctx: Context<SweepUnallocated>, amount: u64) -> Result<()> {
    let vault_amount = ctx.accounts.vault.amount;
    let pool = &mut ctx.accounts.pool;
    // Not while Drawing: once the target slot's hash exists the winner is
    // known, and the prize must not grow for a known winner.
    require!(
        pool.status == PoolStatus::Open,
        LuckySaveError::DrawInProgress
    );
    require!(amount > 0, LuckySaveError::AmountTooSmall);

    let allocated = pool
        .total_principal
        .checked_add(pool.prize_pot)
        .ok_or(LuckySaveError::MathOverflow)?;
    let unallocated = vault_amount.saturating_sub(allocated);
    require!(
        amount <= unallocated,
        LuckySaveError::UnallocatedFundsMissing
    );

    pool.prize_pot = pool
        .prize_pot
        .checked_add(amount)
        .ok_or(LuckySaveError::MathOverflow)?;

    emit!(UnallocatedSwept {
        by: ctx.accounts.authority.key(),
        amount,
    });
    Ok(())
}
