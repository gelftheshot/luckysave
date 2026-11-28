//! LuckySave: no-loss prize savings on Solana.
//!
//! Savers deposit USDC; the pool's yield funds a prize; a provably fair draw
//! adds the prize to one saver's balance, weighted by the money they held
//! since the previous draw. Principal can always be withdrawn, and only to its
//! owner. See `docs/SPEC.md`.

pub mod constants;
pub mod error;
pub mod events;
pub mod instructions;
pub mod randomness;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use events::*;
pub use instructions::*;
pub use state::*;

declare_id!("2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ");

#[program]
pub mod luckysave {
    use super::*;

    /// Creates a prize circle: the pool PDA and its vault ATA. Permissionless;
    /// the signer (payer) becomes the circle's authority and creator. `name`
    /// is trimmed and must then be 1 to 32 bytes (`InvalidName`).
    pub fn initialize_pool(
        ctx: Context<InitializePool>,
        pool_id: u64,
        name: String,
        draw_interval_secs: i64,
        relayer: Pubkey,
    ) -> Result<()> {
        instructions::initialize_pool::handle_initialize_pool(
            ctx,
            pool_id,
            name,
            draw_interval_secs,
            relayer,
        )
    }

    /// Deposits from the owner's USDC ATA into the vault. Signer: owner.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        instructions::deposit::handle_deposit(ctx, amount)
    }

    /// Moves everything in `owner`'s deposit box (the PDA `["deposit", pool,
    /// owner]`) into the vault and credits it to `owner`. Permissionless: the
    /// box's address decides who is credited, not the caller.
    pub fn sweep_deposit(ctx: Context<SweepDeposit>, owner: Pubkey) -> Result<()> {
        instructions::sweep_deposit::handle_sweep_deposit(ctx, owner)
    }

    /// Credits USDC that already arrived in the vault to `owner`. Signer:
    /// relayer. A fallback for wallets that cannot pay a deposit box (see
    /// `sweep_deposit`).
    pub fn credit_deposit(
        ctx: Context<CreditDeposit>,
        owner: Pubkey,
        amount: u64,
        payment_id: [u8; 32],
    ) -> Result<()> {
        instructions::credit_deposit::handle_credit_deposit(ctx, owner, amount, payment_id)
    }

    /// Withdraws to the owner's ATA. Signer: the owner, or the relayer for a
    /// managed (credited) saver.
    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        instructions::withdraw::handle_withdraw(ctx, amount)
    }

    /// Adds to the prize pot from the funder's ATA. Anyone.
    pub fn fund_prize(ctx: Context<FundPrize>, amount: u64) -> Result<()> {
        instructions::fund_prize::handle_fund_prize(ctx, amount)
    }

    /// Freezes the savers' draw weights and sets the target slot (or postpones
    /// the draw when no money has been held through a draw yet). Permissionless.
    pub fn start_draw(ctx: Context<StartDraw>) -> Result<()> {
        instructions::start_draw::handle_start_draw(ctx)
    }

    /// Picks the winner from two slot hashes: the first blocks at or after
    /// `target_slot` and `target_slot + LEADER_GAP_SLOTS`. Permissionless.
    pub fn draw(ctx: Context<Draw>) -> Result<()> {
        instructions::draw::handle_draw(ctx)
    }

    /// Sets a new target slot once the draw window has passed (exactly when
    /// `draw` fails with `DrawExpired`). Permissionless.
    pub fn rearm_draw(ctx: Context<RearmDraw>) -> Result<()> {
        instructions::rearm_draw::handle_rearm_draw(ctx)
    }

    /// Moves unallocated vault funds (payments that can never be credited)
    /// into the prize pot. Signer: authority.
    pub fn sweep_unallocated(ctx: Context<SweepUnallocated>, amount: u64) -> Result<()> {
        instructions::sweep_unallocated::handle_sweep_unallocated(ctx, amount)
    }

    /// Admin settings. Signer: authority.
    pub fn update_settings(
        ctx: Context<UpdateSettings>,
        draw_interval_secs: Option<i64>,
        relayer: Option<Pubkey>,
        next_draw_at: Option<i64>,
    ) -> Result<()> {
        instructions::update_settings::handle_update_settings(
            ctx,
            draw_interval_secs,
            relayer,
            next_draw_at,
        )
    }
}
