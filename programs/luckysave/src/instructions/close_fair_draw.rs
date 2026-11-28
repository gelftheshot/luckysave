use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, TransferChecked},
};

use crate::{
    constants::*,
    error::LuckySaveError,
    events::FairDrawClosed,
    fair::{FairDraw, FairStatus},
};

/// Organizer only. Returns what is left in the grant vault to the organizer's
/// own token account and marks the draw Closed. Allowed once the recipients
/// are picked and all paid (at once for an allocation-only draw), or
/// `FAIR_PAYOUT_GRACE_SECS` after the pick even if some are still unpaid (a
/// recipient whose token account cannot receive must not lock the vault
/// forever; until then anyone can pay them), or after the deadline when
/// nobody is on the list. On a Closed draw it sweeps anything sent to the
/// vault since. The FairDraw account stays, so the draw can still be
/// verified.
#[derive(Accounts)]
pub struct CloseFairDraw<'info> {
    /// Pays for its own token account if it does not exist yet.
    #[account(mut)]
    pub organizer: Signer<'info>,

    #[account(
        mut,
        seeds = [FAIR_SEED, fair_draw.organizer.as_ref(), fair_draw.draw_id.to_le_bytes().as_ref()],
        bump = fair_draw.bump,
        has_one = organizer @ LuckySaveError::Unauthorized,
        has_one = mint,
        has_one = vault,
    )]
    pub fair_draw: Box<Account<'info, FairDraw>>,

    pub mint: Account<'info, Mint>,

    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,

    /// The leftover can only go here: ATA(organizer, mint).
    #[account(
        init_if_needed,
        payer = organizer,
        associated_token::mint = mint,
        associated_token::authority = organizer,
        associated_token::token_program = token_program,
    )]
    pub organizer_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle_close_fair_draw(ctx: Context<CloseFairDraw>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let fair = &ctx.accounts.fair_draw;
    let allowed = match fair.status {
        // Nobody applied (or every applicant was removed before the
        // deadline): nothing to draw. After the deadline the list is fixed.
        FairStatus::Open => fair.entrants.is_empty() && now >= fair.closes_at,
        // The list is locked: the recipients must be picked and paid first.
        FairStatus::Committed => false,
        FairStatus::Revealed => {
            fair.amount_per_winner == 0
                || fair.all_paid()
                || now >= fair.revealed_at.saturating_add(FAIR_PAYOUT_GRACE_SECS)
        }
        FairStatus::Closed => true,
    };
    require!(allowed, LuckySaveError::CloseNotAllowed);

    let reclaimed = ctx.accounts.vault.amount;
    if reclaimed > 0 {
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
                    to: ctx.accounts.organizer_token_account.to_account_info(),
                    authority: ctx.accounts.fair_draw.to_account_info(),
                },
                signer_seeds,
            ),
            reclaimed,
            ctx.accounts.mint.decimals,
        )?;
    }

    ctx.accounts.fair_draw.status = FairStatus::Closed;

    emit!(FairDrawClosed {
        fair_draw: ctx.accounts.fair_draw.key(),
        organizer: ctx.accounts.organizer.key(),
        reclaimed,
    });
    Ok(())
}
