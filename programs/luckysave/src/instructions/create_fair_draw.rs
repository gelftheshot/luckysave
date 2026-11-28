use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{Mint, Token, TokenAccount},
};

use crate::{
    constants::*,
    error::LuckySaveError,
    events::FairDrawCreated,
    fair::{validate_criteria, validate_fair_name, FairDraw, FairStatus},
};

/// Posts a grant draw. Permissionless: the signer becomes its organizer and
/// pays for the FairDraw account and its vault.
#[derive(Accounts)]
#[instruction(draw_id: u64)]
pub struct CreateFairDraw<'info> {
    #[account(mut)]
    pub organizer: Signer<'info>,

    #[account(
        init,
        payer = organizer,
        space = 8 + FairDraw::INIT_SPACE,
        seeds = [FAIR_SEED, organizer.key().as_ref(), draw_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub fair_draw: Box<Account<'info, FairDraw>>,

    pub mint: Account<'info, Mint>,

    /// ATA(fair draw PDA, mint): the grant vault. USDC sent to the fair draw's
    /// address lands here. `init_if_needed`: anyone can create this ATA in
    /// advance (only the fair draw PDA controls it), and that must not block
    /// creation.
    #[account(
        init_if_needed,
        payer = organizer,
        associated_token::mint = mint,
        associated_token::authority = fair_draw,
        associated_token::token_program = token_program,
    )]
    pub vault: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[allow(clippy::too_many_arguments)]
pub fn handle_create_fair_draw(
    ctx: Context<CreateFairDraw>,
    draw_id: u64,
    name: String,
    criteria: String,
    amount_per_winner: u64,
    winners_wanted: u8,
    closes_at: i64,
    relayer: Pubkey,
) -> Result<()> {
    let name = validate_fair_name(&name)?;
    let criteria = validate_criteria(&criteria)?;
    require!(
        (1..=MAX_FAIR_WINNERS).contains(&winners_wanted),
        LuckySaveError::InvalidWinnersWanted
    );
    let now = Clock::get()?.unix_timestamp;
    require!(
        closes_at > now && closes_at <= now.saturating_add(MAX_FAIR_OPEN_SECS),
        LuckySaveError::InvalidDeadline
    );
    // The most the vault can ever owe must fit in a u64.
    amount_per_winner
        .checked_mul(u64::from(winners_wanted))
        .ok_or(LuckySaveError::MathOverflow)?;

    let organizer = ctx.accounts.organizer.key();
    let fair_draw = ctx.accounts.fair_draw.key();
    let mint = ctx.accounts.mint.key();
    ctx.accounts.fair_draw.set_inner(FairDraw {
        organizer,
        draw_id,
        relayer,
        mint,
        vault: ctx.accounts.vault.key(),
        bump: ctx.bumps.fair_draw,
        status: FairStatus::Open,
        amount_per_winner,
        winners_wanted,
        closes_at,
        created_at: now,
        committed_at: 0,
        revealed_at: 0,
        list_hash: [0; 32],
        target_slot: 0,
        hash_slot_a: 0,
        slot_hash_a: [0; 32],
        hash_slot_b: 0,
        slot_hash_b: [0; 32],
        random: [0; 32],
        rearms: 0,
        name,
        criteria,
        entrants: Vec::new(),
        winners: Vec::new(),
        paid: Vec::new(),
        removed: Vec::new(),
    });

    emit!(FairDrawCreated {
        fair_draw,
        organizer,
        draw_id,
        mint,
        relayer,
        amount_per_winner,
        winners_wanted,
        closes_at,
    });
    Ok(())
}
