use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, TransferChecked},
};

use crate::{
    constants::*,
    error::LuckySaveError,
    events::FairWinnerPaid,
    fair::{FairDraw, FairStatus},
};

/// Permissionless. Pays one recipient `amount_per_winner` from the grant
/// vault, into the recipient's own USDC token account (created if missing,
/// paid by the caller). Each recipient is paid once. Possible until the
/// organizer closes the draw, which it may do `FAIR_PAYOUT_GRACE_SECS` after
/// the pick even if some recipients are still unpaid.
#[derive(Accounts)]
pub struct PayFairWinner<'info> {
    /// Anyone: pays the fee, and the rent of the recipient's token account if
    /// it does not exist yet.
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [FAIR_SEED, fair_draw.organizer.as_ref(), fair_draw.draw_id.to_le_bytes().as_ref()],
        bump = fair_draw.bump,
        has_one = mint,
        has_one = vault,
    )]
    pub fair_draw: Box<Account<'info, FairDraw>>,

    pub mint: Account<'info, Mint>,

    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,

    /// CHECK: Only its key is used: it must be the wallet of the recipient at
    /// `winner_index` (checked in the handler), and it selects the
    /// destination ATA.
    pub winner: UncheckedAccount<'info>,

    /// The money can only go here: ATA(winner, mint).
    #[account(
        init_if_needed,
        payer = payer,
        associated_token::mint = mint,
        associated_token::authority = winner,
        associated_token::token_program = token_program,
    )]
    pub winner_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle_pay_fair_winner(ctx: Context<PayFairWinner>, winner_index: u8) -> Result<()> {
    let fair = &ctx.accounts.fair_draw;
    require!(
        fair.status == FairStatus::Revealed,
        LuckySaveError::FairNotRevealed
    );
    require!(fair.amount_per_winner > 0, LuckySaveError::NothingToPay);
    let index = usize::from(winner_index);
    let wallet = fair.recipient(index).ok_or(LuckySaveError::NotAWinner)?;
    require_keys_eq!(
        ctx.accounts.winner.key(),
        wallet,
        LuckySaveError::NotAWinner
    );
    require!(!fair.paid[index], LuckySaveError::AlreadyPaid);

    let amount = fair.amount_per_winner;
    let organizer = fair.organizer;
    let draw_id_bytes = fair.draw_id.to_le_bytes();
    let bump = [fair.bump];
    let signer_seeds: &[&[&[u8]]] = &[&[FAIR_SEED, organizer.as_ref(), &draw_id_bytes, &bump]];
    token::transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.vault.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.winner_token_account.to_account_info(),
                authority: ctx.accounts.fair_draw.to_account_info(),
            },
            signer_seeds,
        ),
        amount,
        ctx.accounts.mint.decimals,
    )?;

    ctx.accounts.fair_draw.paid[index] = true;

    emit!(FairWinnerPaid {
        fair_draw: ctx.accounts.fair_draw.key(),
        winner_index,
        wallet,
        amount,
    });
    Ok(())
}
