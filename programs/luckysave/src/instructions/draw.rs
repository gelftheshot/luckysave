use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::LuckySaveError,
    events::DrawCompleted,
    randomness::{compute_random, compute_ticket, draw_window, pick_winner, DrawWindow},
    state::{DrawRecord, Pool, PoolStatus, SaverSnapshot},
};

/// Permissionless: the caller pays for the DrawRecord.
#[derive(Accounts)]
pub struct Draw<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED, pool.pool_id.to_le_bytes().as_ref()],
        bump = pool.bump,
    )]
    pub pool: Account<'info, Pool>,

    /// PDA `["draw", pool, u32_le(pool.round + 1)]`: the round this draw completes.
    /// Clients derive it themselves (the IDL cannot express `round + 1`).
    #[account(
        init,
        payer = payer,
        space = 8 + DrawRecord::INIT_SPACE,
        seeds = [DRAW_SEED, pool.key().as_ref(), (pool.round + 1).to_le_bytes().as_ref()],
        bump,
    )]
    pub draw_record: Account<'info, DrawRecord>,

    /// CHECK: Address-constrained to the SlotHashes sysvar. Its raw data is
    /// parsed by `draw_window` (too large to deserialize as a whole).
    #[account(address = SLOT_HASHES_SYSVAR_ID)]
    pub slot_hashes: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handle_draw(ctx: Context<Draw>) -> Result<()> {
    let clock = Clock::get()?;
    let pool_key = ctx.accounts.pool.key();
    let pool = &mut ctx.accounts.pool;

    require!(
        pool.status == PoolStatus::Drawing,
        LuckySaveError::DrawNotReady
    );

    // Two hashes from different leader windows: A, the first block at or
    // after the target slot, and B, the first block at or after
    // `target_slot + LEADER_GAP_SLOTS`. `rearm_draw` uses the same decision.
    let hashes = {
        let data = ctx.accounts.slot_hashes.try_borrow_data()?;
        match draw_window(&data, pool.target_slot, clock.slot)? {
            DrawWindow::Ready(hashes) => hashes,
            DrawWindow::NotReached => return err!(LuckySaveError::TargetSlotNotReached),
            DrawWindow::Expired => return err!(LuckySaveError::DrawExpired),
        }
    };

    let round_next = pool
        .round
        .checked_add(1)
        .ok_or(LuckySaveError::MathOverflow)?;
    let snapshot_total = pool.snapshot_total;
    let random = compute_random(
        &hashes.slot_hash_a,
        &hashes.slot_hash_b,
        &pool_key,
        round_next,
    );
    let ticket = compute_ticket(&random, snapshot_total).ok_or(LuckySaveError::NoSavers)?;

    // The saver list has been frozen since start_draw (deposits, credits and
    // withdrawals fail while Drawing), so these weights still sum to
    // snapshot_total. Snapshot them before the prize is added.
    let weights = pool.draw_weights();
    let savers: Vec<SaverSnapshot> = pool
        .savers
        .iter()
        .zip(&weights)
        .map(|(s, weight)| SaverSnapshot {
            owner: s.owner,
            balance: *weight,
        })
        .collect();
    let winner_index = pick_winner(&weights, ticket).ok_or(LuckySaveError::NoSavers)?;

    // Award: the prize is compounded into the winner's savings.
    let prize = pool.prize_pot;
    let winner = {
        let saver = &mut pool.savers[winner_index];
        saver.balance = saver
            .balance
            .checked_add(prize)
            .ok_or(LuckySaveError::MathOverflow)?;
        saver.total_won = saver
            .total_won
            .checked_add(prize)
            .ok_or(LuckySaveError::MathOverflow)?;
        saver.owner
    };
    pool.total_principal = pool
        .total_principal
        .checked_add(prize)
        .ok_or(LuckySaveError::MathOverflow)?;
    pool.prize_pot = 0;
    // Everything saved now (including the prize, which is not fresh) has been
    // held through a draw, so it all counts in the next one.
    pool.clear_fresh();
    pool.round = round_next;
    pool.last_winner = winner;
    pool.last_prize = prize;
    // Saturating: a finished draw must always reopen the pool.
    pool.next_draw_at = clock.unix_timestamp.saturating_add(pool.draw_interval_secs);
    pool.status = PoolStatus::Open;
    let target_slot = pool.target_slot;

    ctx.accounts.draw_record.set_inner(DrawRecord {
        pool: pool_key,
        round: round_next,
        target_slot,
        hash_slot_a: hashes.hash_slot_a,
        slot_hash_a: hashes.slot_hash_a,
        hash_slot_b: hashes.hash_slot_b,
        slot_hash_b: hashes.slot_hash_b,
        random,
        snapshot_total,
        ticket,
        winner_index: u16::try_from(winner_index).map_err(|_| LuckySaveError::MathOverflow)?,
        winner,
        prize,
        drawn_at: clock.unix_timestamp,
        savers,
    });

    emit!(DrawCompleted {
        round: round_next,
        winner,
        prize,
        ticket,
        hash_slot_a: hashes.hash_slot_a,
        slot_hash_a: hashes.slot_hash_a,
        hash_slot_b: hashes.hash_slot_b,
        slot_hash_b: hashes.slot_hash_b,
    });
    Ok(())
}
