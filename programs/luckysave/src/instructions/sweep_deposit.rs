use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::get_associated_token_address,
    token::{self, Mint, Token, TokenAccount, TransferChecked},
};

use crate::{
    constants::*,
    error::LuckySaveError,
    events::Deposited,
    state::{Pool, PoolStatus},
};

/// Permissionless. Moves everything in `owner`'s deposit box into the vault
/// and credits it to `owner`. The box is the PDA `["deposit", pool, owner]`,
/// so money sent to it can only ever be credited to that owner, in that pool:
/// not the caller, the relayer or the authority can attribute it to anyone
/// else.
#[derive(Accounts)]
#[instruction(owner: Pubkey)]
pub struct SweepDeposit<'info> {
    /// Anyone: pays the transaction fee, and has no say over where the money goes.
    pub payer: Signer<'info>,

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

    /// CHECK: `owner`'s deposit box, the PDA `["deposit", pool, owner]`
    /// (checked by `seeds`). It holds no data and is never created: it only
    /// owns `deposit_token_account`, and the program signs for it here.
    #[account(
        seeds = [DEPOSIT_SEED, pool.key().as_ref(), owner.as_ref()],
        bump,
    )]
    pub deposit_box: UncheckedAccount<'info>,

    /// CHECK: ATA(deposit_box, mint), checked by address. It does not exist
    /// until something is sent to the box (the sender, or the app, creates it
    /// with the Associated Token program); a missing or empty account fails
    /// with `DepositBoxEmpty`.
    #[account(
        mut,
        address = get_associated_token_address(&deposit_box.key(), &mint.key()),
    )]
    pub deposit_token_account: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
}

pub fn handle_sweep_deposit(ctx: Context<SweepDeposit>, owner: Pubkey) -> Result<()> {
    require!(
        ctx.accounts.pool.status == PoolStatus::Open,
        LuckySaveError::DrawInProgress
    );

    // The whole balance: a box is always emptied in one go.
    let amount = deposit_box_balance(
        &ctx.accounts.deposit_token_account,
        &ctx.accounts.deposit_box.key(),
        &ctx.accounts.mint.key(),
    )?;
    require!(amount > 0, LuckySaveError::DepositBoxEmpty);
    // Less than the minimum stays in the box until it is topped up.
    require!(amount >= MIN_DEPOSIT, LuckySaveError::AmountTooSmall);

    let pool_key = ctx.accounts.pool.key();
    let bump = [ctx.bumps.deposit_box];
    let signer_seeds: &[&[&[u8]]] = &[&[DEPOSIT_SEED, pool_key.as_ref(), owner.as_ref(), &bump]];
    token::transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.deposit_token_account.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.deposit_box.to_account_info(),
            },
            signer_seeds,
        ),
        amount,
        ctx.accounts.mint.decimals,
    )?;

    // Exactly like a credit: the owner did not sign, so a new entry is
    // `managed` (the relayer may withdraw it, only to the owner's own token
    // account), an existing entry keeps its flag, and after the first draw
    // the money is fresh.
    ctx.accounts.pool.credit_saver(owner, amount, false)?;

    emit!(Deposited {
        owner,
        amount,
        via: VIA_DEPOSIT_BOX,
    });
    Ok(())
}

/// The deposit box's token balance: 0 while its token account does not exist.
fn deposit_box_balance(
    token_account: &AccountInfo,
    deposit_box: &Pubkey,
    mint: &Pubkey,
) -> Result<u64> {
    if token_account.data_is_empty() {
        // Nothing was ever sent to the box: its token account was never created.
        return Ok(0);
    }
    require_keys_eq!(
        *token_account.owner,
        token::ID,
        anchor_lang::error::ErrorCode::AccountOwnedByWrongProgram
    );
    let data = token_account.try_borrow_data()?;
    let account = TokenAccount::try_deserialize(&mut &data[..])?;
    // The address check already pins both; kept as defense in depth.
    require_keys_eq!(
        account.mint,
        *mint,
        anchor_lang::error::ErrorCode::ConstraintTokenMint
    );
    require_keys_eq!(
        account.owner,
        *deposit_box,
        anchor_lang::error::ErrorCode::ConstraintTokenOwner
    );
    Ok(account.amount)
}
