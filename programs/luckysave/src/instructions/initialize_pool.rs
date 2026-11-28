use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    constants::*,
    error::LuckySaveError,
    state::{validate_draw_interval, validate_name, Pool, PoolStatus},
};

/// Creates a prize circle. Permissionless by design: any wallet can claim an
/// unused `pool_id` and becomes the circle's creator and authority.
#[derive(Accounts)]
#[instruction(pool_id: u64)]
pub struct InitializePool<'info> {
    /// Pays for the pool and vault, and becomes `authority` and `creator`.
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + Pool::INIT_SPACE,
        seeds = [POOL_SEED, pool_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub pool: Account<'info, Pool>,

    pub mint: Account<'info, Mint>,

    /// ATA(pool PDA, mint). USDC sent to the pool PDA address lands here.
    /// `init_if_needed`: anyone can create this ATA in advance (only the pool
    /// PDA controls it), and that must not block pool creation.
    #[account(
        init_if_needed,
        payer = authority,
        associated_token::mint = mint,
        associated_token::authority = pool,
        associated_token::token_program = token_program,
    )]
    pub vault: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_pool(
    ctx: Context<InitializePool>,
    pool_id: u64,
    name: String,
    draw_interval_secs: i64,
    relayer: Pubkey,
) -> Result<()> {
    let name = validate_name(&name)?;
    validate_draw_interval(draw_interval_secs)?;
    let now = Clock::get()?.unix_timestamp;
    let next_draw_at = now
        .checked_add(draw_interval_secs)
        .ok_or(LuckySaveError::MathOverflow)?;

    // `{:?}` quotes and escapes the creator-chosen name in the log.
    msg!(
        "LuckySave circle {} {:?} initialized; first draw at {}",
        pool_id,
        name,
        next_draw_at
    );

    let authority = ctx.accounts.authority.key();
    ctx.accounts.pool.set_inner(Pool {
        pool_id,
        authority,
        relayer,
        mint: ctx.accounts.mint.key(),
        vault: ctx.accounts.vault.key(),
        bump: ctx.bumps.pool,
        total_principal: 0,
        prize_pot: 0,
        draw_interval_secs,
        next_draw_at,
        status: PoolStatus::Open,
        target_slot: 0,
        snapshot_total: 0,
        round: 0,
        last_winner: Pubkey::default(),
        last_prize: 0,
        creator: authority,
        name,
        savers: Vec::new(),
    });
    Ok(())
}
