//! LiteSVM integration tests for the LuckySave program.
//! Run `anchor build` (or `cargo build-sbf`) first: they load `target/deploy/luckysave.so`.

mod common;

use {
    anchor_lang::{prelude::Pubkey, Space},
    common::*,
    litesvm::types::TransactionMetadata,
    luckysave::{
        constants::*,
        error::LuckySaveError,
        events::{
            Deposited, DrawCompleted, DrawPostponed, DrawStarted, PrizeFunded, UnallocatedSwept,
            Withdrawn,
        },
        randomness::{compute_random, compute_ticket, pick_winner},
        state::{CreditReceipt, DrawRecord, Pool, PoolStatus},
    },
    sha2::{Digest, Sha256},
    solana_keypair::Keypair,
    solana_signer::Signer,
};

/// Fixed slot hash for the deterministic draw and `docs/draw-test-vector.json`.
const TEST_VECTOR_SLOT_HASH: [u8; 32] = [
    0x77, 0x04, 0x3b, 0x27, 0x74, 0x2d, 0xf2, 0x1a, 0x48, 0x43, 0x37, 0x41, 0x8d, 0x55, 0x5f, 0x7f,
    0x22, 0x98, 0x72, 0xa2, 0xf7, 0x82, 0x5a, 0xcc, 0xe7, 0xaa, 0x27, 0xa8, 0x36, 0x3f, 0xc3, 0xa4,
];

/// A distinct, recognisable hash for any other slot.
fn filler_hash(slot: u64) -> [u8; 32] {
    let mut hash = [0xF1u8; 32];
    hash[..8].copy_from_slice(&slot.to_le_bytes());
    hash
}

fn slot_entries(slots: impl IntoIterator<Item = u64>) -> Vec<(u64, [u8; 32])> {
    slots.into_iter().map(|s| (s, filler_hash(s))).collect()
}

/// With the pool Drawing: produces the target slot (filler hashes), then draws.
fn complete_draw(env: &mut Env, caller: &Keypair) -> (TransactionMetadata, DrawRecord) {
    let pool = env.pool_state();
    assert_eq!(pool.status, PoolStatus::Drawing);
    let (target, round) = (pool.target_slot, pool.round + 1);
    env.set_slot(target + 2);
    env.set_slot_hashes(&slot_entries((target - 2)..=(target + 1)));
    let meta = assert_ok(env.draw(caller));
    let record = env.fetch(&env.draw_record_address(round));
    (meta, record)
}

/// Waits for the draw time, then starts and completes a draw.
fn run_round(env: &mut Env, caller: &Keypair) -> DrawRecord {
    let next_draw_at = env.pool_state().next_draw_at;
    if env.clock().unix_timestamp < next_draw_at {
        env.set_time(next_draw_at);
    }
    assert_ok(env.start_draw(caller));
    complete_draw(env, caller).1
}

/// Re-runs SPEC.md's verification algorithm on a DrawRecord, independently of
/// the program's code, the way the app's "Verify this draw" does.
fn verify_record(env: &Env, record: &DrawRecord) {
    let mut hasher = Sha256::new();
    hasher.update(record.slot_hash);
    hasher.update(env.pool.as_ref());
    hasher.update(record.round.to_le_bytes());
    let random: [u8; 32] = hasher.finalize().into();
    assert_eq!(record.random, random);
    let total: u64 = record.savers.iter().map(|s| s.balance).sum();
    assert_eq!(
        total, record.snapshot_total,
        "snapshot must sum to snapshot_total"
    );
    let ticket = u64::from_le_bytes(random[..8].try_into().unwrap()) % total;
    assert_eq!(record.ticket, ticket);
    let mut running = 0u64;
    let winner_index = record
        .savers
        .iter()
        .position(|s| {
            running += s.balance;
            running > ticket
        })
        .unwrap();
    assert_eq!(record.winner_index as usize, winner_index);
    assert_eq!(record.winner, record.savers[winner_index].owner);
}

/// A pool with one saver and a funded prize whose draw time has come.
fn env_ready_to_draw() -> (Env, Keypair) {
    let mut env = Env::new();
    let alice = env.new_user(10 * USDC);
    assert_ok(env.deposit(&alice, 5 * USDC));
    assert_ok(env.fund_prize(&alice, USDC));
    let next_draw_at = env.pool_state().next_draw_at;
    env.set_time(next_draw_at);
    (env, alice)
}

// ------------------------------------------------------------- initialize

#[test]
fn initialize_pool_creates_pool_and_vault() {
    let mut env = Env::new();
    let pool = env.pool_state();
    let (_, bump) =
        Pubkey::find_program_address(&[POOL_SEED, &POOL_ID.to_le_bytes()], &luckysave::id());
    assert_eq!(pool.pool_id, POOL_ID);
    assert_eq!(pool.authority, env.authority.pubkey());
    assert_eq!(pool.relayer, env.relayer.pubkey());
    assert_eq!(pool.mint, env.mint);
    assert_eq!(pool.vault, env.vault);
    assert_eq!(
        pool.vault,
        env.ata(&env.pool),
        "vault must be ATA(pool PDA, mint)"
    );
    assert_eq!(pool.bump, bump);
    assert_eq!(pool.total_principal, 0);
    assert_eq!(pool.prize_pot, 0);
    assert_eq!(pool.draw_interval_secs, DRAW_INTERVAL_SECS);
    assert_eq!(pool.next_draw_at, START_TS + DRAW_INTERVAL_SECS);
    assert_eq!(pool.status, PoolStatus::Open);
    assert_eq!(pool.round, 0);
    assert!(pool.savers.is_empty());

    let vault = env.token_account(&env.vault);
    assert_eq!(vault.owner, env.pool);
    assert_eq!(vault.mint, env.mint);
    assert_eq!(vault.amount, 0);

    let pool_account = env.svm.get_account(&env.pool).unwrap();
    assert_eq!(pool_account.data.len(), 8 + Pool::INIT_SPACE);

    // The same pool id cannot be initialized twice; another id can.
    let authority = env.authority();
    let relayer = env.relayer.pubkey();
    assert!(env
        .initialize_pool(&authority, POOL_ID, DRAW_INTERVAL_SECS, relayer)
        .is_err());
    assert_ok(env.initialize_pool(&authority, 2, 60, relayer));
    let second: Pool = env.fetch(&pool_address(2));
    assert_eq!(second.pool_id, 2);
    assert_eq!(second.next_draw_at, START_TS + 60);
}

#[test]
fn initialize_pool_accepts_a_vault_ata_created_in_advance() {
    // Anyone can create ATA(pool PDA, mint) before the pool exists (and even
    // send tokens to it); that must not block pool creation.
    let mut env = Env::without_pool();
    let pool = env.pool;
    env.create_ata(&pool);
    env.mint_to(&pool, 3 * USDC);

    let authority = env.authority();
    let relayer = env.relayer.pubkey();
    assert_ok(env.initialize_pool(&authority, POOL_ID, DRAW_INTERVAL_SECS, relayer));
    assert_eq!(env.pool_state().vault, env.vault);
    // The donation is unallocated, so the relayer can credit it.
    let owner = Pubkey::new_from_array([4; 32]);
    let relayer = env.relayer();
    assert_ok(env.credit_deposit(&relayer, &owner, 3 * USDC, [4; 32]));
    env.assert_invariants();
}

// ---------------------------------------------------------------- deposit

#[test]
fn deposit_adds_to_balance_and_vault() {
    let mut env = Env::new();
    let alice = env.new_user(10 * USDC);
    let bob = env.new_user(10 * USDC);

    let meta = assert_ok(env.deposit(&alice, 2 * USDC));
    assert_eq!(env.vault_balance(), 2 * USDC);
    assert_eq!(env.token_balance(&env.ata(&alice.pubkey())), 8 * USDC);
    assert_eq!(env.balance_of(&alice.pubkey()), Some(2 * USDC));
    let deposited = events::<Deposited>(&meta);
    assert_eq!(deposited.len(), 1);
    assert_eq!(deposited[0].owner, alice.pubkey());
    assert_eq!(deposited[0].amount, 2 * USDC);
    assert_eq!(deposited[0].via, 0);

    // A second deposit tops up the same entry; a new saver gets a new entry.
    assert_ok(env.deposit(&alice, MIN_DEPOSIT));
    assert_ok(env.deposit(&bob, USDC));
    let pool = env.pool_state();
    assert_eq!(pool.savers.len(), 2);
    assert_eq!(pool.savers[0].owner, alice.pubkey());
    assert_eq!(pool.savers[0].balance, 2 * USDC + MIN_DEPOSIT);
    assert_eq!(pool.savers[0].total_won, 0);
    assert_eq!(pool.savers[1].owner, bob.pubkey());
    assert_eq!(pool.savers[1].balance, USDC);
    assert_eq!(pool.total_principal, 3 * USDC + MIN_DEPOSIT);
    assert_eq!(env.vault_balance(), 3 * USDC + MIN_DEPOSIT);
    env.assert_invariants();
}

#[test]
fn deposit_below_minimum_fails() {
    let mut env = Env::new();
    let alice = env.new_user(10 * USDC);
    assert_error(
        env.deposit(&alice, MIN_DEPOSIT - 1),
        LuckySaveError::AmountTooSmall,
    );
    assert_error(env.deposit(&alice, 0), LuckySaveError::AmountTooSmall);
    assert_eq!(env.vault_balance(), 0);
    assert!(env.pool_state().savers.is_empty());
    // Exactly the minimum is fine.
    assert_ok(env.deposit(&alice, MIN_DEPOSIT));
    assert_eq!(env.balance_of(&alice.pubkey()), Some(MIN_DEPOSIT));
}

// --------------------------------------------------------- credit_deposit

#[test]
fn credit_deposit_credits_funds_that_arrived() {
    let mut env = Env::new();
    let relayer = env.relayer();
    let pollar_user = env.new_user(5 * USDC);

    // A Pollar `sendPayment` to the pool PDA lands in the vault, unallocated.
    env.transfer_to_vault(&pollar_user, 3 * USDC);
    let payment_id = [7u8; 32];
    let meta = assert_ok(env.credit_deposit(&relayer, &pollar_user.pubkey(), 3 * USDC, payment_id));

    assert_eq!(env.balance_of(&pollar_user.pubkey()), Some(3 * USDC));
    assert_eq!(env.pool_state().total_principal, 3 * USDC);
    let receipt: CreditReceipt = env.fetch(&env.receipt_address(&payment_id));
    assert_eq!(receipt.pool, env.pool);
    assert_eq!(receipt.owner, pollar_user.pubkey());
    assert_eq!(receipt.amount, 3 * USDC);
    assert_eq!(receipt.payment_id, payment_id);
    assert_eq!(receipt.credited_at, START_TS);
    let deposited = events::<Deposited>(&meta);
    assert_eq!(deposited.len(), 1);
    assert_eq!(deposited[0].owner, pollar_user.pubkey());
    assert_eq!(deposited[0].amount, 3 * USDC);
    assert_eq!(deposited[0].via, 1);
    env.assert_invariants();
}

#[test]
fn credit_deposit_without_unallocated_funds_fails() {
    let mut env = Env::new();
    let relayer = env.relayer();
    let owner = Pubkey::new_from_array([9; 32]);

    // Nothing arrived.
    assert_error(
        env.credit_deposit(&relayer, &owner, USDC, [1; 32]),
        LuckySaveError::UnallocatedFundsMissing,
    );

    // Wallet deposits and the prize pot are already allocated.
    let alice = env.new_user(10 * USDC);
    assert_ok(env.deposit(&alice, 5 * USDC));
    assert_ok(env.fund_prize(&alice, USDC));
    assert_error(
        env.credit_deposit(&relayer, &owner, USDC, [2; 32]),
        LuckySaveError::UnallocatedFundsMissing,
    );

    // Only what really arrived can be credited.
    env.transfer_to_vault(&alice, USDC);
    assert_error(
        env.credit_deposit(&relayer, &owner, 2 * USDC, [3; 32]),
        LuckySaveError::UnallocatedFundsMissing,
    );
    // The failed attempt did not consume the payment id.
    assert_ok(env.credit_deposit(&relayer, &owner, USDC, [3; 32]));
    assert_eq!(env.balance_of(&owner), Some(USDC));

    // The minimum applies to credits too.
    env.transfer_to_vault(&alice, MIN_DEPOSIT);
    assert_error(
        env.credit_deposit(&relayer, &owner, MIN_DEPOSIT - 1, [4; 32]),
        LuckySaveError::AmountTooSmall,
    );
    env.assert_invariants();
}

#[test]
fn credit_deposit_replayed_payment_id_is_rejected() {
    let mut env = Env::new();
    let relayer = env.relayer();
    let user = env.new_user(10 * USDC);
    let payment_id = [42u8; 32];

    env.transfer_to_vault(&user, 2 * USDC);
    assert_ok(env.credit_deposit(&relayer, &user.pubkey(), 2 * USDC, payment_id));

    // More unallocated money arrives, so only the receipt can stop the replay.
    env.transfer_to_vault(&user, 2 * USDC);
    let replay = env.credit_deposit(&relayer, &user.pubkey(), 2 * USDC, payment_id);
    // The receipt PDA already exists, so `init` fails inside the system
    // program (SystemError::AccountAlreadyInUse = 0).
    assert_eq!(custom_error_code(&replay), Some(0), "{replay:?}");
    assert_eq!(env.balance_of(&user.pubkey()), Some(2 * USDC));

    // The second payment, with its own id, is credited normally.
    assert_ok(env.credit_deposit(&relayer, &user.pubkey(), 2 * USDC, [43u8; 32]));
    assert_eq!(env.balance_of(&user.pubkey()), Some(4 * USDC));
    env.assert_invariants();
}

#[test]
fn credit_deposit_requires_the_relayer() {
    let mut env = Env::new();
    let mallory = env.new_user(10 * USDC);
    env.transfer_to_vault(&mallory, USDC);
    assert_error(
        env.credit_deposit(&mallory, &mallory.pubkey(), USDC, [5; 32]),
        LuckySaveError::Unauthorized,
    );
    assert_eq!(env.balance_of(&mallory.pubkey()), None);
}

// --------------------------------------------------------------- withdraw

#[test]
fn owner_withdraws_and_empty_saver_is_removed() {
    let mut env = Env::new();
    let alice = env.new_user(10 * USDC);
    let bob = env.new_user(10 * USDC);
    assert_ok(env.deposit(&alice, 4 * USDC));
    assert_ok(env.deposit(&bob, 3 * USDC));

    let meta = assert_ok(env.withdraw(&alice, &alice.pubkey(), USDC));
    assert_eq!(env.balance_of(&alice.pubkey()), Some(3 * USDC));
    assert_eq!(env.token_balance(&env.ata(&alice.pubkey())), 7 * USDC);
    assert_eq!(env.vault_balance(), 6 * USDC);
    assert_eq!(env.pool_state().total_principal, 6 * USDC);
    let withdrawn = events::<Withdrawn>(&meta);
    assert_eq!(withdrawn.len(), 1);
    assert_eq!(withdrawn[0].owner, alice.pubkey());
    assert_eq!(withdrawn[0].amount, USDC);
    assert_eq!(withdrawn[0].by, alice.pubkey());

    assert_error(
        env.withdraw(&alice, &alice.pubkey(), 3 * USDC + 1),
        LuckySaveError::InsufficientBalance,
    );
    assert_error(
        env.withdraw(&alice, &alice.pubkey(), 0),
        LuckySaveError::AmountTooSmall,
    );

    // Withdrawing everything removes the entry (swap_remove).
    assert_ok(env.withdraw(&alice, &alice.pubkey(), 3 * USDC));
    let pool = env.pool_state();
    assert_eq!(pool.savers.len(), 1);
    assert_eq!(pool.savers[0].owner, bob.pubkey());
    assert_eq!(env.token_balance(&env.ata(&alice.pubkey())), 10 * USDC);
    assert_error(
        env.withdraw(&alice, &alice.pubkey(), 1),
        LuckySaveError::SaverNotFound,
    );
    env.assert_invariants();
}

#[test]
fn relayer_withdraws_only_to_the_owners_ata() {
    let mut env = Env::new();
    let relayer = env.relayer();
    // A Pollar-style saver: credited by the relayer, owns no token account yet.
    let sender = env.new_user(10 * USDC);
    let owner = Keypair::new().pubkey();
    env.transfer_to_vault(&sender, 5 * USDC);
    assert_ok(env.credit_deposit(&relayer, &owner, 5 * USDC, [1; 32]));
    let owner_ata = env.ata(&owner);
    assert!(env.svm.get_account(&owner_ata).is_none());

    // Created by a credit, so the relayer may withdraw for it.
    assert!(env.saver(&owner).unwrap().managed);
    let meta = assert_ok(env.withdraw(&relayer, &owner, 2 * USDC));
    // The owner's ATA was created (the relayer paid the rent) and got the funds.
    let ata = env.token_account(&owner_ata);
    assert_eq!(ata.owner, owner);
    assert_eq!(ata.amount, 2 * USDC);
    assert_eq!(env.balance_of(&owner), Some(3 * USDC));
    let withdrawn = events::<Withdrawn>(&meta);
    assert_eq!(withdrawn[0].owner, owner);
    assert_eq!(withdrawn[0].by, relayer.pubkey());

    // The relayer cannot redirect the money to its own token account.
    let relayer_ata = env.create_ata(&relayer.pubkey());
    let redirect = env.withdraw_to(&relayer, &owner, &relayer_ata, USDC);
    assert_custom_error(
        redirect,
        anchor_lang::error::ErrorCode::ConstraintTokenOwner.into(),
        "ConstraintTokenOwner",
    );
    assert_eq!(env.token_balance(&relayer_ata), 0);
    assert_eq!(env.balance_of(&owner), Some(3 * USDC));

    // With the ATA already present, a second relayer withdrawal reuses it.
    assert_ok(env.withdraw(&relayer, &owner, 3 * USDC));
    assert_eq!(env.token_balance(&owner_ata), 5 * USDC);
    assert_eq!(env.balance_of(&owner), None);
    env.assert_invariants();
}

#[test]
fn third_party_cannot_withdraw() {
    let mut env = Env::new();
    let alice = env.new_user(10 * USDC);
    assert_ok(env.deposit(&alice, 5 * USDC));
    let mallory = env.new_user(0);

    // Not even into Alice's own ATA.
    assert_error(
        env.withdraw(&mallory, &alice.pubkey(), USDC),
        LuckySaveError::Unauthorized,
    );
    // Nor into Mallory's account.
    let mallory_ata = env.create_ata(&mallory.pubkey());
    let res = env.withdraw_to(&mallory, &alice.pubkey(), &mallory_ata, USDC);
    assert_custom_error(
        res,
        anchor_lang::error::ErrorCode::ConstraintTokenOwner.into(),
        "ConstraintTokenOwner",
    );
    // Naming herself as the owner finds no savings.
    assert_error(
        env.withdraw(&mallory, &mallory.pubkey(), USDC),
        LuckySaveError::SaverNotFound,
    );

    assert_eq!(env.balance_of(&alice.pubkey()), Some(5 * USDC));
    assert_eq!(env.vault_balance(), 5 * USDC);
    assert_eq!(env.token_balance(&mallory_ata), 0);
}

// ------------------------------------------------------------- fund_prize

#[test]
fn fund_prize_adds_to_the_pot() {
    let mut env = Env::new();
    let funder = env.new_user(10 * USDC);
    let meta = assert_ok(env.fund_prize(&funder, 2 * USDC));
    let pool = env.pool_state();
    assert_eq!(pool.prize_pot, 2 * USDC);
    assert_eq!(pool.total_principal, 0);
    assert_eq!(env.vault_balance(), 2 * USDC);
    let funded = events::<PrizeFunded>(&meta);
    assert_eq!(funded.len(), 1);
    assert_eq!(funded[0].funder, funder.pubkey());
    assert_eq!(funded[0].amount, 2 * USDC);

    assert_error(env.fund_prize(&funder, 0), LuckySaveError::AmountTooSmall);
    assert_ok(env.fund_prize(&funder, 1));
    assert_eq!(env.pool_state().prize_pot, 2 * USDC + 1);
    env.assert_invariants();
}

// ------------------------------------------------------------- start_draw

#[test]
fn start_draw_requires_draw_time_prize_and_savers() {
    let mut env = Env::new();
    let alice = env.new_user(10 * USDC);
    let cranker = env.new_user(0);
    let next_draw_at = env.pool_state().next_draw_at;

    assert_error(env.start_draw(&cranker), LuckySaveError::DrawNotReady);
    env.set_time(next_draw_at - 1);
    assert_error(env.start_draw(&cranker), LuckySaveError::DrawNotReady);

    env.set_time(next_draw_at);
    assert_ok(env.deposit(&alice, 5 * USDC));
    assert_error(env.start_draw(&cranker), LuckySaveError::NoPrize);

    // A prize but no savers.
    let mut empty = Env::new();
    let funder = empty.new_user(10 * USDC);
    assert_ok(empty.fund_prize(&funder, USDC));
    let next_draw_at = empty.pool_state().next_draw_at;
    empty.set_time(next_draw_at);
    assert_error(empty.start_draw(&funder), LuckySaveError::NoSavers);

    // All conditions met.
    assert_ok(env.fund_prize(&alice, USDC));
    let meta = assert_ok(env.start_draw(&cranker));
    let pool = env.pool_state();
    assert_eq!(pool.status, PoolStatus::Drawing);
    assert_eq!(pool.target_slot, START_SLOT + DRAW_DELAY_SLOTS);
    assert_eq!(pool.snapshot_total, 5 * USDC);
    let started = events::<DrawStarted>(&meta);
    assert_eq!(started.len(), 1);
    assert_eq!(started[0].round_next, 1);
    assert_eq!(started[0].target_slot, START_SLOT + DRAW_DELAY_SLOTS);
    assert_eq!(started[0].snapshot_total, 5 * USDC);
}

#[test]
fn drawing_blocks_deposits_withdrawals_and_credits() {
    let (mut env, alice) = env_ready_to_draw();
    let relayer = env.relayer();
    assert_ok(env.start_draw(&alice));

    assert_error(env.deposit(&alice, USDC), LuckySaveError::DrawInProgress);
    assert_error(
        env.withdraw(&alice, &alice.pubkey(), USDC),
        LuckySaveError::DrawInProgress,
    );
    assert_error(
        env.withdraw(&relayer, &alice.pubkey(), USDC),
        LuckySaveError::DrawInProgress,
    );
    env.transfer_to_vault(&alice, USDC);
    assert_error(
        env.credit_deposit(&relayer, &alice.pubkey(), USDC, [1; 32]),
        LuckySaveError::DrawInProgress,
    );
    assert_error(env.start_draw(&alice), LuckySaveError::DrawInProgress);

    let pool = env.pool_state();
    assert_eq!(pool.status, PoolStatus::Drawing);
    assert_eq!(pool.total_principal, 5 * USDC);
    assert_eq!(env.balance_of(&alice.pubkey()), Some(5 * USDC));
}

// ------------------------------------------------------- draw and rearm

#[test]
fn draw_uses_the_slot_hash_window_and_rearm_recovers_an_expired_draw() {
    let (mut env, alice) = env_ready_to_draw();
    let cranker = env.new_user(0);
    assert_ok(env.start_draw(&alice));
    let target = env.pool_state().target_slot;

    // Not before the target slot has passed.
    env.set_slot(target);
    env.set_slot_hashes(&slot_entries((target - 5)..target));
    assert_error(env.draw(&cranker), LuckySaveError::TargetSlotNotReached);

    // The slot advanced, but no block at or after the target is in SlotHashes yet.
    env.set_slot(target + 1);
    assert_error(env.draw(&cranker), LuckySaveError::TargetSlotNotReached);

    // Too early to rearm.
    env.set_slot(target + REARM_AFTER_SLOTS);
    assert_error(env.rearm_draw(&cranker), LuckySaveError::RearmNotAllowed);

    // More than 400 slots later, but the target's hash is still in the window
    // (and its outcome already visible): `draw` must be used, so nobody can
    // re-roll an outcome they dislike.
    let now = target + REARM_AFTER_SLOTS + 50;
    env.set_slot(now);
    env.set_slot_hashes(&slot_entries((now - 512)..now));
    assert_error(env.rearm_draw(&cranker), LuckySaveError::RearmNotAllowed);

    // Too late to draw: the 512-entry window has moved past the target.
    let now = target + 600;
    env.set_slot(now);
    env.set_slot_hashes(&slot_entries((now - 512)..now));
    assert_error(env.draw(&cranker), LuckySaveError::DrawExpired);

    // Rearm picks a new target slot.
    let meta = assert_ok(env.rearm_draw(&cranker));
    let new_target = now + DRAW_DELAY_SLOTS;
    let pool = env.pool_state();
    assert_eq!(pool.status, PoolStatus::Drawing);
    assert_eq!(pool.target_slot, new_target);
    assert_eq!(pool.snapshot_total, 5 * USDC);
    let started = events::<DrawStarted>(&meta);
    assert_eq!(started[0].round_next, 1);
    assert_eq!(started[0].target_slot, new_target);
    assert_error(env.rearm_draw(&cranker), LuckySaveError::RearmNotAllowed);

    // The new target slot was skipped by its leader: the next block's hash is used.
    env.set_slot(new_target + 3);
    env.set_slot_hashes(&[
        (new_target + 2, filler_hash(new_target + 2)),
        (new_target + 1, filler_hash(new_target + 1)),
        (new_target - 1, filler_hash(new_target - 1)),
        (new_target - 2, filler_hash(new_target - 2)),
    ]);
    assert_ok(env.draw(&cranker));
    let record: DrawRecord = env.fetch(&env.draw_record_address(1));
    assert_eq!(record.target_slot, new_target);
    assert_eq!(record.hash_slot, new_target + 1);
    assert_eq!(record.slot_hash, filler_hash(new_target + 1));
    assert_eq!(record.winner, alice.pubkey());
    assert_eq!(env.pool_state().status, PoolStatus::Open);

    // Nothing to draw or rearm while the pool is open.
    assert_error(env.draw(&cranker), LuckySaveError::DrawNotReady);
    assert_error(env.rearm_draw(&cranker), LuckySaveError::RearmNotAllowed);
}

#[test]
fn draw_rejects_a_fake_slot_hashes_account() {
    let (mut env, alice) = env_ready_to_draw();
    assert_ok(env.start_draw(&alice));
    let target = env.pool_state().target_slot;
    env.set_slot(target + 2);
    env.set_slot_hashes(&slot_entries((target - 2)..=(target + 1)));

    let fake = env.vault;
    let res = env.draw_with_slot_hashes_account(&alice, &fake);
    assert_custom_error(
        res,
        anchor_lang::error::ErrorCode::ConstraintAddress.into(),
        "ConstraintAddress",
    );
    assert_eq!(env.pool_state().status, PoolStatus::Drawing);
}

#[test]
fn deterministic_draw_picks_expected_winner_and_writes_test_vector() {
    let mut env = Env::new();
    let deposits = [1_000_000u64, 2_500_000, 4_000_000];
    let savers: Vec<Keypair> = (1..=3u8)
        .map(|seed| env.new_user_from_seed(seed, 10 * USDC))
        .collect();
    for (saver, amount) in savers.iter().zip(deposits) {
        assert_ok(env.deposit(saver, amount));
    }
    let funder = env.new_user(10 * USDC);
    let prize = 750_000;
    assert_ok(env.fund_prize(&funder, prize));

    let next_draw_at = env.pool_state().next_draw_at;
    env.set_time(next_draw_at);
    assert_ok(env.start_draw(&funder));
    let target = env.pool_state().target_slot;
    assert_eq!(target, START_SLOT + DRAW_DELAY_SLOTS);

    // The target slot's hash is fixed, so the outcome is deterministic.
    let slot_hash = TEST_VECTOR_SLOT_HASH;
    let entries: Vec<(u64, [u8; 32])> = ((target - 3)..=(target + 2))
        .map(|slot| {
            (
                slot,
                if slot == target {
                    slot_hash
                } else {
                    filler_hash(slot)
                },
            )
        })
        .collect();
    env.set_slot_hashes(&entries);
    env.set_slot(target + 3);
    let draw_time = next_draw_at + 5;
    env.set_time(draw_time);

    let meta = assert_ok(env.draw(&funder));
    println!(
        "draw with 3 savers: {} compute units",
        meta.compute_units_consumed
    );

    // Expected outcome, computed independently of the program's code.
    let total: u64 = deposits.iter().sum();
    let mut hasher = Sha256::new();
    hasher.update(slot_hash);
    hasher.update(env.pool.as_ref());
    hasher.update(1u32.to_le_bytes());
    let expected_random: [u8; 32] = hasher.finalize().into();
    let expected_ticket = u64::from_le_bytes(expected_random[..8].try_into().unwrap()) % total;
    let mut running = 0;
    let expected_winner = deposits
        .iter()
        .position(|balance| {
            running += balance;
            running > expected_ticket
        })
        .unwrap();
    // Pinned (and cross-checked with an independent JS implementation) so any
    // change to the algorithm, the seeds or the program ID is caught.
    assert_eq!(
        env.pool.to_string(),
        "9NB9vdRewd9AKQG2TRdesiSAQNFf9eytgepsdzZ1ggBP"
    );
    assert_eq!(
        hex(&expected_random),
        "eb24287b0d497360939faf1d31982a5ace1c681e26221fc1766674ebb9163956"
    );
    assert_eq!(expected_ticket, 4_938_251);
    assert_eq!(expected_winner, 2);

    // The program's pure helpers agree.
    assert_eq!(compute_random(&slot_hash, &env.pool, 1), expected_random);
    assert_eq!(
        compute_ticket(&expected_random, total),
        Some(expected_ticket)
    );
    assert_eq!(
        pick_winner(&deposits, expected_ticket),
        Some(expected_winner)
    );

    // The DrawRecord.
    let record: DrawRecord = env.fetch(&env.draw_record_address(1));
    assert_eq!(record.pool, env.pool);
    assert_eq!(record.round, 1);
    assert_eq!(record.target_slot, target);
    assert_eq!(record.hash_slot, target);
    assert_eq!(record.slot_hash, slot_hash);
    assert_eq!(record.random, expected_random);
    assert_eq!(record.snapshot_total, total);
    assert_eq!(record.ticket, expected_ticket);
    assert_eq!(record.winner_index as usize, expected_winner);
    assert_eq!(record.winner, savers[expected_winner].pubkey());
    assert_eq!(record.prize, prize);
    assert_eq!(record.drawn_at, draw_time);
    assert_eq!(record.savers.len(), 3);
    for (i, snapshot) in record.savers.iter().enumerate() {
        assert_eq!(snapshot.owner, savers[i].pubkey());
        assert_eq!(
            snapshot.balance, deposits[i],
            "snapshot is taken before the prize"
        );
    }
    let record_account = env.svm.get_account(&env.draw_record_address(1)).unwrap();
    assert_eq!(record_account.data.len(), 8 + DrawRecord::INIT_SPACE);

    // The prize is compounded into the winner's savings.
    let pool = env.pool_state();
    assert_eq!(pool.status, PoolStatus::Open);
    assert_eq!(pool.round, 1);
    assert_eq!(pool.prize_pot, 0);
    assert_eq!(pool.total_principal, total + prize);
    assert_eq!(pool.last_winner, savers[expected_winner].pubkey());
    assert_eq!(pool.last_prize, prize);
    assert_eq!(pool.next_draw_at, draw_time + DRAW_INTERVAL_SECS);
    for (i, saver) in pool.savers.iter().enumerate() {
        let won = if i == expected_winner { prize } else { 0 };
        assert_eq!(saver.owner, savers[i].pubkey());
        assert_eq!(saver.balance, deposits[i] + won);
        assert_eq!(saver.total_won, won);
    }
    let completed = events::<DrawCompleted>(&meta);
    assert_eq!(completed.len(), 1);
    assert_eq!(completed[0].round, 1);
    assert_eq!(completed[0].winner, savers[expected_winner].pubkey());
    assert_eq!(completed[0].prize, prize);
    assert_eq!(completed[0].ticket, expected_ticket);
    assert_eq!(completed[0].hash_slot, target);
    assert_eq!(completed[0].slot_hash, slot_hash);
    env.assert_invariants();

    write_test_vector(&record);

    // The next round opens one interval later.
    assert_error(env.start_draw(&funder), LuckySaveError::DrawNotReady);

    // The winner can withdraw principal plus prize.
    let winner = &savers[expected_winner];
    assert_ok(env.withdraw(winner, &winner.pubkey(), deposits[expected_winner] + prize));
    assert_eq!(
        env.token_balance(&env.ata(&winner.pubkey())),
        10 * USDC + prize
    );
    assert_eq!(env.vault_balance(), total - deposits[expected_winner]);
    env.assert_invariants();
}

/// Writes `docs/draw-test-vector.json` in the format given in SPEC.md.
fn write_test_vector(record: &DrawRecord) {
    let savers = record
        .savers
        .iter()
        .map(|s| {
            format!(
                "    {{ \"owner\": \"{}\", \"balance\": \"{}\" }}",
                s.owner, s.balance
            )
        })
        .collect::<Vec<_>>()
        .join(",\n");
    let json = format!(
        "{{\n  \"slot_hash\": \"{}\",\n  \"pool\": \"{}\",\n  \"round\": {},\n  \"savers\": [\n{}\n  ],\n  \"snapshot_total\": \"{}\",\n  \"random\": \"{}\",\n  \"ticket\": \"{}\",\n  \"winner_index\": {}\n}}\n",
        hex(&record.slot_hash),
        record.pool,
        record.round,
        savers,
        record.snapshot_total,
        hex(&record.random),
        record.ticket,
        record.winner_index,
    );
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../docs/draw-test-vector.json"
    );
    std::fs::write(path, json).expect("write docs/draw-test-vector.json");
}

// ------------------------------------------------------- update_settings

#[test]
fn update_settings_is_authority_only() {
    let mut env = Env::new();
    let authority = env.authority();
    let old_relayer = env.relayer();
    let mallory = env.new_user(10 * USDC);

    assert_error(
        env.update_settings(&mallory, None, None, Some(0)),
        LuckySaveError::Unauthorized,
    );

    let new_relayer = Keypair::new();
    assert_ok(env.update_settings(
        &authority,
        Some(60),
        Some(new_relayer.pubkey()),
        Some(START_TS),
    ));
    let pool = env.pool_state();
    assert_eq!(pool.draw_interval_secs, 60);
    assert_eq!(pool.relayer, new_relayer.pubkey());
    assert_eq!(pool.next_draw_at, START_TS);

    // `None` leaves a setting unchanged.
    assert_ok(env.update_settings(&authority, None, None, None));
    let pool = env.pool_state();
    assert_eq!(pool.draw_interval_secs, 60);
    assert_eq!(pool.relayer, new_relayer.pubkey());
    assert_eq!(pool.next_draw_at, START_TS);

    // The old relayer lost its rights.
    env.transfer_to_vault(&mallory, USDC);
    assert_error(
        env.credit_deposit(&old_relayer, &mallory.pubkey(), USDC, [8; 32]),
        LuckySaveError::Unauthorized,
    );
}

// --------------------------------------------------------------- capacity

#[test]
fn pool_full_at_64_savers_and_a_full_draw_fits_the_compute_budget() {
    let mut env = Env::new();
    let relayer = env.relayer();
    let funder = env.new_user(1_000 * USDC);
    let owner_for = |i: u8| {
        let mut key = [0xA0u8; 32];
        key[0] = i;
        Pubkey::new_from_array(key)
    };

    for i in 0..MAX_SAVERS as u8 {
        let amount = MIN_DEPOSIT + u64::from(i) * 1_000;
        env.transfer_to_vault(&funder, amount);
        assert_ok(env.credit_deposit(&relayer, &owner_for(i), amount, [i; 32]));
    }
    assert_eq!(env.pool_state().savers.len(), MAX_SAVERS as usize);

    // A 65th saver is refused; existing savers can still add.
    env.transfer_to_vault(&funder, MIN_DEPOSIT);
    assert_error(
        env.credit_deposit(&relayer, &owner_for(200), MIN_DEPOSIT, [200; 32]),
        LuckySaveError::PoolFull,
    );
    let late = env.new_user(10 * USDC);
    assert_error(env.deposit(&late, USDC), LuckySaveError::PoolFull);
    assert_ok(env.credit_deposit(&relayer, &owner_for(0), MIN_DEPOSIT, [201; 32]));
    env.assert_invariants();

    // A Pollar payment from a new saver that arrives while the pool is full
    // cannot be credited; the authority sweeps it into the prize pot so it
    // stays with the savers.
    env.transfer_to_vault(&funder, 2 * USDC);
    assert_error(
        env.credit_deposit(&relayer, &owner_for(202), 2 * USDC, [202; 32]),
        LuckySaveError::PoolFull,
    );
    let authority = env.authority();
    assert_ok(env.sweep_unallocated(&authority, 2 * USDC));
    assert_eq!(env.pool_state().prize_pot, 2 * USDC);
    env.assert_invariants();

    // Worst case draw: 64 savers and a full 512-entry SlotHashes window.
    assert_ok(env.fund_prize(&funder, USDC));
    let next_draw_at = env.pool_state().next_draw_at;
    env.set_time(next_draw_at);
    assert_ok(env.start_draw(&funder));
    let target = env.pool_state().target_slot;
    let now = target + 50;
    env.set_slot(now);
    env.set_slot_hashes(&slot_entries((now - 512)..now));
    let meta = assert_ok(env.draw(&funder));
    println!(
        "draw with 64 savers and 512 slot hashes: {} compute units",
        meta.compute_units_consumed
    );
    assert!(meta.compute_units_consumed < 200_000);

    let record: DrawRecord = env.fetch(&env.draw_record_address(1));
    assert_eq!(record.savers.len(), MAX_SAVERS as usize);
    assert_eq!(record.hash_slot, target);
    assert_eq!(record.prize, 3 * USDC);
    verify_record(&env, &record);
    let balances: Vec<u64> = record.savers.iter().map(|s| s.balance).collect();
    assert_eq!(balances.iter().sum::<u64>(), record.snapshot_total);
    assert_eq!(
        pick_winner(&balances, record.ticket),
        Some(record.winner_index as usize)
    );
    assert_eq!(
        record.ticket,
        compute_ticket(&record.random, record.snapshot_total).unwrap()
    );
    env.assert_invariants();
}

// ------------------------------------------- security review: draw schedule

#[test]
fn initialize_pool_rejects_out_of_range_draw_intervals() {
    let mut env = Env::without_pool();
    let authority = env.authority();
    let relayer = env.relayer.pubkey();
    for bad in [
        i64::MIN,
        -3_600,
        0,
        1,
        MIN_DRAW_INTERVAL_SECS - 1,
        MAX_DRAW_INTERVAL_SECS + 1,
        i64::MAX,
    ] {
        assert_error(
            env.initialize_pool(&authority, POOL_ID, bad, relayer),
            LuckySaveError::InvalidDrawInterval,
        );
    }
    assert!(env.svm.get_account(&env.pool).is_none());

    // Both bounds are inclusive.
    assert_ok(env.initialize_pool(&authority, POOL_ID, MIN_DRAW_INTERVAL_SECS, relayer));
    assert_ok(env.initialize_pool(&authority, 2, MAX_DRAW_INTERVAL_SECS, relayer));
    let longest: Pool = env.fetch(&pool_address(2));
    assert_eq!(longest.draw_interval_secs, MAX_DRAW_INTERVAL_SECS);
    assert_eq!(longest.next_draw_at, START_TS + MAX_DRAW_INTERVAL_SECS);
}

#[test]
fn update_settings_rejects_out_of_range_schedules() {
    let mut env = Env::new();
    let authority = env.authority();
    for bad in [
        i64::MIN,
        -3_600,
        0,
        MIN_DRAW_INTERVAL_SECS - 1,
        MAX_DRAW_INTERVAL_SECS + 1,
        i64::MAX,
    ] {
        assert_error(
            env.update_settings(&authority, Some(bad), None, None),
            LuckySaveError::InvalidDrawInterval,
        );
    }
    let latest = START_TS + MAX_DRAW_INTERVAL_SECS;
    for bad in [latest + 1, i64::MAX] {
        assert_error(
            env.update_settings(&authority, None, None, Some(bad)),
            LuckySaveError::NextDrawTooFar,
        );
    }
    let pool = env.pool_state();
    assert_eq!(pool.draw_interval_secs, DRAW_INTERVAL_SECS);
    assert_eq!(pool.next_draw_at, START_TS + DRAW_INTERVAL_SECS);

    // The bounds are inclusive, and a past time still makes the draw due now.
    assert_ok(env.update_settings(&authority, Some(MAX_DRAW_INTERVAL_SECS), None, Some(latest)));
    assert_eq!(env.pool_state().next_draw_at, latest);
    assert_ok(env.update_settings(&authority, Some(MIN_DRAW_INTERVAL_SECS), None, Some(0)));
    let pool = env.pool_state();
    assert_eq!(pool.draw_interval_secs, MIN_DRAW_INTERVAL_SECS);
    assert_eq!(pool.next_draw_at, 0);
}

#[test]
fn a_finished_draw_cannot_be_restarted_in_the_same_transaction() {
    // The reviewers' griefing loop needed an interval <= 0: one transaction of
    // [draw, fund_prize(1), start_draw] left the pool Drawing, so withdrawals
    // always failed. With the shortest allowed interval the restart fails.
    let (mut env, alice) = env_ready_to_draw();
    let authority = env.authority();
    assert_ok(env.update_settings(&authority, Some(MIN_DRAW_INTERVAL_SECS), None, None));
    assert_ok(env.start_draw(&alice));
    let target = env.pool_state().target_slot;
    env.set_slot(target + 2);
    env.set_slot_hashes(&slot_entries((target - 2)..=(target + 1)));

    let ixs = [
        env.draw_ix(&alice.pubkey(), 1, &SLOT_HASHES_SYSVAR_ID),
        env.fund_prize_ix(&alice.pubkey(), 1),
        env.start_draw_ix(),
    ];
    assert_error(
        env.send_ixs(&ixs, &alice, &[&alice]),
        LuckySaveError::DrawNotReady,
    );
    assert_eq!(env.pool_state().status, PoolStatus::Drawing);

    // The draw on its own reopens the pool for at least the minimum interval.
    assert_ok(env.draw(&alice));
    let now = env.clock().unix_timestamp;
    let pool = env.pool_state();
    assert_eq!(pool.status, PoolStatus::Open);
    assert_eq!(pool.next_draw_at, now + MIN_DRAW_INTERVAL_SECS);
    assert_ok(env.fund_prize(&alice, 1));
    assert_error(env.start_draw(&alice), LuckySaveError::DrawNotReady);
    assert_ok(env.withdraw(&alice, &alice.pubkey(), 6 * USDC));
    env.assert_invariants();
}

#[test]
fn a_draw_completes_with_the_longest_interval() {
    // The reviewers' freeze: update_settings(i64::MAX) during a draw made
    // `draw` overflow, so the pool stayed Drawing and principal was frozen.
    let (mut env, alice) = env_ready_to_draw();
    let authority = env.authority();
    assert_ok(env.start_draw(&alice));
    assert_error(
        env.update_settings(&authority, Some(i64::MAX), None, Some(0)),
        LuckySaveError::InvalidDrawInterval,
    );
    assert_ok(env.update_settings(&authority, Some(MAX_DRAW_INTERVAL_SECS), None, None));

    let (_, record) = complete_draw(&mut env, &alice);
    assert_eq!(record.winner, alice.pubkey());
    let now = env.clock().unix_timestamp;
    let pool = env.pool_state();
    assert_eq!(pool.status, PoolStatus::Open);
    assert_eq!(pool.next_draw_at, now + MAX_DRAW_INTERVAL_SECS);
    assert_ok(env.withdraw(&alice, &alice.pubkey(), 6 * USDC));
    env.assert_invariants();
}

// --------------------------------------------- security review: relayer power

#[test]
fn relayer_cannot_withdraw_wallet_savers_even_when_the_authority_is_the_relayer() {
    let mut env = Env::new();
    let relayer = env.relayer();
    let authority = env.authority();
    let alice = env.new_user(100 * USDC);
    let bob = env.new_user(100 * USDC);
    assert_ok(env.deposit(&alice, 60 * USDC));
    assert_ok(env.deposit(&bob, 40 * USDC));
    assert!(!env.saver(&alice.pubkey()).unwrap().managed);
    assert!(!env.saver(&bob.pubkey()).unwrap().managed);
    assert_error(
        env.withdraw(&relayer, &alice.pubkey(), 60 * USDC),
        LuckySaveError::Unauthorized,
    );

    // The reviewers' attack: the authority stakes the minimum, then in one
    // transaction makes itself relayer, makes the draw due, force-withdraws
    // every other saver and starts the draw so that it is the only entrant.
    env.mint_to(&authority.pubkey(), 10 * USDC);
    assert_ok(env.deposit(&authority, MIN_DEPOSIT));
    assert_ok(env.fund_prize(&authority, 5 * USDC));
    let (alice_ata, bob_ata) = (env.ata(&alice.pubkey()), env.ata(&bob.pubkey()));
    let ixs = [
        env.update_settings_ix(&authority.pubkey(), None, Some(authority.pubkey()), Some(0)),
        env.withdraw_ix(&authority.pubkey(), &alice.pubkey(), &alice_ata, 60 * USDC),
        env.withdraw_ix(&authority.pubkey(), &bob.pubkey(), &bob_ata, 40 * USDC),
        env.start_draw_ix(),
    ];
    assert_error(
        env.send_ixs(&ixs, &authority, &[&authority]),
        LuckySaveError::Unauthorized,
    );
    let pool = env.pool_state();
    assert_eq!(pool.status, PoolStatus::Open);
    assert_eq!(pool.relayer, relayer.pubkey());
    assert_eq!(env.balance_of(&alice.pubkey()), Some(60 * USDC));
    assert_eq!(env.balance_of(&bob.pubkey()), Some(40 * USDC));

    // Even as the relayer, the authority cannot touch wallet savers.
    assert_ok(env.update_settings(&authority, None, Some(authority.pubkey()), None));
    assert_error(
        env.withdraw(&authority, &bob.pubkey(), 40 * USDC),
        LuckySaveError::Unauthorized,
    );
    // The owners still can.
    assert_ok(env.withdraw(&alice, &alice.pubkey(), 60 * USDC));
    assert_eq!(env.token_balance(&alice_ata), 100 * USDC);
    env.assert_invariants();
}

#[test]
fn only_savers_created_by_a_credit_are_managed() {
    let mut env = Env::new();
    let relayer = env.relayer();
    let sender = env.new_user(100 * USDC);

    // A Pollar saver: created by credit_deposit, so the relayer may act for it.
    let pollar = Keypair::new().pubkey();
    env.transfer_to_vault(&sender, 3 * USDC);
    assert_ok(env.credit_deposit(&relayer, &pollar, 3 * USDC, [1; 32]));
    assert!(env.saver(&pollar).unwrap().managed);
    env.transfer_to_vault(&sender, USDC);
    assert_ok(env.credit_deposit(&relayer, &pollar, USDC, [2; 32]));
    assert!(env.saver(&pollar).unwrap().managed);
    assert_ok(env.withdraw(&relayer, &pollar, USDC));
    assert_eq!(env.balance_of(&pollar), Some(3 * USDC));

    // A wallet saver who is also credited stays theirs alone.
    let dave = env.new_user(10 * USDC);
    assert_ok(env.deposit(&dave, 2 * USDC));
    env.transfer_to_vault(&sender, USDC);
    assert_ok(env.credit_deposit(&relayer, &dave.pubkey(), USDC, [3; 32]));
    assert!(!env.saver(&dave.pubkey()).unwrap().managed);
    assert_error(
        env.withdraw(&relayer, &dave.pubkey(), USDC),
        LuckySaveError::Unauthorized,
    );

    // Crediting a wallet user's address before their first deposit does not
    // give the relayer power over them: a deposit signed by the owner makes
    // the entry theirs alone.
    let carol = env.new_user(10 * USDC);
    env.transfer_to_vault(&sender, USDC);
    assert_ok(env.credit_deposit(&relayer, &carol.pubkey(), USDC, [4; 32]));
    assert!(env.saver(&carol.pubkey()).unwrap().managed);
    assert_ok(env.deposit(&carol, 5 * USDC));
    assert!(!env.saver(&carol.pubkey()).unwrap().managed);
    assert_error(
        env.withdraw(&relayer, &carol.pubkey(), 6 * USDC),
        LuckySaveError::Unauthorized,
    );
    assert_ok(env.withdraw(&carol, &carol.pubkey(), 6 * USDC));
    assert_eq!(env.token_balance(&env.ata(&carol.pubkey())), 11 * USDC);
    env.assert_invariants();
}

// ------------------------------------------------- security review: dust

#[test]
fn withdrawals_cannot_leave_dust_behind() {
    let mut env = Env::new();
    let relayer = env.relayer();
    let alice = env.new_user(10 * USDC);
    assert_ok(env.deposit(&alice, 3 * USDC));

    // The reviewers' pool-filling attack kept each slot with 1 base unit.
    assert_error(
        env.withdraw(&alice, &alice.pubkey(), 3 * USDC - 1),
        LuckySaveError::RemainderTooSmall,
    );
    assert_error(
        env.withdraw(&alice, &alice.pubkey(), 2 * USDC + 1),
        LuckySaveError::RemainderTooSmall,
    );
    assert_eq!(env.balance_of(&alice.pubkey()), Some(3 * USDC));

    // Leaving exactly the minimum, or nothing, is fine.
    assert_ok(env.withdraw(&alice, &alice.pubkey(), 2 * USDC));
    assert_eq!(env.balance_of(&alice.pubkey()), Some(MIN_DEPOSIT));
    assert_ok(env.withdraw(&alice, &alice.pubkey(), MIN_DEPOSIT));
    assert_eq!(env.balance_of(&alice.pubkey()), None);
    assert!(env.pool_state().savers.is_empty());

    // The same rule applies when the relayer withdraws for a managed saver.
    let pollar = Keypair::new().pubkey();
    env.transfer_to_vault(&alice, 2 * USDC);
    assert_ok(env.credit_deposit(&relayer, &pollar, 2 * USDC, [1; 32]));
    assert_error(
        env.withdraw(&relayer, &pollar, 2 * USDC - 1),
        LuckySaveError::RemainderTooSmall,
    );
    assert_ok(env.withdraw(&relayer, &pollar, 2 * USDC));
    assert_eq!(env.token_balance(&env.ata(&pollar)), 2 * USDC);
    env.assert_invariants();
}

// ------------------------------------- security review: just-in-time money

#[test]
fn a_deposit_made_since_the_last_draw_does_not_count_in_the_next_one() {
    let mut env = Env::new();
    let alice = env.new_user(100 * USDC);
    let whale = env.new_user(10_000 * USDC);
    let funder = env.new_user(100 * USDC);

    // Round 0: there is no earlier draw to hold money through, so every
    // deposit counts in draw 1.
    assert_ok(env.deposit(&alice, 10 * USDC));
    assert_eq!(env.saver(&alice.pubkey()).unwrap().fresh, 0);
    assert_ok(env.fund_prize(&funder, USDC));
    let first = run_round(&mut env, &funder);
    assert_eq!(first.winner, alice.pubkey());
    // The compounded prize is held money, not fresh.
    let saver = env.saver(&alice.pubkey()).unwrap();
    assert_eq!((saver.balance, saver.fresh), (11 * USDC, 0));

    // The reviewers' attack: at the draw time, a whale deposits and starts the
    // draw in one transaction, then withdraws right after the draw.
    assert_ok(env.fund_prize(&funder, 5 * USDC));
    let next_draw_at = env.pool_state().next_draw_at;
    env.set_time(next_draw_at);
    let ixs = [
        env.deposit_ix(&whale.pubkey(), 10_000 * USDC),
        env.start_draw_ix(),
    ];
    let meta = assert_ok(env.send_ixs(&ixs, &whale, &[&whale]));
    let pool = env.pool_state();
    assert_eq!(pool.status, PoolStatus::Drawing);
    // Only money held through draw 1 counts.
    assert_eq!(pool.snapshot_total, 11 * USDC);
    assert_eq!(events::<DrawStarted>(&meta)[0].snapshot_total, 11 * USDC);
    let saver = env.saver(&whale.pubkey()).unwrap();
    assert_eq!(
        (saver.balance, saver.fresh, saver.draw_weight()),
        (10_000 * USDC, 10_000 * USDC, 0)
    );
    env.assert_invariants();

    // The whale holds no tickets, so Alice wins whatever the slot hash. The
    // record stores the weights the draw used, so the app's verifier
    // reproduces it unchanged.
    let (_, record) = complete_draw(&mut env, &whale);
    assert_eq!(record.round, 2);
    assert_eq!(record.winner, alice.pubkey());
    assert_eq!(record.prize, 5 * USDC);
    let weights: Vec<(Pubkey, u64)> = record.savers.iter().map(|s| (s.owner, s.balance)).collect();
    assert_eq!(
        weights,
        vec![(alice.pubkey(), 11 * USDC), (whale.pubkey(), 0)]
    );
    verify_record(&env, &record);

    // After the draw the whale's money counts from the next draw on; leaving
    // now returns exactly what it put in.
    assert_eq!(env.saver(&whale.pubkey()).unwrap().fresh, 0);
    assert_ok(env.withdraw(&whale, &whale.pubkey(), 10_000 * USDC));
    assert_eq!(env.token_balance(&env.ata(&whale.pubkey())), 10_000 * USDC);
    assert_eq!(env.balance_of(&alice.pubkey()), Some(16 * USDC));
    env.assert_invariants();
}

#[test]
fn credits_are_fresh_and_withdrawals_take_fresh_money_first() {
    let mut env = Env::new();
    let relayer = env.relayer();
    let alice = env.new_user(100 * USDC);
    let funder = env.new_user(100 * USDC);
    let pollar = Keypair::new().pubkey();
    assert_ok(env.deposit(&alice, 10 * USDC));
    env.transfer_to_vault(&funder, 4 * USDC);
    assert_ok(env.credit_deposit(&relayer, &pollar, 4 * USDC, [1; 32]));
    assert_ok(env.fund_prize(&funder, USDC));
    run_round(&mut env, &funder);
    let held_alice = env.balance_of(&alice.pubkey()).unwrap();
    let held_pollar = env.balance_of(&pollar).unwrap();
    assert_eq!(held_alice + held_pollar, 15 * USDC);

    // Credited money after the first draw is fresh too.
    env.transfer_to_vault(&funder, 2 * USDC);
    assert_ok(env.credit_deposit(&relayer, &pollar, 2 * USDC, [2; 32]));
    let saver = env.saver(&pollar).unwrap();
    assert_eq!((saver.fresh, saver.draw_weight()), (2 * USDC, held_pollar));

    // Fresh money leaves first, so a withdrawal never costs more weight than needed.
    assert_ok(env.deposit(&alice, 5 * USDC));
    let saver = env.saver(&alice.pubkey()).unwrap();
    assert_eq!(
        (saver.balance, saver.fresh),
        (held_alice + 5 * USDC, 5 * USDC)
    );
    assert_ok(env.withdraw(&alice, &alice.pubkey(), 3 * USDC));
    let saver = env.saver(&alice.pubkey()).unwrap();
    assert_eq!(
        (saver.balance, saver.fresh),
        (held_alice + 2 * USDC, 2 * USDC)
    );
    assert_eq!(saver.draw_weight(), held_alice);
    assert_ok(env.withdraw(&alice, &alice.pubkey(), 4 * USDC));
    let saver = env.saver(&alice.pubkey()).unwrap();
    assert_eq!((saver.balance, saver.fresh), (held_alice - 2 * USDC, 0));
    assert_eq!(saver.draw_weight(), held_alice - 2 * USDC);
    let pool = env.pool_state();
    assert_eq!(
        pool.total_draw_weight().unwrap(),
        held_alice - 2 * USDC + held_pollar
    );
    env.assert_invariants();

    // The next draw is weighted by exactly that, then nothing is fresh.
    assert_ok(env.fund_prize(&funder, USDC));
    let record = run_round(&mut env, &funder);
    assert_eq!(record.snapshot_total, held_alice - 2 * USDC + held_pollar);
    verify_record(&env, &record);
    assert!(env.pool_state().savers.iter().all(|s| s.fresh == 0));
    env.assert_invariants();
}

#[test]
fn a_draw_with_no_held_money_is_postponed_instead_of_blocked() {
    let mut env = Env::new();
    let alice = env.new_user(100 * USDC);
    let bob = env.new_user(100 * USDC);
    let funder = env.new_user(100 * USDC);
    assert_ok(env.deposit(&alice, 10 * USDC));
    assert_ok(env.fund_prize(&funder, USDC));
    run_round(&mut env, &funder);

    // Everyone who held money through draw 1 leaves; Bob arrives after it.
    assert_ok(env.withdraw(&alice, &alice.pubkey(), 11 * USDC));
    assert_ok(env.deposit(&bob, 5 * USDC));
    assert_ok(env.fund_prize(&funder, 2 * USDC));
    let pool = env.pool_state();
    assert_eq!(pool.total_draw_weight().unwrap(), 0);
    let next_draw_at = pool.next_draw_at;
    env.set_time(next_draw_at);

    // Failing would block every later draw (fresh money only matures when a
    // draw completes), so start_draw postpones by one interval instead and
    // makes Bob's money count.
    let meta = assert_ok(env.start_draw(&funder));
    let pool = env.pool_state();
    assert_eq!(pool.status, PoolStatus::Open);
    assert_eq!(pool.round, 1);
    assert_eq!(pool.prize_pot, 2 * USDC);
    assert_eq!(pool.next_draw_at, next_draw_at + DRAW_INTERVAL_SECS);
    assert_eq!(env.saver(&bob.pubkey()).unwrap().fresh, 0);
    assert!(events::<DrawStarted>(&meta).is_empty());
    let postponed = events::<DrawPostponed>(&meta);
    assert_eq!(postponed.len(), 1);
    assert_eq!(postponed[0].round_next, 2);
    assert_eq!(postponed[0].next_draw_at, next_draw_at + DRAW_INTERVAL_SECS);
    assert_error(env.start_draw(&funder), LuckySaveError::DrawNotReady);

    // Money arriving now must still wait a full draw.
    let whale = env.new_user(1_000 * USDC);
    assert_ok(env.deposit(&whale, 1_000 * USDC));
    let record = run_round(&mut env, &funder);
    assert_eq!(record.round, 2);
    assert_eq!(record.snapshot_total, 5 * USDC);
    assert_eq!(record.winner, bob.pubkey());
    verify_record(&env, &record);
    env.assert_invariants();
}

// ------------------------------------------- security review: stuck payments

#[test]
fn sweep_unallocated_moves_stuck_payments_into_the_prize_pot() {
    let mut env = Env::new();
    let relayer = env.relayer();
    let authority = env.authority();
    let alice = env.new_user(10 * USDC);
    assert_ok(env.deposit(&alice, 5 * USDC));
    assert_ok(env.fund_prize(&alice, USDC));

    // A Pollar payment below the minimum reached the vault but can never be credited.
    let pollar = env.new_user(10 * USDC);
    let stuck = MIN_DEPOSIT / 2;
    env.transfer_to_vault(&pollar, stuck);
    assert_error(
        env.credit_deposit(&relayer, &pollar.pubkey(), stuck, [1; 32]),
        LuckySaveError::AmountTooSmall,
    );

    // Only the authority may sweep, and never more than what is unallocated:
    // principal and the prize pot cannot be touched.
    assert_error(
        env.sweep_unallocated(&relayer, stuck),
        LuckySaveError::Unauthorized,
    );
    assert_error(
        env.sweep_unallocated(&pollar, stuck),
        LuckySaveError::Unauthorized,
    );
    assert_error(
        env.sweep_unallocated(&authority, stuck + 1),
        LuckySaveError::UnallocatedFundsMissing,
    );
    assert_error(
        env.sweep_unallocated(&authority, 0),
        LuckySaveError::AmountTooSmall,
    );

    let vault_before = env.vault_balance();
    let meta = assert_ok(env.sweep_unallocated(&authority, stuck));
    let pool = env.pool_state();
    assert_eq!(pool.prize_pot, USDC + stuck);
    assert_eq!(pool.total_principal, 5 * USDC);
    assert_eq!(
        env.vault_balance(),
        vault_before,
        "nothing leaves the vault"
    );
    assert_eq!(env.vault_balance(), pool.total_principal + pool.prize_pot);
    let swept = events::<UnallocatedSwept>(&meta);
    assert_eq!(swept.len(), 1);
    assert_eq!(swept[0].by, authority.pubkey());
    assert_eq!(swept[0].amount, stuck);
    assert_error(
        env.sweep_unallocated(&authority, 1),
        LuckySaveError::UnallocatedFundsMissing,
    );
    env.assert_invariants();

    // Not while a draw is in progress (its winner may already be known).
    env.transfer_to_vault(&pollar, 1);
    let next_draw_at = env.pool_state().next_draw_at;
    env.set_time(next_draw_at);
    assert_ok(env.start_draw(&alice));
    assert_error(
        env.sweep_unallocated(&authority, 1),
        LuckySaveError::DrawInProgress,
    );

    // The swept money is paid out with the prize.
    let (_, record) = complete_draw(&mut env, &alice);
    assert_eq!(record.prize, USDC + stuck);
    assert_eq!(env.balance_of(&alice.pubkey()), Some(6 * USDC + stuck));
    env.assert_invariants();
}
