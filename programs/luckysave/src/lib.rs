//! LuckySave: no-loss prize savings on Solana.
//!
//! Savers deposit USDC; the pool's yield funds a prize; a provably fair draw
//! adds the prize to one saver's balance, weighted by the money they held
//! since the previous draw. Principal can always be withdrawn, and only to its
//! owner. See `docs/SPEC.md`.
//!
//! Fair Grants (the second pillar): sponsors post grants, people apply for
//! free, the applicant list is locked before any random number exists, and
//! the same two-leader draw picks and pays the recipients. See `fair` and
//! docs/SPEC.md, "Fair Grants".

pub mod constants;
pub mod error;
pub mod events;
pub mod fair;
pub mod instructions;
pub mod randomness;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use events::*;
pub use fair::*;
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

    // ------------------------------------------------------- Fair Grants

    /// Posts a grant draw: the FairDraw PDA `["fair", organizer,
    /// u64_le(draw_id)]` and its vault ATA. Permissionless; the signer
    /// becomes the organizer. `name`: trimmed, 1 to 32 bytes
    /// (`InvalidFairName`); `criteria`: trimmed, at most 200 bytes
    /// (`InvalidCriteria`); `amount_per_winner`: USDC base units, 0 =
    /// allocation only; `winners_wanted`: 1 to 20; `closes_at`: unix seconds,
    /// in the future and at most 365 days ahead (`InvalidDeadline`);
    /// `relayer`: the key that must co-sign every entry (the app's server
    /// key; an organizer who wants no server names its own key).
    #[allow(clippy::too_many_arguments)]
    pub fn create_fair_draw(
        ctx: Context<CreateFairDraw>,
        draw_id: u64,
        name: String,
        criteria: String,
        amount_per_winner: u64,
        winners_wanted: u8,
        closes_at: i64,
        relayer: Pubkey,
    ) -> Result<()> {
        instructions::create_fair_draw::handle_create_fair_draw(
            ctx,
            draw_id,
            name,
            criteria,
            amount_per_winner,
            winners_wanted,
            closes_at,
            relayer,
        )
    }

    /// Adds USDC from the funder's ATA to the grant vault. Anyone, while Open.
    /// Leftovers, and the whole balance of a draw nobody is on at the
    /// deadline, go to the organizer at close.
    pub fn fund_fair_draw(ctx: Context<FundFairDraw>, amount: u64) -> Result<()> {
        instructions::fund_fair_draw::handle_fund_fair_draw(ctx, amount)
    }

    /// Applies `entrant`, for free. Signer: the entrant itself (via 0) or the
    /// draw's relayer (via 1, for verified Google sign-ins), and in both cases
    /// the draw's relayer co-signs (`relayer`). Before `closes_at`.
    pub fn enter_fair_draw(ctx: Context<EnterFairDraw>, entrant: Pubkey) -> Result<()> {
        instructions::enter_fair_draw::handle_enter_fair_draw(ctx, entrant)
    }

    /// Removes an applicant before `closes_at`, with the hash of the
    /// published reason (emitted in `EntrantRemoved`). Signer: organizer.
    pub fn remove_entrant(
        ctx: Context<RemoveEntrant>,
        entrant: Pubkey,
        reason_hash: [u8; 32],
    ) -> Result<()> {
        instructions::remove_entrant::handle_remove_entrant(ctx, entrant, reason_hash)
    }

    /// Locks the applicant list (`list_hash`) and sets the target slot, at or
    /// after the deadline. Lowers `winners_wanted` to the grants the vault can
    /// pay, if fewer. Permissionless.
    pub fn commit_fair_draw(ctx: Context<CommitFairDraw>) -> Result<()> {
        instructions::commit_fair_draw::handle_commit_fair_draw(ctx)
    }

    /// Picks the recipients from two slot hashes (the first blocks at or after
    /// `target_slot` and `target_slot + LEADER_GAP_SLOTS`). Permissionless.
    pub fn reveal_fair_draw(ctx: Context<RevealFairDraw>) -> Result<()> {
        instructions::reveal_fair_draw::handle_reveal_fair_draw(ctx)
    }

    /// Sets a new target slot once the reveal window has passed (exactly when
    /// `reveal_fair_draw` fails with `RevealExpired`). Permissionless.
    pub fn rearm_fair_draw(ctx: Context<RearmFairDraw>) -> Result<()> {
        instructions::rearm_fair_draw::handle_rearm_fair_draw(ctx)
    }

    /// Pays the recipient at `winner_index` (pick order) `amount_per_winner`
    /// from the vault, into ATA(recipient, mint), created if missing (paid by
    /// the caller). Once per recipient. Permissionless.
    pub fn pay_fair_winner(ctx: Context<PayFairWinner>, winner_index: u8) -> Result<()> {
        instructions::pay_fair_winner::handle_pay_fair_winner(ctx, winner_index)
    }

    /// Returns the vault's leftover to the organizer's ATA and marks the draw
    /// Closed: once every recipient is paid (at once for allocation-only
    /// draws), `FAIR_PAYOUT_GRACE_SECS` after the pick even with some unpaid,
    /// or after the deadline if nobody is on the list. Signer: organizer.
    pub fn close_fair_draw(ctx: Context<CloseFairDraw>) -> Result<()> {
        instructions::close_fair_draw::handle_close_fair_draw(ctx)
    }
}
