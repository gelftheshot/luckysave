use anchor_lang::prelude::*;
use anchor_spl::token::TokenAccount;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::Deposited,
    state::{CreditReceipt, Pool, PoolStatus},
};

#[derive(Accounts)]
#[instruction(owner: Pubkey, amount: u64, payment_id: [u8; 32])]
pub struct CreditDeposit<'info> {
    #[account(mut)]
    pub relayer: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED, pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump,
        has_one = relayer @ LuckySaveError::Unauthorized,
        has_one = vault,
    )]
    pub pool: Account<'info, Pool>,

    pub vault: Account<'info, TokenAccount>,

    /// Replay protection: `init` fails if this payment was already credited.
    #[account(
        init,
        payer = relayer,
        space = 8 + CreditReceipt::INIT_SPACE,
        seeds = [RECEIPT_SEED, pool.key().as_ref(), payment_id.as_ref()],
        bump,
    )]
    pub receipt: Account<'info, CreditReceipt>,

    pub system_program: Program<'info, System>,
}

pub fn handle_credit_deposit(
    ctx: Context<CreditDeposit>,
    owner: Pubkey,
    amount: u64,
    payment_id: [u8; 32],
) -> Result<()> {
    let pool = &ctx.accounts.pool;
    require!(
        pool.status == PoolStatus::Open,
        LuckySaveError::DrawInProgress
    );
    require!(amount >= MIN_DEPOSIT, LuckySaveError::AmountTooSmall);

    // Only money that really arrived and is not yet allocated can be credited.
    let required = pool
        .total_principal
        .checked_add(pool.prize_pot)
        .and_then(|allocated| allocated.checked_add(amount))
        .ok_or(LuckySaveError::MathOverflow)?;
    require!(
        ctx.accounts.vault.amount >= required,
        LuckySaveError::UnallocatedFundsMissing
    );

    let pool_key = ctx.accounts.pool.key();
    ctx.accounts.receipt.set_inner(CreditReceipt {
        pool: pool_key,
        owner,
        amount,
        payment_id,
        credited_at: Clock::get()?.unix_timestamp,
    });

    // A new entry is `managed`: the relayer may withdraw for this owner.
    ctx.accounts.pool.credit_saver(owner, amount, false)?;

    emit!(Deposited {
        owner,
        amount,
        via: VIA_CREDITED,
    });
    Ok(())
}
