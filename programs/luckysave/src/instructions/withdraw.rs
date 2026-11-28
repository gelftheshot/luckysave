use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, TransferChecked},
};

use crate::{
    constants::*,
    error::LuckySaveError,
    events::Withdrawn,
    state::{Pool, PoolStatus},
};

#[derive(Accounts)]
pub struct Withdraw<'info> {
    /// The saver themself, or the pool's relayer acting for them. Pays for the
    /// owner's ATA if it does not exist yet.
    #[account(mut)]
    pub authority_signer: Signer<'info>,

    /// CHECK: Only this account's key is used. It selects the saver entry and
    /// the destination ATA, and it must equal `authority_signer` unless the
    /// signer is the pool's relayer (checked on `pool`) and the saver is
    /// `managed` (checked in the handler).
    pub saver_owner: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED, pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump,
        has_one = mint,
        has_one = vault,
        constraint = authority_signer.key() == saver_owner.key()
            || authority_signer.key() == pool.relayer @ LuckySaveError::Unauthorized,
    )]
    pub pool: Account<'info, Pool>,

    pub mint: Account<'info, Mint>,

    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,

    /// Funds can only go here: the owner's own ATA.
    #[account(
        init_if_needed,
        payer = authority_signer,
        associated_token::mint = mint,
        associated_token::authority = saver_owner,
        associated_token::token_program = token_program,
    )]
    pub owner_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle_withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
    let pool = &ctx.accounts.pool;
    require!(
        pool.status == PoolStatus::Open,
        LuckySaveError::DrawInProgress
    );
    require!(amount > 0, LuckySaveError::AmountTooSmall);

    let owner = ctx.accounts.saver_owner.key();
    let index = pool
        .saver_index(&owner)
        .ok_or(LuckySaveError::SaverNotFound)?;
    let saver = &pool.savers[index];
    // The relayer (the only other signer the account constraint allows) may act
    // only for savers it credited. Wallet savers withdraw themselves, so neither
    // the relayer nor an authority that makes itself relayer can pull them out
    // of a draw.
    if ctx.accounts.authority_signer.key() != owner {
        require!(saver.managed, LuckySaveError::Unauthorized);
    }
    require!(saver.balance >= amount, LuckySaveError::InsufficientBalance);
    let remaining = saver.balance - amount;
    require!(
        remaining == 0 || remaining >= MIN_DEPOSIT,
        LuckySaveError::RemainderTooSmall
    );

    let pool_id_bytes = pool.pool_id.to_le_bytes();
    let bump = [pool.bump];
    let signer_seeds: &[&[&[u8]]] = &[&[POOL_SEED, &pool_id_bytes, &bump]];
    token::transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.vault.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.owner_token_account.to_account_info(),
                authority: ctx.accounts.pool.to_account_info(),
            },
            signer_seeds,
        ),
        amount,
        ctx.accounts.mint.decimals,
    )?;

    ctx.accounts.pool.debit_saver(index, amount)?;

    emit!(Withdrawn {
        owner,
        amount,
        by: ctx.accounts.authority_signer.key(),
    });
    Ok(())
}
