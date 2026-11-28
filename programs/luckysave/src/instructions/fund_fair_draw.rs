use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::{
    constants::*,
    error::LuckySaveError,
    events::FairDrawFunded,
    fair::{FairDraw, FairStatus},
};

/// Anyone can add USDC to a grant vault while the draw is open. A plain SPL
/// transfer to the vault (for example a Pollar payment to the fair draw's
/// address) counts too: `commit_fair_draw` checks the vault balance.
#[derive(Accounts)]
pub struct FundFairDraw<'info> {
    pub funder: Signer<'info>,

    #[account(
        seeds = [FAIR_SEED, fair_draw.organizer.as_ref(), fair_draw.draw_id.to_le_bytes().as_ref()],
        bump = fair_draw.bump,
        has_one = mint,
        has_one = vault,
    )]
    pub fair_draw: Box<Account<'info, FairDraw>>,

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

pub fn handle_fund_fair_draw(ctx: Context<FundFairDraw>, amount: u64) -> Result<()> {
    let fair = &ctx.accounts.fair_draw;
    require!(fair.status == FairStatus::Open, LuckySaveError::FairNotOpen);
    require!(fair.amount_per_winner > 0, LuckySaveError::NothingToPay);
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
    ctx.accounts.vault.reload()?;

    emit!(FairDrawFunded {
        fair_draw: ctx.accounts.fair_draw.key(),
        funder: ctx.accounts.funder.key(),
        amount,
        vault_balance: ctx.accounts.vault.amount,
    });
    Ok(())
}
