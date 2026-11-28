use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::EntrantRemoved,
    fair::{FairDraw, FairStatus},
};

/// Organizer only, and only before the deadline. Removes an ineligible
/// applicant, keeping the others in order, and emits `EntrantRemoved` with
/// the hash of the published reason, so every removal is public. The first
/// `MAX_FAIR_REMOVED` removed wallets are remembered and cannot apply again;
/// later removals still work (so the organizer can always free places) but
/// are not remembered.
///
/// From `closes_at` on, the list can no longer change: if it is not empty,
/// anyone can lock it and the vault must pay out. So the organizer cannot
/// empty a funded draw after the deadline to cancel it and take the funds.
#[derive(Accounts)]
pub struct RemoveEntrant<'info> {
    pub organizer: Signer<'info>,

    #[account(
        mut,
        seeds = [FAIR_SEED, fair_draw.organizer.as_ref(), fair_draw.draw_id.to_le_bytes().as_ref()],
        bump = fair_draw.bump,
        has_one = organizer @ LuckySaveError::Unauthorized,
    )]
    pub fair_draw: Box<Account<'info, FairDraw>>,
}

pub fn handle_remove_entrant(
    ctx: Context<RemoveEntrant>,
    entrant: Pubkey,
    reason_hash: [u8; 32],
) -> Result<()> {
    let fair_draw = ctx.accounts.fair_draw.key();
    let fair = &mut ctx.accounts.fair_draw;
    require!(fair.status == FairStatus::Open, LuckySaveError::FairNotOpen);
    require!(
        Clock::get()?.unix_timestamp < fair.closes_at,
        LuckySaveError::FairClosedForEntries
    );
    let index = fair
        .entrant_index(&entrant)
        .ok_or(LuckySaveError::NotEntrant)?;

    // Remember the wallet so it cannot apply again, while there is room.
    if fair.removed.len() < usize::from(MAX_FAIR_REMOVED) {
        fair.removed.push(entrant);
    }
    // `remove`, not `swap_remove`: the list keeps its entry order.
    fair.entrants.remove(index);

    emit!(EntrantRemoved {
        fair_draw,
        entrant,
        reason_hash,
        entrants: u16::try_from(fair.entrants.len()).map_err(|_| LuckySaveError::MathOverflow)?,
    });
    Ok(())
}
