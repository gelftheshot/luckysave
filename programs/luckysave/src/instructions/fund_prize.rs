use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::{constants::*, error::LuckySaveError, events::PrizeFunded, state::Pool};

/// Anyone can add to the prize pot. On devnet this simulates yield; on mainnet,
/// yield from a lending protocol would be routed here.
#[derive(Accounts)]
pub struct FundPrize<'info> {
    pub funder: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED, pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump,
        has_one = mint,
        has_one = vault,
    )]
    pub pool: Account<'info, Pool>,

    pub mint: Account<'info, Mint>,

    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        associated_token::mint = mint,
        associated_token::authority = funder,
        associated_token::token_program = token_program,
    )]
    pub funder_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

pub fn handle_fund_prize(ctx: Context<FundPrize>, amount: u64) -> Result<()> {
    require!(amount > 0, LuckySaveError::AmountTooSmall);

    token::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.funder_token_account.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.funder.to_account_info(),
            },
        ),
        amount,
        ctx.accounts.mint.decimals,
    )?;

    let pool = &mut ctx.accounts.pool;
    pool.prize_pot = pool
        .prize_pot
        .checked_add(amount)
        .ok_or(LuckySaveError::MathOverflow)?;

    emit!(PrizeFunded {
        funder: ctx.accounts.funder.key(),
        amount,
    });
    Ok(())
}
