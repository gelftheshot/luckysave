use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::FairEntered,
    fair::{FairDraw, FairEntrant, FairStatus},
};

/// Applies `entrant` to a grant draw, for free. The signer must be the
/// entrant itself (`via = FAIR_VIA_SELF`) or the draw's relayer, which enters
/// verified Google sign-ins (`via = FAIR_VIA_RELAYER`). Either way the draw's
/// relayer must co-sign: it applies its rate limit (or captcha) before it
/// signs, so nobody can fill the list with free self-signed throwaway wallets.
/// For a Google user, pass the relayer as both `signer` and `relayer`. Anyone
/// may pay the fee.
#[derive(Accounts)]
pub struct EnterFairDraw<'info> {
    pub signer: Signer<'info>,

    /// The draw's relayer, co-signing every entry.
    #[account(address = fair_draw.relayer @ LuckySaveError::Unauthorized)]
    pub relayer: Signer<'info>,

    #[account(
        mut,
        seeds = [FAIR_SEED, fair_draw.organizer.as_ref(), fair_draw.draw_id.to_le_bytes().as_ref()],
        bump = fair_draw.bump,
    )]
    pub fair_draw: Box<Account<'info, FairDraw>>,
}

pub fn handle_enter_fair_draw(ctx: Context<EnterFairDraw>, entrant: Pubkey) -> Result<()> {
    let signer = ctx.accounts.signer.key();
    let fair_draw = ctx.accounts.fair_draw.key();
    let fair = &mut ctx.accounts.fair_draw;

    let via = if signer == entrant {
        FAIR_VIA_SELF
    } else if signer == fair.relayer {
        FAIR_VIA_RELAYER
    } else {
        return err!(LuckySaveError::Unauthorized);
    };
    // The draw's own address could never be paid: its token account is the vault.
    require_keys_neq!(entrant, fair_draw, LuckySaveError::Unauthorized);

    require!(fair.status == FairStatus::Open, LuckySaveError::FairNotOpen);
    require!(
        Clock::get()?.unix_timestamp < fair.closes_at,
        LuckySaveError::FairClosedForEntries
    );
    require!(
        fair.entrant_index(&entrant).is_none(),
        LuckySaveError::AlreadyEntered
    );
    require!(
        !fair.removed.contains(&entrant),
        LuckySaveError::RemovedByOrganizer
    );
    require!(
        fair.entrants.len() < usize::from(MAX_FAIR_ENTRANTS),
        LuckySaveError::FairFull
    );

    fair.entrants.push(FairEntrant {
        wallet: entrant,
        via,
    });

    emit!(FairEntered {
        fair_draw,
        entrant,
        via,
        entrants: u16::try_from(fair.entrants.len()).map_err(|_| LuckySaveError::MathOverflow)?,
    });
    Ok(())
}
