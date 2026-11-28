//! LiteSVM integration tests for Fair Grants (the FairDraw instructions).
//! Run `anchor build` (or `cargo build-sbf`) first: they load `target/deploy/luckysave.so`.
#![allow(clippy::result_large_err)]

mod common;

use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{instruction::Instruction, system_program},
        InstructionData, Space, ToAccountMetas,
    },
    anchor_spl::{associated_token, token::spl_token},
    common::*,
    litesvm::types::TransactionMetadata,
    luckysave::{
        constants::*,
        error::LuckySaveError,
        events::{
            EntrantRemoved, FairDrawClosed, FairDrawCommitted, FairDrawCreated, FairDrawFunded,
            FairDrawRevealed, FairEntered, FairWinnerPaid,
        },
        fair::{FairDraw, FairEntrant, FairStatus},
    },
    sha2::{Digest, Sha256},
    solana_keypair::Keypair,
    solana_signer::Signer,
};

const DRAW_ID: u64 = 1;
const GRANT: u64 = 50 * USDC;
const CLOSES_AT: i64 = START_TS + 3_600;
const NAME: &str = "3 study grants";
const CRITERIA: &str = "First-year students in Addis Ababa";

// ------------------------------------------------------------------ helpers

fn fair_address(organizer: &Pubkey, draw_id: u64) -> Pubkey {
    Pubkey::find_program_address(
        &[FAIR_SEED, organizer.as_ref(), &draw_id.to_le_bytes()],
        &luckysave::id(),
    )
    .0
}

fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part);
    }
    hasher.finalize().into()
}

fn wallet(i: u16) -> Pubkey {
    let mut key = [0xB0u8; 32];
    key[..2].copy_from_slice(&i.to_le_bytes());
    Pubkey::new_from_array(key)
}

/// The arguments of `create_fair_draw`.
#[derive(Clone, Debug)]
struct FairArgs {
    draw_id: u64,
    name: String,
    criteria: String,
    amount_per_winner: u64,
    winners_wanted: u8,
    closes_at: i64,
    relayer: Pubkey,
}

impl FairArgs {
    /// "3 study grants of $50", closing an hour after `START_TS`.
    fn grants(env: &Env) -> Self {
        Self {
            draw_id: DRAW_ID,
            name: NAME.to_string(),
            criteria: CRITERIA.to_string(),
            amount_per_winner: GRANT,
            winners_wanted: 3,
            closes_at: CLOSES_AT,
            relayer: env.relayer.pubkey(),
        }
    }
}

impl Env {
    fn fair(&self, fair: &Pubkey) -> FairDraw {
        self.fetch(fair)
    }

    fn create_fair_draw(&mut self, organizer: &Keypair, args: &FairArgs) -> TxResult {
        let fair_draw = fair_address(&organizer.pubkey(), args.draw_id);
        let ix = Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::CreateFairDraw {
                draw_id: args.draw_id,
                name: args.name.clone(),
                criteria: args.criteria.clone(),
                amount_per_winner: args.amount_per_winner,
                winners_wanted: args.winners_wanted,
                closes_at: args.closes_at,
                relayer: args.relayer,
            }
            .data(),
            luckysave::accounts::CreateFairDraw {
                organizer: organizer.pubkey(),
                fair_draw,
                mint: self.mint,
                vault: self.ata(&fair_draw),
                token_program: spl_token::ID,
                associated_token_program: associated_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], organizer, &[organizer])
    }

    fn fund_fair_draw(&mut self, funder: &Keypair, fair: &Pubkey, amount: u64) -> TxResult {
        let ix = Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::FundFairDraw { amount }.data(),
            luckysave::accounts::FundFairDraw {
                funder: funder.pubkey(),
                fair_draw: *fair,
                mint: self.mint,
                vault: self.ata(fair),
                funder_token_account: self.ata(&funder.pubkey()),
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], funder, &[funder])
    }

    fn enter_fair_draw_ix(
        &self,
        signer: &Pubkey,
        relayer: &Pubkey,
        fair: &Pubkey,
        entrant: &Pubkey,
    ) -> Instruction {
        Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::EnterFairDraw { entrant: *entrant }.data(),
            luckysave::accounts::EnterFairDraw {
                signer: *signer,
                relayer: *relayer,
                fair_draw: *fair,
            }
            .to_account_metas(None),
        )
    }

    /// `enter_fair_draw` signed by `signer` (who pays the fee) and co-signed
    /// by the environment's relayer, the relayer of every draw that
    /// `FairArgs::grants` creates.
    fn enter_fair_draw(&mut self, signer: &Keypair, fair: &Pubkey, entrant: &Pubkey) -> TxResult {
        let relayer = self.relayer();
        self.enter_fair_draw_with(signer, &relayer, fair, entrant)
    }

    /// `enter_fair_draw` with any key co-signing in the relayer position.
    fn enter_fair_draw_with(
        &mut self,
        signer: &Keypair,
        relayer: &Keypair,
        fair: &Pubkey,
        entrant: &Pubkey,
    ) -> TxResult {
        let ix = self.enter_fair_draw_ix(&signer.pubkey(), &relayer.pubkey(), fair, entrant);
        // A Google user's entry names the relayer twice; it signs once.
        let signers: Vec<&Keypair> = if signer.pubkey() == relayer.pubkey() {
            vec![signer]
        } else {
            vec![signer, relayer]
        };
        send(&mut self.svm, &[ix], signer, &signers)
    }

    /// A self-signed entry whose relayer account is the draw's real relayer
    /// but did not sign (what an applicant could send without the server).
    fn enter_fair_draw_without_relayer(
        &mut self,
        signer: &Keypair,
        fair: &Pubkey,
        entrant: &Pubkey,
    ) -> TxResult {
        let relayer = self.relayer.pubkey();
        let mut ix = self.enter_fair_draw_ix(&signer.pubkey(), &relayer, fair, entrant);
        for meta in ix.accounts.iter_mut().filter(|m| m.pubkey == relayer) {
            meta.is_signer = false;
        }
        send(&mut self.svm, &[ix], signer, &[signer])
    }

    fn remove_entrant(
        &mut self,
        signer: &Keypair,
        fair: &Pubkey,
        entrant: &Pubkey,
        reason_hash: [u8; 32],
    ) -> TxResult {
        let ix = Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::RemoveEntrant {
                entrant: *entrant,
                reason_hash,
            }
            .data(),
            luckysave::accounts::RemoveEntrant {
                organizer: signer.pubkey(),
                fair_draw: *fair,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], signer, &[signer])
    }

    fn commit_fair_draw(&mut self, caller: &Keypair, fair: &Pubkey) -> TxResult {
        let ix = Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::CommitFairDraw {}.data(),
            luckysave::accounts::CommitFairDraw {
                fair_draw: *fair,
                vault: self.ata(fair),
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], caller, &[caller])
    }

    fn reveal_fair_draw(&mut self, caller: &Keypair, fair: &Pubkey) -> TxResult {
        self.reveal_fair_draw_with(caller, fair, &SLOT_HASHES_SYSVAR_ID)
    }

    /// `reveal_fair_draw` with any account in the SlotHashes position.
    fn reveal_fair_draw_with(
        &mut self,
        caller: &Keypair,
        fair: &Pubkey,
        slot_hashes: &Pubkey,
    ) -> TxResult {
        let ix = Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::RevealFairDraw {}.data(),
            luckysave::accounts::RevealFairDraw {
                fair_draw: *fair,
                slot_hashes: *slot_hashes,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], caller, &[caller])
    }

    fn rearm_fair_draw(&mut self, caller: &Keypair, fair: &Pubkey) -> TxResult {
        let ix = Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::RearmFairDraw {}.data(),
            luckysave::accounts::RearmFairDraw {
                fair_draw: *fair,
                slot_hashes: SLOT_HASHES_SYSVAR_ID,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], caller, &[caller])
    }

    fn pay_fair_winner(
        &mut self,
        payer: &Keypair,
        fair: &Pubkey,
        winner_index: u8,
        winner: &Pubkey,
    ) -> TxResult {
        let ix = Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::PayFairWinner { winner_index }.data(),
            luckysave::accounts::PayFairWinner {
                payer: payer.pubkey(),
                fair_draw: *fair,
                mint: self.mint,
                vault: self.ata(fair),
                winner: *winner,
                winner_token_account: self.ata(winner),
                token_program: spl_token::ID,
                associated_token_program: associated_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], payer, &[payer])
    }

    fn close_fair_draw(&mut self, signer: &Keypair, fair: &Pubkey) -> TxResult {
        let ix = Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::CloseFairDraw {}.data(),
            luckysave::accounts::CloseFairDraw {
                organizer: signer.pubkey(),
                fair_draw: *fair,
                mint: self.mint,
                vault: self.ata(fair),
                organizer_token_account: self.ata(&signer.pubkey()),
                token_program: spl_token::ID,
                associated_token_program: associated_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], signer, &[signer])
    }

    /// With the draw Committed: produces every slot from `target - 2` through
    /// `target + LEADER_GAP_SLOTS + 1` (filler hashes, `overrides` win) and
    /// moves the clock past them, so `reveal_fair_draw` can run.
    fn produce_fair_slots(&mut self, fair: &Pubkey, overrides: &[(u64, [u8; 32])]) {
        let target = self.fair(fair).target_slot;
        let last = target + LEADER_GAP_SLOTS + 1;
        let entries: Vec<(u64, [u8; 32])> = ((target - 2)..=last)
            .map(|slot| {
                let hash = overrides
                    .iter()
                    .find(|(s, _)| *s == slot)
                    .map_or_else(|| filler_hash(slot), |(_, h)| *h);
                (slot, hash)
            })
            .collect();
        self.set_slot_hashes(&entries);
        self.set_slot(last + 1);
    }

    /// The vault can always pay every recipient still unpaid.
    fn assert_fair_invariants(&self, fair_key: &Pubkey) {
        let fair = self.fair(fair_key);
        let vault = self.token_balance(&self.ata(fair_key));
        assert_eq!(fair.vault, self.ata(fair_key));
        assert!(fair.entrants.len() <= usize::from(MAX_FAIR_ENTRANTS));
        assert_eq!(fair.paid.len(), fair.winners.len());
        let owed = match fair.status {
            FairStatus::Open | FairStatus::Closed => 0,
            FairStatus::Committed => fair.amount_per_winner * fair.winners_to_pick() as u64,
            FairStatus::Revealed => {
                fair.amount_per_winner * fair.paid.iter().filter(|p| !**p).count() as u64
            }
        };
        assert!(vault >= owed, "vault {vault} < owed {owed}");
    }
}

/// An organizer, a draw (`args`) and its id.
struct Setup {
    env: Env,
    organizer: Keypair,
    fair: Pubkey,
}

fn setup_with(args: impl FnOnce(&Env) -> FairArgs, funding: u64) -> Setup {
    let mut env = Env::without_pool();
    let organizer = env.new_user(1_000 * USDC);
    let args = args(&env);
    assert_ok(env.create_fair_draw(&organizer, &args));
    let fair = fair_address(&organizer.pubkey(), args.draw_id);
    if funding > 0 {
        assert_ok(env.fund_fair_draw(&organizer, &fair, funding));
    }
    Setup {
        env,
        organizer,
        fair,
    }
}

/// "3 study grants of $50", funded with $150.
fn setup() -> Setup {
    setup_with(FairArgs::grants, 3 * GRANT)
}

/// Enters `count` applicants through the relayer: `wallet(0..count)`.
fn enter_many(env: &mut Env, fair: &Pubkey, count: u16) -> Vec<Pubkey> {
    let relayer = env.relayer();
    (0..count)
        .map(|i| {
            assert_ok(env.enter_fair_draw(&relayer, fair, &wallet(i)));
            wallet(i)
        })
        .collect()
}

/// Past the deadline, locks the list, produces the slots and reveals.
fn commit_and_reveal(env: &mut Env, fair: &Pubkey, caller: &Keypair) -> TransactionMetadata {
    if env.clock().unix_timestamp < env.fair(fair).closes_at {
        env.set_time(env.fair(fair).closes_at);
    }
    assert_ok(env.commit_fair_draw(caller, fair));
    env.produce_fair_slots(fair, &[]);
    assert_ok(env.reveal_fair_draw(caller, fair))
}

/// The raw `status` byte at its documented offset, 145 (for `memcmp` filters):
/// 0 Open, 1 Committed, 2 Revealed, 3 Closed.
fn status_byte(env: &Env, fair: &Pubkey) -> u8 {
    env.svm.get_account(fair).unwrap().data[145]
}

/// SPEC.md's Fair Grants pick, written independently of the program's code:
/// `(r_i, j, winner)` for each pick.
fn expected_picks(random: &[u8; 32], n: usize, wanted: usize) -> Vec<(u64, usize, u16)> {
    let mut perm: Vec<u16> = (0..n as u16).collect();
    (0..wanted.min(n))
        .map(|i| {
            let h = sha256(&[random, &(i as u32).to_le_bytes()]);
            let r = u64::from_le_bytes(h[..8].try_into().unwrap());
            let j = i + (r % (n - i) as u64) as usize;
            perm.swap(i, j);
            (r, j, perm[i])
        })
        .collect()
}

/// Re-runs SPEC.md's verification algorithm on a revealed FairDraw, the way
/// the app's verifier does, and returns the recipients' wallets.
fn verify_fair(fair_key: &Pubkey, fair: &FairDraw) -> Vec<Pubkey> {
    let wallets: Vec<&[u8]> = fair.entrants.iter().map(|e| e.wallet.as_ref()).collect();
    assert_eq!(fair.list_hash, sha256(&wallets), "list hash");
    let random = sha256(&[
        &fair.slot_hash_a,
        &fair.slot_hash_b,
        fair_key.as_ref(),
        &fair.list_hash,
    ]);
    assert_eq!(fair.random, random, "random");
    // A: the first block at or after the target; B: one leader gap later.
    assert!(fair.hash_slot_a >= fair.target_slot);
    assert!(fair.hash_slot_b >= fair.target_slot + LEADER_GAP_SLOTS);
    assert!(fair.hash_slot_b >= fair.hash_slot_a);
    let n = fair.entrants.len();
    let expected: Vec<u16> = expected_picks(&random, n, usize::from(fair.winners_wanted))
        .into_iter()
        .map(|(_, _, w)| w)
        .collect();
    assert_eq!(fair.winners, expected, "winners");
    assert_eq!(fair.winners.len(), usize::from(fair.winners_wanted).min(n));
    let mut distinct = fair.winners.clone();
    distinct.sort_unstable();
    distinct.dedup();
    assert_eq!(
        distinct.len(),
        fair.winners.len(),
        "winners must be distinct"
    );
    assert_eq!(fair.paid.len(), fair.winners.len());
    fair.winners
        .iter()
        .map(|i| fair.entrants[usize::from(*i)].wallet)
        .collect()
}

// --------------------------------------------------------------- happy path

#[test]
fn full_grant_draw_with_payments() {
    let mut env = Env::without_pool();
    let organizer = env.new_user(1_000 * USDC);
    let args = FairArgs::grants(&env);
    let fair = fair_address(&organizer.pubkey(), DRAW_ID);
    let vault = env.ata(&fair);

    // Create: the account, its vault, and an event.
    let meta = assert_ok(env.create_fair_draw(&organizer, &args));
    let state = env.fair(&fair);
    let (_, bump) = Pubkey::find_program_address(
        &[
            FAIR_SEED,
            organizer.pubkey().as_ref(),
            &DRAW_ID.to_le_bytes(),
        ],
        &luckysave::id(),
    );
    assert_eq!(state.organizer, organizer.pubkey());
    assert_eq!(state.draw_id, DRAW_ID);
    assert_eq!(state.relayer, env.relayer.pubkey());
    assert_eq!(state.mint, env.mint);
    assert_eq!(state.vault, vault);
    assert_eq!(state.bump, bump);
    assert_eq!(state.status, FairStatus::Open);
    assert_eq!(state.amount_per_winner, GRANT);
    assert_eq!(state.winners_wanted, 3);
    assert_eq!(state.closes_at, CLOSES_AT);
    assert_eq!(state.created_at, START_TS);
    assert_eq!(state.name, NAME);
    assert_eq!(state.criteria, CRITERIA);
    assert!(state.entrants.is_empty() && state.winners.is_empty() && state.removed.is_empty());
    let vault_account = env.token_account(&vault);
    assert_eq!(
        vault_account.owner, fair,
        "vault must be ATA(fair draw PDA, mint)"
    );
    assert_eq!(vault_account.mint, env.mint);
    let created = events::<FairDrawCreated>(&meta);
    assert_eq!(created.len(), 1);
    assert_eq!(created[0].fair_draw, fair);
    assert_eq!(created[0].organizer, organizer.pubkey());
    assert_eq!(created[0].amount_per_winner, GRANT);
    assert_eq!(created[0].winners_wanted, 3);
    assert_eq!(created[0].closes_at, CLOSES_AT);

    // The account fits what one instruction can allocate, and its fixed
    // fields sit at the documented offsets.
    let account = env.svm.get_account(&fair).unwrap();
    assert_eq!(account.data.len(), 8 + FairDraw::INIT_SPACE);
    assert!(account.data.len() <= 10_240);
    assert_eq!(&account.data[8..40], organizer.pubkey().as_ref());
    assert_eq!(account.data[40..48], DRAW_ID.to_le_bytes());
    assert_eq!(&account.data[48..80], env.relayer.pubkey().as_ref());
    assert_eq!(&account.data[80..112], env.mint.as_ref());
    assert_eq!(&account.data[112..144], vault.as_ref());
    assert_eq!(status_byte(&env, &fair), 0, "Open");

    // A sponsor funds $100 and the organizer the rest.
    let sponsor = env.new_user(200 * USDC);
    let meta = assert_ok(env.fund_fair_draw(&sponsor, &fair, 2 * GRANT));
    let funded = events::<FairDrawFunded>(&meta);
    assert_eq!(funded[0].funder, sponsor.pubkey());
    assert_eq!(funded[0].amount, 2 * GRANT);
    assert_eq!(funded[0].vault_balance, 2 * GRANT);
    assert_ok(env.fund_fair_draw(&organizer, &fair, GRANT));
    assert_eq!(env.token_balance(&vault), 3 * GRANT);
    assert_eq!(env.token_balance(&env.ata(&sponsor.pubkey())), 100 * USDC);

    // Twelve applicants: six sign themselves, six Google users through the relayer.
    let relayer = env.relayer();
    let mut applicants = Vec::new();
    for i in 0..12u16 {
        if i % 2 == 0 {
            let applicant = env.new_user(0);
            let meta = assert_ok(env.enter_fair_draw(&applicant, &fair, &applicant.pubkey()));
            let entered = events::<FairEntered>(&meta);
            assert_eq!(entered[0].via, FAIR_VIA_SELF);
            assert_eq!(entered[0].entrants, i + 1);
            applicants.push(applicant.pubkey());
        } else {
            let google_user = wallet(i);
            let meta = assert_ok(env.enter_fair_draw(&relayer, &fair, &google_user));
            assert_eq!(events::<FairEntered>(&meta)[0].via, FAIR_VIA_RELAYER);
            applicants.push(google_user);
        }
    }
    let state = env.fair(&fair);
    let listed: Vec<Pubkey> = state.entrants.iter().map(|e| e.wallet).collect();
    assert_eq!(listed, applicants, "the list keeps the entry order");
    assert!(state.entrants.iter().enumerate().all(|(i, e)| e.via
        == if i % 2 == 0 {
            FAIR_VIA_SELF
        } else {
            FAIR_VIA_RELAYER
        }));
    env.assert_fair_invariants(&fair);

    // At the deadline anyone locks the list.
    env.set_time(CLOSES_AT);
    let cranker = env.new_user(0);
    let meta = assert_ok(env.commit_fair_draw(&cranker, &fair));
    let state = env.fair(&fair);
    assert_eq!(state.status, FairStatus::Committed);
    assert_eq!(status_byte(&env, &fair), 1, "Committed");
    assert_eq!(state.target_slot, START_SLOT + DRAW_DELAY_SLOTS);
    assert_eq!(state.committed_at, CLOSES_AT);
    let keys: Vec<&[u8]> = applicants.iter().map(|k| k.as_ref()).collect();
    assert_eq!(state.list_hash, sha256(&keys));
    let committed = events::<FairDrawCommitted>(&meta);
    assert_eq!(committed[0].entrants, 12);
    assert_eq!(committed[0].list_hash, state.list_hash);
    assert_eq!(committed[0].target_slot, state.target_slot);
    assert_eq!(committed[0].winners_to_pick, 3);
    assert_eq!(committed[0].rearms, 0);
    assert_eq!(
        state.winners_wanted, 3,
        "fully funded: every grant is on offer"
    );
    assert_eq!(state.rearms, 0);
    // The list is locked: no entries, removals, funding or second commit.
    let late = env.new_user(0);
    assert_error(
        env.enter_fair_draw(&late, &fair, &late.pubkey()),
        LuckySaveError::FairNotOpen,
    );
    assert_error(
        env.remove_entrant(&organizer, &fair, &applicants[0], [1; 32]),
        LuckySaveError::FairNotOpen,
    );
    assert_error(
        env.fund_fair_draw(&organizer, &fair, USDC),
        LuckySaveError::FairNotOpen,
    );
    assert_error(
        env.commit_fair_draw(&cranker, &fair),
        LuckySaveError::FairNotOpen,
    );
    env.assert_fair_invariants(&fair);

    // Two later leader windows pick three distinct recipients.
    env.produce_fair_slots(&fair, &[]);
    env.set_time(CLOSES_AT + 9);
    let meta = assert_ok(env.reveal_fair_draw(&cranker, &fair));
    println!(
        "reveal with 12 applicants and 3 grants: {} compute units",
        meta.compute_units_consumed
    );
    let state = env.fair(&fair);
    assert_eq!(state.status, FairStatus::Revealed);
    assert_eq!(status_byte(&env, &fair), 2, "Revealed");
    assert_eq!(state.revealed_at, CLOSES_AT + 9);
    assert_eq!(state.hash_slot_a, state.target_slot);
    assert_eq!(state.slot_hash_a, filler_hash(state.target_slot));
    assert_eq!(state.hash_slot_b, state.target_slot + LEADER_GAP_SLOTS);
    assert_eq!(state.paid, vec![false; 3]);
    // The offsets documented in SPEC.md.
    let data = env.svm.get_account(&fair).unwrap().data;
    assert_eq!(data[146..154], GRANT.to_le_bytes());
    assert_eq!(data[154], 3);
    assert_eq!(data[155..163], CLOSES_AT.to_le_bytes());
    assert_eq!(data[163..171], START_TS.to_le_bytes());
    assert_eq!(data[171..179], CLOSES_AT.to_le_bytes());
    assert_eq!(data[179..187], (CLOSES_AT + 9).to_le_bytes());
    assert_eq!(data[187..219], state.list_hash);
    assert_eq!(data[219..227], state.target_slot.to_le_bytes());
    assert_eq!(data[227..235], state.hash_slot_a.to_le_bytes());
    assert_eq!(data[235..267], state.slot_hash_a);
    assert_eq!(data[267..275], state.hash_slot_b.to_le_bytes());
    assert_eq!(data[275..307], state.slot_hash_b);
    assert_eq!(data[307..339], state.random);
    assert_eq!(data[339..341], 0u16.to_le_bytes(), "rearms");
    assert_eq!(data[341..345], (NAME.len() as u32).to_le_bytes());
    assert_eq!(&data[345..345 + NAME.len()], NAME.as_bytes());
    let recipients = verify_fair(&fair, &state);
    let revealed = events::<FairDrawRevealed>(&meta);
    assert_eq!(revealed.len(), 1);
    assert_eq!(revealed[0].winners, state.winners);
    assert_eq!(revealed[0].wallets, recipients);
    assert_eq!(revealed[0].random, state.random);
    assert_eq!(revealed[0].list_hash, state.list_hash);
    assert_eq!(
        (revealed[0].hash_slot_a, revealed[0].slot_hash_a),
        (state.hash_slot_a, state.slot_hash_a)
    );
    assert_eq!(
        (revealed[0].hash_slot_b, revealed[0].slot_hash_b),
        (state.hash_slot_b, state.slot_hash_b)
    );
    assert_error(
        env.reveal_fair_draw(&cranker, &fair),
        LuckySaveError::FairNotCommitted,
    );
    assert_error(
        env.rearm_fair_draw(&cranker, &fair),
        LuckySaveError::FairRearmNotAllowed,
    );

    // Anyone pays each recipient $50, into their own USDC account (created
    // on the way and paid for by the caller when missing).
    for (index, recipient) in recipients.iter().enumerate() {
        assert!(env.svm.get_account(&env.ata(recipient)).is_none());
        let sol_before = env.svm.get_balance(&cranker.pubkey()).unwrap();
        let meta = assert_ok(env.pay_fair_winner(&cranker, &fair, index as u8, recipient));
        assert_eq!(env.token_balance(&env.ata(recipient)), GRANT);
        assert!(env.svm.get_balance(&cranker.pubkey()).unwrap() < sol_before - 2_000_000);
        let paid = events::<FairWinnerPaid>(&meta);
        assert_eq!(paid[0].fair_draw, fair);
        assert_eq!(paid[0].winner_index, index as u8);
        assert_eq!(paid[0].wallet, *recipient);
        assert_eq!(paid[0].amount, GRANT);
        env.assert_fair_invariants(&fair);
    }
    assert_eq!(env.fair(&fair).paid, vec![true; 3]);
    assert_eq!(env.token_balance(&vault), 0);
    for applicant in applicants.iter().filter(|a| !recipients.contains(a)) {
        assert!(env.svm.get_account(&env.ata(applicant)).is_none());
    }

    // The organizer closes the draw; the account stays for verification.
    let meta = assert_ok(env.close_fair_draw(&organizer, &fair));
    let closed = events::<FairDrawClosed>(&meta);
    assert_eq!(closed[0].reclaimed, 0);
    let state = env.fair(&fair);
    assert_eq!(state.status, FairStatus::Closed);
    assert_eq!(status_byte(&env, &fair), 3, "Closed");
    verify_fair(&fair, &state);
    assert_eq!(env.token_balance(&env.ata(&organizer.pubkey())), 950 * USDC);
}

// ------------------------------------------------------------------ entries

#[test]
fn duplicate_late_and_over_cap_entries_are_rejected() {
    let Setup {
        mut env,
        organizer,
        fair,
    } = setup();
    let alice = env.new_user(0);
    let relayer = env.relayer();

    assert_ok(env.enter_fair_draw(&alice, &fair, &alice.pubkey()));
    // Duplicate: by the same wallet, or by the relayer for that wallet.
    assert_error(
        env.enter_fair_draw(&alice, &fair, &alice.pubkey()),
        LuckySaveError::AlreadyEntered,
    );
    assert_error(
        env.enter_fair_draw(&relayer, &fair, &alice.pubkey()),
        LuckySaveError::AlreadyEntered,
    );
    assert_eq!(env.fair(&fair).entrants.len(), 1);

    // Fill up to the cap of 200.
    let others = enter_many(&mut env, &fair, MAX_FAIR_ENTRANTS - 1);
    assert_eq!(
        env.fair(&fair).entrants.len(),
        usize::from(MAX_FAIR_ENTRANTS)
    );
    let bob = env.new_user(0);
    assert_error(
        env.enter_fair_draw(&bob, &fair, &bob.pubkey()),
        LuckySaveError::FairFull,
    );
    // A removal frees a slot.
    assert_ok(env.remove_entrant(&organizer, &fair, &others[0], [9; 32]));
    assert_ok(env.enter_fair_draw(&bob, &fair, &bob.pubkey()));
    assert_error(
        env.enter_fair_draw(&relayer, &fair, &wallet(500)),
        LuckySaveError::FairFull,
    );

    // Late: at the deadline entries close, even with room on the list.
    assert_ok(env.remove_entrant(&organizer, &fair, &others[1], [9; 32]));
    env.set_time(CLOSES_AT - 1);
    let carol = env.new_user(0);
    assert_ok(env.enter_fair_draw(&carol, &fair, &carol.pubkey()));
    assert_ok(env.remove_entrant(&organizer, &fair, &carol.pubkey(), [9; 32]));
    env.set_time(CLOSES_AT);
    let dave = env.new_user(0);
    assert_error(
        env.enter_fair_draw(&dave, &fair, &dave.pubkey()),
        LuckySaveError::FairClosedForEntries,
    );
    assert_error(
        env.enter_fair_draw(&relayer, &fair, &dave.pubkey()),
        LuckySaveError::FairClosedForEntries,
    );
    assert_eq!(
        env.fair(&fair).entrants.len(),
        usize::from(MAX_FAIR_ENTRANTS) - 1
    );
}

#[test]
fn the_relayer_can_enter_for_an_applicant_but_a_random_signer_cannot() {
    let Setup {
        mut env,
        organizer,
        fair,
    } = setup();
    let relayer = env.relayer();
    let google_user = wallet(1);
    let mallory = env.new_user(0);

    // A stranger cannot put someone else on the list, nor can the organizer.
    for signer in [&mallory, &organizer] {
        assert_error(
            env.enter_fair_draw(signer, &fair, &google_user),
            LuckySaveError::Unauthorized,
        );
    }
    // The relayer can, and the entry is flagged as relayed.
    let meta = assert_ok(env.enter_fair_draw(&relayer, &fair, &google_user));
    let entered = events::<FairEntered>(&meta);
    assert_eq!(entered[0].entrant, google_user);
    assert_eq!(entered[0].via, FAIR_VIA_RELAYER);
    // Anyone applies for themselves (the organizer included).
    assert_ok(env.enter_fair_draw(&mallory, &fair, &mallory.pubkey()));
    assert_ok(env.enter_fair_draw(&organizer, &fair, &organizer.pubkey()));
    assert_eq!(
        env.fair(&fair).entrants,
        vec![
            FairEntrant {
                wallet: google_user,
                via: FAIR_VIA_RELAYER
            },
            FairEntrant {
                wallet: mallory.pubkey(),
                via: FAIR_VIA_SELF
            },
            FairEntrant {
                wallet: organizer.pubkey(),
                via: FAIR_VIA_SELF
            },
        ]
    );
    // The draw's own address can never apply: its token account is the vault.
    assert_error(
        env.enter_fair_draw(&relayer, &fair, &fair),
        LuckySaveError::Unauthorized,
    );

    // Another draw's relayer has no say here, neither entering nor co-signing.
    let other_relayer = env.new_user(0);
    let other_organizer = env.new_user(0);
    let mut args = FairArgs::grants(&env);
    args.relayer = other_relayer.pubkey();
    assert_ok(env.create_fair_draw(&other_organizer, &args));
    let other = fair_address(&other_organizer.pubkey(), DRAW_ID);
    assert_ne!(other, fair, "the organizer is part of the address");
    assert_ok(env.enter_fair_draw_with(&other_relayer, &other_relayer, &other, &wallet(2)));
    assert_error(
        env.enter_fair_draw(&other_relayer, &fair, &wallet(2)),
        LuckySaveError::Unauthorized,
    );
    assert_error(
        env.enter_fair_draw_with(&other_relayer, &other_relayer, &fair, &wallet(2)),
        LuckySaveError::Unauthorized,
    );
    assert_error(
        env.enter_fair_draw(&relayer, &other, &wallet(3)),
        LuckySaveError::Unauthorized,
    );
    let applicant = env.new_user(0);
    assert_error(
        env.enter_fair_draw_with(&applicant, &other_relayer, &fair, &applicant.pubkey()),
        LuckySaveError::Unauthorized,
    );
    assert_ok(env.enter_fair_draw(&applicant, &fair, &applicant.pubkey()));
}

#[test]
fn every_entry_needs_the_relayers_co_signature() {
    // The review's attack: free self-signed entries from throwaway wallets
    // fill the draw, lock real applicants out and win the grants. Every
    // entry now needs the draw's relayer, which rate-limits before it signs.
    let Setup {
        mut env,
        organizer,
        fair,
    } = setup();
    let not_signer: u32 = anchor_lang::error::ErrorCode::AccountNotSigner.into();
    for _ in 0..25 {
        let throwaway = env.new_user(0);
        // The draw's relayer named but not signing.
        assert_custom_error(
            env.enter_fair_draw_without_relayer(&throwaway, &fair, &throwaway.pubkey()),
            not_signer,
            "AccountNotSigner",
        );
        // The attacker's own key in the relayer position.
        assert_error(
            env.enter_fair_draw_with(&throwaway, &throwaway, &fair, &throwaway.pubkey()),
            LuckySaveError::Unauthorized,
        );
        let accomplice = env.new_user(0);
        assert_error(
            env.enter_fair_draw_with(&throwaway, &accomplice, &fair, &throwaway.pubkey()),
            LuckySaveError::Unauthorized,
        );
    }
    // The organizer cannot skip the relayer either.
    assert_custom_error(
        env.enter_fair_draw_without_relayer(&organizer, &fair, &organizer.pubkey()),
        not_signer,
        "AccountNotSigner",
    );
    assert!(env.fair(&fair).entrants.is_empty(), "nothing got in");

    // With the relayer's co-signature, a wallet applies for itself (via 0),
    // paying its own fee: the relayer spends nothing.
    let relayer_sol = env.svm.get_balance(&env.relayer.pubkey()).unwrap();
    let alice = env.new_user(0);
    let meta = assert_ok(env.enter_fair_draw(&alice, &fair, &alice.pubkey()));
    assert_eq!(events::<FairEntered>(&meta)[0].via, FAIR_VIA_SELF);
    assert_eq!(
        env.svm.get_balance(&env.relayer.pubkey()).unwrap(),
        relayer_sol
    );
    // A Google user: the relayer signs alone, named in both positions (via 1).
    let relayer = env.relayer();
    let meta = assert_ok(env.enter_fair_draw(&relayer, &fair, &wallet(1)));
    assert_eq!(events::<FairEntered>(&meta)[0].via, FAIR_VIA_RELAYER);
    let listed: Vec<(Pubkey, u8)> = env
        .fair(&fair)
        .entrants
        .iter()
        .map(|e| (e.wallet, e.via))
        .collect();
    assert_eq!(
        listed,
        vec![
            (alice.pubkey(), FAIR_VIA_SELF),
            (wallet(1), FAIR_VIA_RELAYER)
        ]
    );
}

// ------------------------------------------------------------------ removal

#[test]
fn remove_entrant_is_organizer_only_and_only_before_the_deadline() {
    let Setup {
        mut env,
        organizer,
        fair,
    } = setup();
    let applicants = enter_many(&mut env, &fair, 5);
    let reason_hash = sha256(&[b"Not a first-year student"]);

    // Only the organizer.
    for signer in [env.relayer(), env.new_user(0)] {
        assert_error(
            env.remove_entrant(&signer, &fair, &applicants[1], reason_hash),
            LuckySaveError::Unauthorized,
        );
    }
    assert_error(
        env.remove_entrant(&organizer, &fair, &wallet(99), reason_hash),
        LuckySaveError::NotEntrant,
    );

    // The removal is public, with its reason hash, and the order is kept.
    let meta = assert_ok(env.remove_entrant(&organizer, &fair, &applicants[1], reason_hash));
    let removed = events::<EntrantRemoved>(&meta);
    assert_eq!(removed.len(), 1);
    assert_eq!(removed[0].fair_draw, fair);
    assert_eq!(removed[0].entrant, applicants[1]);
    assert_eq!(removed[0].reason_hash, reason_hash);
    assert_eq!(removed[0].entrants, 4);
    let state = env.fair(&fair);
    let listed: Vec<Pubkey> = state.entrants.iter().map(|e| e.wallet).collect();
    assert_eq!(
        listed,
        vec![applicants[0], applicants[2], applicants[3], applicants[4]]
    );
    assert_eq!(state.removed, vec![applicants[1]]);
    assert_error(
        env.remove_entrant(&organizer, &fair, &applicants[1], reason_hash),
        LuckySaveError::NotEntrant,
    );

    // A removed wallet cannot apply again, itself or through the relayer.
    let relayer = env.relayer();
    assert_error(
        env.enter_fair_draw(&relayer, &fair, &applicants[1]),
        LuckySaveError::RemovedByOrganizer,
    );
    let self_signed = env.new_user(0);
    assert_ok(env.enter_fair_draw(&self_signed, &fair, &self_signed.pubkey()));
    assert_ok(env.remove_entrant(&organizer, &fair, &self_signed.pubkey(), reason_hash));
    assert_error(
        env.enter_fair_draw(&self_signed, &fair, &self_signed.pubkey()),
        LuckySaveError::RemovedByOrganizer,
    );

    // Screening ends at the deadline: up to the last second before it...
    env.set_time(CLOSES_AT - 1);
    assert_ok(env.remove_entrant(&organizer, &fair, &applicants[4], reason_hash));
    // ...and from the deadline on, the list can only be locked.
    for time in [CLOSES_AT, CLOSES_AT + 60] {
        env.set_time(time);
        assert_error(
            env.remove_entrant(&organizer, &fair, &applicants[0], reason_hash),
            LuckySaveError::FairClosedForEntries,
        );
    }
    assert_ok(env.commit_fair_draw(&organizer, &fair));
    assert_error(
        env.remove_entrant(&organizer, &fair, &applicants[0], reason_hash),
        LuckySaveError::FairNotOpen,
    );
    // The locked list is the screened one.
    let state = env.fair(&fair);
    let listed: Vec<Pubkey> = state.entrants.iter().map(|e| e.wallet).collect();
    assert_eq!(listed, vec![applicants[0], applicants[2], applicants[3]]);
    env.produce_fair_slots(&fair, &[]);
    assert_ok(env.reveal_fair_draw(&organizer, &fair));
    assert_error(
        env.remove_entrant(&organizer, &fair, &applicants[0], reason_hash),
        LuckySaveError::FairNotOpen,
    );
    verify_fair(&fair, &env.fair(&fair));
}

#[test]
fn removals_before_the_deadline_always_work_and_the_first_50_are_remembered() {
    // The review's attack: once 50 removals were used up, a full list could
    // no longer be screened. Removals before the deadline now never fail.
    let Setup {
        mut env,
        organizer,
        fair,
    } = setup();
    let limit = usize::from(MAX_FAIR_REMOVED);
    // A full list, as if a flood of applicants had got through the relayer.
    let flood = enter_many(&mut env, &fair, MAX_FAIR_ENTRANTS);
    let alice = env.new_user(0);
    assert_error(
        env.enter_fair_draw(&alice, &fair, &alice.pubkey()),
        LuckySaveError::FairFull,
    );

    // The organizer removes 60: every removal works, and the first 50 removed
    // wallets are remembered.
    for applicant in &flood[..limit + 10] {
        assert_ok(env.remove_entrant(&organizer, &fair, applicant, [7; 32]));
    }
    let state = env.fair(&fair);
    assert_eq!(
        state.entrants.len(),
        usize::from(MAX_FAIR_ENTRANTS) - limit - 10
    );
    assert_eq!(state.removed, flood[..limit].to_vec());

    // Real applicants get in again.
    assert_ok(env.enter_fair_draw(&alice, &fair, &alice.pubkey()));
    // Remembered wallets cannot apply again; ones removed after the list of
    // removed wallets filled up can (the relayer's own checks are the defense).
    let relayer = env.relayer();
    for applicant in &flood[..limit] {
        assert_error(
            env.enter_fair_draw(&relayer, &fair, applicant),
            LuckySaveError::RemovedByOrganizer,
        );
    }
    assert_ok(env.enter_fair_draw(&relayer, &fair, &flood[limit]));

    // The screening trust that remains: an organizer who removes everyone
    // before the deadline can cancel the draw and reclaim the vault.
    let listed: Vec<Pubkey> = env.fair(&fair).entrants.iter().map(|e| e.wallet).collect();
    for applicant in &listed {
        assert_ok(env.remove_entrant(&organizer, &fair, applicant, [7; 32]));
    }
    let state = env.fair(&fair);
    assert!(state.entrants.is_empty());
    assert_eq!(state.removed.len(), limit);
    assert_error(
        env.close_fair_draw(&organizer, &fair),
        LuckySaveError::CloseNotAllowed,
    );
    env.set_time(CLOSES_AT);
    assert_error(
        env.commit_fair_draw(&organizer, &fair),
        LuckySaveError::NoEntrants,
    );
    let meta = assert_ok(env.close_fair_draw(&organizer, &fair));
    assert_eq!(events::<FairDrawClosed>(&meta)[0].reclaimed, 3 * GRANT);
    assert_eq!(
        env.token_balance(&env.ata(&organizer.pubkey())),
        1_000 * USDC
    );
}

#[test]
fn after_the_deadline_the_organizer_cannot_empty_a_funded_draw() {
    // The review's attack: a sponsor funds the grants, the organizer removes
    // every applicant, commit fails with NoEntrants and close pays the whole
    // vault to the organizer. From the deadline on the list is fixed, so a
    // non-empty list is locked by anyone and the vault pays the recipients.
    let mut env = Env::without_pool();
    let organizer = env.new_user(0);
    let args = FairArgs::grants(&env);
    assert_ok(env.create_fair_draw(&organizer, &args));
    let fair = fair_address(&organizer.pubkey(), DRAW_ID);
    let sponsor = env.new_user(3 * GRANT);
    assert_ok(env.fund_fair_draw(&sponsor, &fair, 3 * GRANT));
    let applicants = enter_many(&mut env, &fair, 40);

    env.set_time(CLOSES_AT);
    for applicant in &applicants {
        assert_error(
            env.remove_entrant(&organizer, &fair, applicant, [3; 32]),
            LuckySaveError::FairClosedForEntries,
        );
    }
    assert_error(
        env.close_fair_draw(&organizer, &fair),
        LuckySaveError::CloseNotAllowed,
    );
    assert_eq!(env.fair(&fair).entrants.len(), 40);

    // Anyone locks it, the draw picks three, and the sponsor's money goes to them.
    let cranker = env.new_user(0);
    commit_and_reveal(&mut env, &fair, &cranker);
    let recipients = verify_fair(&fair, &env.fair(&fair));
    assert_eq!(recipients.len(), 3);
    assert_error(
        env.close_fair_draw(&organizer, &fair),
        LuckySaveError::CloseNotAllowed,
    );
    for (index, recipient) in recipients.iter().enumerate() {
        assert_ok(env.pay_fair_winner(&cranker, &fair, index as u8, recipient));
        assert_eq!(env.token_balance(&env.ata(recipient)), GRANT);
    }
    let meta = assert_ok(env.close_fair_draw(&organizer, &fair));
    assert_eq!(events::<FairDrawClosed>(&meta)[0].reclaimed, 0);
    assert_eq!(env.token_balance(&env.ata(&organizer.pubkey())), 0);
}

// ------------------------------------------------------------------- commit

#[test]
fn commit_before_the_deadline_is_rejected() {
    let Setup {
        mut env,
        organizer,
        fair,
    } = setup();
    let cranker = env.new_user(0);

    // Nobody applied yet: also before the deadline.
    assert_error(
        env.commit_fair_draw(&cranker, &fair),
        LuckySaveError::DeadlineNotReached,
    );
    enter_many(&mut env, &fair, 4);
    for time in [START_TS, CLOSES_AT - 1] {
        env.set_time(time);
        assert_error(
            env.commit_fair_draw(&cranker, &fair),
            LuckySaveError::DeadlineNotReached,
        );
        assert_error(
            env.commit_fair_draw(&organizer, &fair),
            LuckySaveError::DeadlineNotReached,
        );
    }
    assert_eq!(env.fair(&fair).status, FairStatus::Open);
    assert_eq!(env.fair(&fair).list_hash, [0; 32]);

    // Exactly at the deadline anyone can lock it.
    env.set_time(CLOSES_AT);
    env.set_slot(START_SLOT + 77);
    assert_ok(env.commit_fair_draw(&cranker, &fair));
    let state = env.fair(&fair);
    assert_eq!(state.status, FairStatus::Committed);
    assert_eq!(state.target_slot, START_SLOT + 77 + DRAW_DELAY_SLOTS);

    // An empty list cannot be locked, even after the deadline.
    let mut args = FairArgs::grants(&env);
    args.draw_id = 2;
    args.closes_at = CLOSES_AT + 100;
    assert_ok(env.create_fair_draw(&organizer, &args));
    let empty = fair_address(&organizer.pubkey(), 2);
    env.set_time(CLOSES_AT + 100);
    assert_error(
        env.commit_fair_draw(&cranker, &empty),
        LuckySaveError::NoEntrants,
    );
}

/// A plain SPL transfer of `amount` into `fair`'s vault: what a Pollar
/// payment to the draw's address does.
fn transfer_to_fair_vault(env: &mut Env, from: &Keypair, fair: &Pubkey, amount: u64) {
    let ix = spl_token::instruction::transfer_checked(
        &spl_token::ID,
        &env.ata(&from.pubkey()),
        &env.mint,
        &env.ata(fair),
        &from.pubkey(),
        &[],
        amount,
        DECIMALS,
    )
    .unwrap();
    assert_ok(env.send_ixs(&[ix], from, &[from]));
}

#[test]
fn the_lock_offers_only_the_grants_the_vault_can_pay() {
    // A non-empty list can always be locked after the deadline (nothing stays
    // stuck in an underfunded draw), and every recipient picked is paid in full.
    let mut env = Env::without_pool();
    let organizer = env.new_user(1_000 * USDC);
    let cranker = env.new_user(0);
    let create = |env: &mut Env, draw_id: u64, winners_wanted: u8, funding: u64| {
        let mut args = FairArgs::grants(env);
        args.draw_id = draw_id;
        args.winners_wanted = winners_wanted;
        assert_ok(env.create_fair_draw(&organizer, &args));
        let fair = fair_address(&organizer.pubkey(), draw_id);
        if funding > 0 {
            assert_ok(env.fund_fair_draw(&organizer, &fair, funding));
        }
        fair
    };
    // 3 grants of $50 with $149.999999: two can be paid.
    let short = create(&mut env, 1, 3, 3 * GRANT - 1);
    // The same, topped up by one base unit with a plain transfer.
    let topped_up = create(&mut env, 2, 3, 3 * GRANT - 1);
    // Less than one grant: none can be paid.
    let dust = create(&mut env, 3, 3, GRANT - 1);
    // 5 grants, $250, but only 2 applicants: both are paid, $150 comes back.
    let few = create(&mut env, 4, 5, 5 * GRANT);
    // Each draw has its own applicants: wallet(100 * d + i).
    let relayer = env.relayer();
    for (d, (fair, applicants)) in [(short, 6u16), (topped_up, 6), (dust, 4), (few, 2)]
        .into_iter()
        .enumerate()
    {
        for i in 0..applicants {
            assert_ok(env.enter_fair_draw(&relayer, &fair, &wallet(100 * d as u16 + i)));
        }
        assert_error(
            env.commit_fair_draw(&cranker, &fair),
            LuckySaveError::DeadlineNotReached,
        );
    }
    let pollar_sponsor = env.new_user(5 * USDC);

    env.set_time(CLOSES_AT);
    // Funding stays open until the lock, and a plain transfer counts too.
    transfer_to_fair_vault(&mut env, &pollar_sponsor, &topped_up, 1);
    let expected = [
        (short, 2u8, 2usize, GRANT - 1),
        (topped_up, 3, 3, 0),
        (dust, 0, 0, GRANT - 1),
        (few, 5, 2, 3 * GRANT),
    ];
    for (fair, wanted, picks, leftover) in expected {
        let meta = assert_ok(env.commit_fair_draw(&cranker, &fair));
        let state = env.fair(&fair);
        assert_eq!(state.status, FairStatus::Committed);
        assert_eq!(state.winners_wanted, wanted, "grants on offer");
        assert_eq!(state.winners_to_pick(), picks);
        assert_eq!(
            usize::from(events::<FairDrawCommitted>(&meta)[0].winners_to_pick),
            picks
        );
        env.assert_fair_invariants(&fair);
        assert_error(
            env.fund_fair_draw(&organizer, &fair, USDC),
            LuckySaveError::FairNotOpen,
        );

        env.produce_fair_slots(&fair, &[]);
        let meta = assert_ok(env.reveal_fair_draw(&cranker, &fair));
        let state = env.fair(&fair);
        let recipients = verify_fair(&fair, &state);
        assert_eq!(recipients.len(), picks);
        assert_eq!(events::<FairDrawRevealed>(&meta)[0].wallets, recipients);
        for (index, recipient) in recipients.iter().enumerate() {
            assert_ok(env.pay_fair_winner(&cranker, &fair, index as u8, recipient));
            assert_eq!(env.token_balance(&env.ata(recipient)), GRANT);
        }
        // There is no recipient past the last pick.
        let applicant = state.entrants[0].wallet;
        assert_error(
            env.pay_fair_winner(&cranker, &fair, picks as u8, &applicant),
            LuckySaveError::NotAWinner,
        );
        assert_eq!(env.token_balance(&env.ata(&fair)), leftover);
        let meta = assert_ok(env.close_fair_draw(&organizer, &fair));
        assert_eq!(events::<FairDrawClosed>(&meta)[0].reclaimed, leftover);
    }
}

// ------------------------------------------------------------ reveal, rearm

#[test]
fn reveal_before_the_window_is_rejected() {
    let Setup {
        mut env,
        organizer: _,
        fair,
    } = setup();
    let cranker = env.new_user(0);
    enter_many(&mut env, &fair, 8);
    // Nothing to reveal while the list is open.
    assert_error(
        env.reveal_fair_draw(&cranker, &fair),
        LuckySaveError::FairNotCommitted,
    );
    env.set_time(CLOSES_AT);
    assert_ok(env.commit_fair_draw(&cranker, &fair));
    let target = env.fair(&fair).target_slot;
    let b_slot = target + LEADER_GAP_SLOTS;

    // Not before the target slot has passed.
    env.set_slot(target);
    env.set_slot_hashes(&slot_entries((target - 5)..target));
    assert_error(
        env.reveal_fair_draw(&cranker, &fair),
        LuckySaveError::TargetSlotNotReached,
    );
    // Block A exists but block B (one leader gap later) does not.
    env.set_slot(b_slot);
    env.set_slot_hashes(&slot_entries((target - 5)..b_slot));
    assert_error(
        env.reveal_fair_draw(&cranker, &fair),
        LuckySaveError::TargetSlotNotReached,
    );
    env.set_slot(b_slot + 1);
    assert_error(
        env.reveal_fair_draw(&cranker, &fair),
        LuckySaveError::TargetSlotNotReached,
    );
    assert_error(
        env.rearm_fair_draw(&cranker, &fair),
        LuckySaveError::FairRearmNotAllowed,
    );
    assert_eq!(env.fair(&fair).status, FairStatus::Committed);

    // A fake SlotHashes account is refused.
    env.set_slot_hashes(&slot_entries((target - 5)..=b_slot));
    let fake = env.ata(&fair);
    assert_custom_error(
        env.reveal_fair_draw_with(&cranker, &fair, &fake),
        anchor_lang::error::ErrorCode::ConstraintAddress.into(),
        "ConstraintAddress",
    );

    // Once B is produced the reveal works.
    assert_ok(env.reveal_fair_draw(&cranker, &fair));
    let state = env.fair(&fair);
    assert_eq!((state.hash_slot_a, state.hash_slot_b), (target, b_slot));
    verify_fair(&fair, &state);
}

#[test]
fn an_expired_window_is_rearmed_and_then_revealed() {
    let Setup {
        mut env,
        organizer: _,
        fair,
    } = setup();
    let cranker = env.new_user(0);
    enter_many(&mut env, &fair, 9);
    env.set_time(CLOSES_AT);
    assert_ok(env.commit_fair_draw(&cranker, &fair));
    let target = env.fair(&fair).target_slot;
    let list_hash = env.fair(&fair).list_hash;

    // Hundreds of slots later, while A's hash is still in the window (and the
    // outcome already visible), only the reveal is allowed.
    let now = target + 500;
    env.set_slot(now);
    env.set_slot_hashes(&slot_entries((now - 512)..now));
    assert_error(
        env.rearm_fair_draw(&cranker, &fair),
        LuckySaveError::FairRearmNotAllowed,
    );

    // The 512-entry window moved past the target: the reveal has expired.
    let now = target + 600;
    env.set_slot(now);
    env.set_slot_hashes(&slot_entries((now - 512)..now));
    assert_error(
        env.reveal_fair_draw(&cranker, &fair),
        LuckySaveError::RevealExpired,
    );
    let meta = assert_ok(env.rearm_fair_draw(&cranker, &fair));
    let new_target = now + DRAW_DELAY_SLOTS;
    let state = env.fair(&fair);
    assert_eq!(state.status, FairStatus::Committed);
    assert_eq!(state.target_slot, new_target);
    assert_eq!(
        state.list_hash, list_hash,
        "the locked list does not change"
    );
    assert_eq!(state.rearms, 1, "every re-arm is counted");
    let rearmed = events::<FairDrawCommitted>(&meta);
    assert_eq!(rearmed[0].target_slot, new_target);
    assert_eq!(rearmed[0].list_hash, list_hash);
    assert_eq!(rearmed[0].rearms, 1);
    assert_error(
        env.rearm_fair_draw(&cranker, &fair),
        LuckySaveError::FairRearmNotAllowed,
    );

    // Withheld again: a second re-arm, counted too.
    let now = new_target + 600;
    env.set_slot(now);
    env.set_slot_hashes(&slot_entries((now - 512)..now));
    assert_error(
        env.reveal_fair_draw(&cranker, &fair),
        LuckySaveError::RevealExpired,
    );
    let meta = assert_ok(env.rearm_fair_draw(&cranker, &fair));
    let new_target = now + DRAW_DELAY_SLOTS;
    let state = env.fair(&fair);
    assert_eq!((state.target_slot, state.rearms), (new_target, 2));
    assert_eq!(events::<FairDrawCommitted>(&meta)[0].rearms, 2);
    assert_eq!(state.list_hash, list_hash);

    // Skipped slots move A and B to the next produced blocks.
    let b_slot = new_target + LEADER_GAP_SLOTS;
    env.set_slot(b_slot + 3);
    env.set_slot_hashes(&slot_entries([
        b_slot + 2,
        b_slot + 1,
        new_target + 2,
        new_target + 1,
        new_target - 1,
    ]));
    assert_ok(env.reveal_fair_draw(&cranker, &fair));
    let state = env.fair(&fair);
    assert_eq!(
        (state.hash_slot_a, state.slot_hash_a),
        (new_target + 1, filler_hash(new_target + 1))
    );
    assert_eq!(
        (state.hash_slot_b, state.slot_hash_b),
        (b_slot + 1, filler_hash(b_slot + 1))
    );
    assert_eq!(state.rearms, 2, "the reveal keeps the count");
    let data = env.svm.get_account(&fair).unwrap().data;
    assert_eq!(data[339..341], 2u16.to_le_bytes(), "rearms at offset 339");
    verify_fair(&fair, &state);
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum RevealAnswer {
    Reveals,
    NotReached,
    Expired,
}

#[test]
fn rearm_is_allowed_exactly_when_reveal_fails_as_expired() {
    let target = START_SLOT + DRAW_DELAY_SLOTS;
    let gap = LEADER_GAP_SLOTS;
    // (current slot, the slots that produced a block, what reveal answers)
    let scenarios: Vec<(u64, Vec<u64>, RevealAnswer)> = vec![
        // Nothing at or after the target yet.
        (
            target,
            ((target - 5)..target).collect(),
            RevealAnswer::NotReached,
        ),
        // Past target + GAP, but no block B yet.
        (
            target + gap + 1,
            ((target - 2)..target + gap).collect(),
            RevealAnswer::NotReached,
        ),
        // A and B.
        (
            target + gap + 1,
            ((target - 2)..=target + gap).collect(),
            RevealAnswer::Reveals,
        ),
        // A is the oldest entry left: still revealable.
        (
            target + 600,
            (target..target + 512).collect(),
            RevealAnswer::Reveals,
        ),
        // A has just left the 512-entry window.
        (
            target + 513,
            ((target + 1)..=target + 512).collect(),
            RevealAnswer::Expired,
        ),
        // No extra waiting period: an expired draw can be re-armed at once.
        (
            target + 100,
            ((target + 1)..target + 100).collect(),
            RevealAnswer::Expired,
        ),
    ];
    for (slot, produced, answer) in scenarios {
        let setup_committed = || {
            let Setup {
                mut env,
                organizer,
                fair,
            } = setup();
            enter_many(&mut env, &fair, 4);
            env.set_time(CLOSES_AT);
            assert_ok(env.commit_fair_draw(&organizer, &fair));
            assert_eq!(env.fair(&fair).target_slot, target);
            env.set_slot(slot);
            env.set_slot_hashes(&slot_entries(produced.iter().copied()));
            (env, organizer, fair)
        };

        let (mut env, caller, fair) = setup_committed();
        let reveal = env.reveal_fair_draw(&caller, &fair);
        match answer {
            RevealAnswer::Reveals => {
                assert_ok(reveal);
                verify_fair(&fair, &env.fair(&fair));
            }
            RevealAnswer::NotReached => assert_error(reveal, LuckySaveError::TargetSlotNotReached),
            RevealAnswer::Expired => assert_error(reveal, LuckySaveError::RevealExpired),
        }

        // The same state, with rearm_fair_draw instead.
        let (mut env, caller, fair) = setup_committed();
        let rearm = env.rearm_fair_draw(&caller, &fair);
        if answer == RevealAnswer::Expired {
            assert_ok(rearm);
            assert_eq!(env.fair(&fair).target_slot, slot + DRAW_DELAY_SLOTS);
            assert_eq!(env.fair(&fair).rearms, 1);
        } else {
            assert_error(rearm, LuckySaveError::FairRearmNotAllowed);
            assert_eq!(
                env.fair(&fair).target_slot,
                target,
                "{answer:?} at slot {slot}"
            );
            assert_eq!(env.fair(&fair).rearms, 0);
        }
    }
}

#[test]
fn winners_are_distinct_and_match_an_independent_recomputation() {
    // Many draws, each with its own slot hashes, list size and grant count.
    for (round, (applicants, wanted)) in [
        (1u16, 1u8),
        (2, 2),
        (3, 3),
        (5, 3),
        (12, 3),
        (13, 20),
        (20, 20),
        (40, 7),
        (64, 20),
    ]
    .into_iter()
    .enumerate()
    {
        let mut env = Env::without_pool();
        let organizer = env.new_user(1_000 * USDC);
        let mut args = FairArgs::grants(&env);
        args.winners_wanted = wanted;
        args.amount_per_winner = USDC;
        assert_ok(env.create_fair_draw(&organizer, &args));
        let fair = fair_address(&organizer.pubkey(), DRAW_ID);
        assert_ok(env.fund_fair_draw(&organizer, &fair, u64::from(wanted) * USDC));
        enter_many(&mut env, &fair, applicants);
        env.set_time(CLOSES_AT);
        assert_ok(env.commit_fair_draw(&organizer, &fair));
        let target = env.fair(&fair).target_slot;
        let seed = round as u8;
        env.produce_fair_slots(
            &fair,
            &[
                (target, sha256(&[b"A", &[seed]])),
                (target + LEADER_GAP_SLOTS, sha256(&[b"B", &[seed]])),
            ],
        );
        assert_ok(env.reveal_fair_draw(&organizer, &fair));
        let state = env.fair(&fair);
        assert_eq!(state.slot_hash_a, sha256(&[b"A", &[seed]]));
        assert_eq!(state.slot_hash_b, sha256(&[b"B", &[seed]]));
        let recipients = verify_fair(&fair, &state);
        assert_eq!(
            recipients.len(),
            usize::from(wanted).min(usize::from(applicants))
        );
        // Each recipient is paid exactly once; nobody else is.
        for (index, recipient) in recipients.iter().enumerate() {
            assert_ok(env.pay_fair_winner(&organizer, &fair, index as u8, recipient));
        }
        for i in 0..applicants {
            let expected = if recipients.contains(&wallet(i)) {
                USDC
            } else {
                0
            };
            let ata = env.ata(&wallet(i));
            let got = env
                .svm
                .get_account(&ata)
                .map_or(0, |_| env.token_balance(&ata));
            assert_eq!(got, expected);
        }
        env.assert_fair_invariants(&fair);
    }

    // Both slot hashes, and the list itself, feed the picks. The organizer
    // key is fixed, so the draw's address (part of the preimage) is too.
    let random_for = |hash_a: [u8; 32], hash_b: [u8; 32], extra: bool| {
        let mut env = Env::without_pool();
        let organizer = env.new_user_from_seed(42, 1_000 * USDC);
        let args = FairArgs::grants(&env);
        assert_ok(env.create_fair_draw(&organizer, &args));
        let fair = fair_address(&organizer.pubkey(), DRAW_ID);
        assert_ok(env.fund_fair_draw(&organizer, &fair, 3 * GRANT));
        enter_many(&mut env, &fair, 10);
        if extra {
            let relayer = env.relayer();
            assert_ok(env.enter_fair_draw(&relayer, &fair, &wallet(77)));
        }
        env.set_time(CLOSES_AT);
        assert_ok(env.commit_fair_draw(&organizer, &fair));
        let target = env.fair(&fair).target_slot;
        env.produce_fair_slots(
            &fair,
            &[(target, hash_a), (target + LEADER_GAP_SLOTS, hash_b)],
        );
        assert_ok(env.reveal_fair_draw(&organizer, &fair));
        let state = env.fair(&fair);
        verify_fair(&fair, &state);
        state.random
    };
    let base = random_for([1; 32], [2; 32], false);
    assert_eq!(random_for([1; 32], [2; 32], false), base);
    assert_ne!(random_for([1; 32], [3; 32], false), base);
    assert_ne!(random_for([4; 32], [2; 32], false), base);
    assert_ne!(random_for([2; 32], [1; 32], false), base);
    assert_ne!(
        random_for([1; 32], [2; 32], true),
        base,
        "one more applicant"
    );
}

// ------------------------------------------------------------------ payment

#[test]
fn double_payment_and_wrong_recipients_are_rejected() {
    let Setup {
        mut env,
        organizer,
        fair,
    } = setup();
    let applicants = enter_many(&mut env, &fair, 7);
    let cranker = env.new_user(0);
    // Nothing to pay before the reveal.
    assert_error(
        env.pay_fair_winner(&cranker, &fair, 0, &applicants[0]),
        LuckySaveError::FairNotRevealed,
    );
    commit_and_reveal(&mut env, &fair, &cranker);
    let state = env.fair(&fair);
    let recipients = verify_fair(&fair, &state);
    let loser = *applicants.iter().find(|a| !recipients.contains(a)).unwrap();

    // Only the recipient at that position, and only positions that exist.
    assert_error(
        env.pay_fair_winner(&cranker, &fair, 0, &loser),
        LuckySaveError::NotAWinner,
    );
    assert_error(
        env.pay_fair_winner(&cranker, &fair, 0, &recipients[1]),
        LuckySaveError::NotAWinner,
    );
    assert_error(
        env.pay_fair_winner(&cranker, &fair, 3, &recipients[0]),
        LuckySaveError::NotAWinner,
    );
    assert_error(
        env.pay_fair_winner(&cranker, &fair, 255, &recipients[0]),
        LuckySaveError::NotAWinner,
    );

    // The recipient's token account may already exist.
    env.create_ata(&recipients[1]);
    assert_ok(env.pay_fair_winner(&cranker, &fair, 1, &recipients[1]));
    assert_eq!(env.token_balance(&env.ata(&recipients[1])), GRANT);
    assert_error(
        env.pay_fair_winner(&cranker, &fair, 1, &recipients[1]),
        LuckySaveError::AlreadyPaid,
    );
    // Even the organizer cannot pay twice, or close before everyone is paid.
    assert_error(
        env.pay_fair_winner(&organizer, &fair, 1, &recipients[1]),
        LuckySaveError::AlreadyPaid,
    );
    assert_error(
        env.close_fair_draw(&organizer, &fair),
        LuckySaveError::CloseNotAllowed,
    );
    assert_eq!(env.fair(&fair).paid, vec![false, true, false]);
    assert_eq!(env.token_balance(&env.ata(&fair)), 2 * GRANT);
    env.assert_fair_invariants(&fair);

    for index in [0u8, 2] {
        assert_ok(env.pay_fair_winner(&cranker, &fair, index, &recipients[usize::from(index)]));
    }
    for index in 0..3u8 {
        assert_error(
            env.pay_fair_winner(&cranker, &fair, index, &recipients[usize::from(index)]),
            LuckySaveError::AlreadyPaid,
        );
    }
    assert_ok(env.close_fair_draw(&organizer, &fair));
    assert_error(
        env.pay_fair_winner(&cranker, &fair, 0, &recipients[0]),
        LuckySaveError::FairNotRevealed,
    );
    for recipient in &recipients {
        assert_eq!(env.token_balance(&env.ata(recipient)), GRANT);
    }
}

// -------------------------------------------------------------------- close

#[test]
fn close_reclaims_leftover_funds_only_when_allowed() {
    // Over-funded: $200 for 3 grants of $50.
    let Setup {
        mut env,
        organizer,
        fair,
    } = setup_with(FairArgs::grants, 4 * GRANT);
    let organizer_ata = env.ata(&organizer.pubkey());
    let applicants = enter_many(&mut env, &fair, 5);
    let mallory = env.new_user(0);

    // Not while applications are open, nor after the deadline with applicants.
    assert_error(
        env.close_fair_draw(&organizer, &fair),
        LuckySaveError::CloseNotAllowed,
    );
    env.set_time(CLOSES_AT);
    assert_error(
        env.close_fair_draw(&organizer, &fair),
        LuckySaveError::CloseNotAllowed,
    );
    // Not once the list is locked, nor before every recipient is paid.
    assert_ok(env.commit_fair_draw(&mallory, &fair));
    assert_error(
        env.close_fair_draw(&organizer, &fair),
        LuckySaveError::CloseNotAllowed,
    );
    env.produce_fair_slots(&fair, &[]);
    assert_ok(env.reveal_fair_draw(&mallory, &fair));
    let recipients = verify_fair(&fair, &env.fair(&fair));
    assert_ok(env.pay_fair_winner(&mallory, &fair, 0, &recipients[0]));
    assert_ok(env.pay_fair_winner(&mallory, &fair, 1, &recipients[1]));
    assert_error(
        env.close_fair_draw(&organizer, &fair),
        LuckySaveError::CloseNotAllowed,
    );
    assert_ok(env.pay_fair_winner(&mallory, &fair, 2, &recipients[2]));

    // Only the organizer, and only to the organizer's own account.
    assert_error(
        env.close_fair_draw(&mallory, &fair),
        LuckySaveError::Unauthorized,
    );
    let before = env.token_balance(&organizer_ata);
    let meta = assert_ok(env.close_fair_draw(&organizer, &fair));
    let closed = events::<FairDrawClosed>(&meta);
    assert_eq!(closed[0].fair_draw, fair);
    assert_eq!(closed[0].organizer, organizer.pubkey());
    assert_eq!(closed[0].reclaimed, GRANT);
    assert_eq!(env.token_balance(&organizer_ata), before + GRANT);
    assert_eq!(env.token_balance(&env.ata(&fair)), 0);
    assert_eq!(env.fair(&fair).status, FairStatus::Closed);
    // A closed draw takes no more entries or funding; money sent to its
    // vault later can still be swept back by its organizer.
    assert_error(
        env.enter_fair_draw(&mallory, &fair, &mallory.pubkey()),
        LuckySaveError::FairNotOpen,
    );
    assert_error(
        env.fund_fair_draw(&organizer, &fair, USDC),
        LuckySaveError::FairNotOpen,
    );
    let stray = env.new_user(3 * USDC);
    let ix = spl_token::instruction::transfer_checked(
        &spl_token::ID,
        &env.ata(&stray.pubkey()),
        &env.mint,
        &env.ata(&fair),
        &stray.pubkey(),
        &[],
        3 * USDC,
        DECIMALS,
    )
    .unwrap();
    assert_ok(env.send_ixs(&[ix], &stray, &[&stray]));
    let meta = assert_ok(env.close_fair_draw(&organizer, &fair));
    assert_eq!(events::<FairDrawClosed>(&meta)[0].reclaimed, 3 * USDC);
    assert_eq!(env.token_balance(&organizer_ata), before + GRANT + 3 * USDC);
    verify_fair(&fair, &env.fair(&fair));
    assert_eq!(applicants.len(), 5);

    // Nobody applied: close after the deadline (not before) reclaims everything.
    let mut args = FairArgs::grants(&env);
    args.draw_id = 2;
    args.closes_at = CLOSES_AT + 500;
    assert_ok(env.create_fair_draw(&organizer, &args));
    let empty = fair_address(&organizer.pubkey(), 2);
    assert_ok(env.fund_fair_draw(&organizer, &empty, 3 * GRANT));
    assert_error(
        env.close_fair_draw(&organizer, &empty),
        LuckySaveError::CloseNotAllowed,
    );
    env.set_time(CLOSES_AT + 500);
    let before = env.token_balance(&organizer_ata);
    let meta = assert_ok(env.close_fair_draw(&organizer, &empty));
    assert_eq!(events::<FairDrawClosed>(&meta)[0].reclaimed, 3 * GRANT);
    assert_eq!(env.token_balance(&organizer_ata), before + 3 * GRANT);
    assert_eq!(env.fair(&empty).status, FairStatus::Closed);
    assert_error(
        env.commit_fair_draw(&organizer, &empty),
        LuckySaveError::FairNotOpen,
    );
}

#[test]
fn close_creates_the_organizers_token_account_if_needed() {
    // Funded by a sponsor, so the organizer never had a USDC account.
    let mut env = Env::without_pool();
    let organizer = env.new_user(0);
    let args = FairArgs::grants(&env);
    assert_ok(env.create_fair_draw(&organizer, &args));
    let fair = fair_address(&organizer.pubkey(), DRAW_ID);
    let sponsor = env.new_user(500 * USDC);
    assert_ok(env.fund_fair_draw(&sponsor, &fair, 3 * GRANT + 7));
    enter_many(&mut env, &fair, 3);
    let cranker = env.new_user(0);
    commit_and_reveal(&mut env, &fair, &cranker);
    let recipients = verify_fair(&fair, &env.fair(&fair));
    for (index, recipient) in recipients.iter().enumerate() {
        assert_ok(env.pay_fair_winner(&cranker, &fair, index as u8, recipient));
    }
    assert!(env.svm.get_account(&env.ata(&organizer.pubkey())).is_none());
    assert_ok(env.close_fair_draw(&organizer, &fair));
    assert_eq!(env.token_balance(&env.ata(&organizer.pubkey())), 7);
}

#[test]
fn an_unpayable_recipient_blocks_close_only_until_the_payout_grace_ends() {
    // The review's attack: a recipient hands its token account to another
    // owner before the draw, so it can never be paid, all_paid() never holds
    // and the vault (its grant plus any surplus) would be locked forever.
    let Setup {
        mut env,
        organizer,
        fair,
    } = setup_with(FairArgs::grants, 4 * GRANT);
    let organizer_ata = env.ata(&organizer.pubkey());
    let (alice, bob, mallory) = (env.new_user(0), env.new_user(0), env.new_user(0));
    for applicant in [&alice, &bob, &mallory] {
        assert_ok(env.enter_fair_draw(applicant, &fair, &applicant.pubkey()));
    }
    let mallory_ata = env.create_ata(&mallory.pubkey());
    let elsewhere = env.new_user(0);
    let ix = spl_token::instruction::set_authority(
        &spl_token::ID,
        &mallory_ata,
        Some(&elsewhere.pubkey()),
        spl_token::instruction::AuthorityType::AccountOwner,
        &mallory.pubkey(),
        &[],
    )
    .unwrap();
    assert_ok(env.send_ixs(&[ix], &mallory, &[&mallory]));

    // Three grants, three applicants: everyone is picked.
    let cranker = env.new_user(0);
    commit_and_reveal(&mut env, &fair, &cranker);
    let state = env.fair(&fair);
    let recipients = verify_fair(&fair, &state);
    let index_of = |key: Pubkey| recipients.iter().position(|r| *r == key).unwrap() as u8;
    assert_ok(env.pay_fair_winner(&cranker, &fair, index_of(alice.pubkey()), &alice.pubkey()));
    assert_custom_error(
        env.pay_fair_winner(
            &cranker,
            &fair,
            index_of(mallory.pubkey()),
            &mallory.pubkey(),
        ),
        anchor_lang::error::ErrorCode::ConstraintTokenOwner.into(),
        "ConstraintTokenOwner",
    );

    // Until the grace period ends, close waits for the payments.
    let grace_ends = state.revealed_at + FAIR_PAYOUT_GRACE_SECS;
    for time in [state.revealed_at, grace_ends - 1] {
        env.set_time(time);
        assert_error(
            env.close_fair_draw(&organizer, &fair),
            LuckySaveError::CloseNotAllowed,
        );
    }
    // Payment stays permissionless all along, even late.
    assert_ok(env.pay_fair_winner(&cranker, &fair, index_of(bob.pubkey()), &bob.pubkey()));
    env.assert_fair_invariants(&fair);

    // Then the organizer can close: the unpaid grant and the surplus come back.
    env.set_time(grace_ends);
    assert_error(
        env.close_fair_draw(&cranker, &fair),
        LuckySaveError::Unauthorized,
    );
    let before = env.token_balance(&organizer_ata);
    let meta = assert_ok(env.close_fair_draw(&organizer, &fair));
    assert_eq!(events::<FairDrawClosed>(&meta)[0].reclaimed, 2 * GRANT);
    assert_eq!(env.token_balance(&organizer_ata), before + 2 * GRANT);
    assert_eq!(env.token_balance(&env.ata(&fair)), 0);
    let state = env.fair(&fair);
    assert_eq!(state.status, FairStatus::Closed);
    assert_eq!(state.paid.iter().filter(|p| !**p).count(), 1);
    assert!(!state.paid[usize::from(index_of(mallory.pubkey()))]);
    // A closed draw pays no one.
    assert_error(
        env.pay_fair_winner(&cranker, &fair, index_of(alice.pubkey()), &alice.pubkey()),
        LuckySaveError::FairNotRevealed,
    );
    for paid in [&alice, &bob] {
        assert_eq!(env.token_balance(&env.ata(&paid.pubkey())), GRANT);
    }
    assert_eq!(env.token_balance(&mallory_ata), 0);
    verify_fair(&fair, &state);
}

// --------------------------------------------------------- allocation mode

#[test]
fn allocation_only_draws_pick_recipients_without_payments() {
    // "4 school seats": $0 per recipient, nothing to fund.
    let mut env = Env::without_pool();
    let organizer = env.new_user(0);
    let mut args = FairArgs::grants(&env);
    args.name = "4 school seats".to_string();
    args.criteria = "Children living in Bole sub-city".to_string();
    args.amount_per_winner = 0;
    args.winners_wanted = 4;
    assert_ok(env.create_fair_draw(&organizer, &args));
    let fair = fair_address(&organizer.pubkey(), DRAW_ID);
    assert_eq!(env.token_balance(&env.ata(&fair)), 0);

    let sponsor = env.new_user(10 * USDC);
    assert_error(
        env.fund_fair_draw(&sponsor, &fair, USDC),
        LuckySaveError::NothingToPay,
    );
    let applicants = enter_many(&mut env, &fair, 9);

    // No funding needed to lock the list.
    let cranker = env.new_user(0);
    commit_and_reveal(&mut env, &fair, &cranker);
    let state = env.fair(&fair);
    assert_eq!(state.status, FairStatus::Revealed);
    let recipients = verify_fair(&fair, &state);
    assert_eq!(recipients.len(), 4);
    assert!(recipients.iter().all(|r| applicants.contains(r)));
    assert_eq!(state.paid, vec![false; 4]);

    // There is nothing to pay, and the organizer can close at once.
    assert_error(
        env.pay_fair_winner(&cranker, &fair, 0, &recipients[0]),
        LuckySaveError::NothingToPay,
    );
    assert!(env.svm.get_account(&env.ata(&recipients[0])).is_none());
    let meta = assert_ok(env.close_fair_draw(&organizer, &fair));
    assert_eq!(events::<FairDrawClosed>(&meta)[0].reclaimed, 0);
    let state = env.fair(&fair);
    assert_eq!(state.status, FairStatus::Closed);
    verify_fair(&fair, &state);
}

// --------------------------------------------------------------- validation

#[test]
fn create_fair_draw_validates_its_inputs() {
    let mut env = Env::without_pool();
    let organizer = env.new_user(0);
    let base = FairArgs::grants(&env);
    let fair = fair_address(&organizer.pubkey(), DRAW_ID);
    let invalid: Vec<(FairArgs, LuckySaveError)> = vec![
        (
            FairArgs {
                name: " \t ".to_string(),
                ..base.clone()
            },
            LuckySaveError::InvalidFairName,
        ),
        (
            FairArgs {
                name: "x".repeat(33),
                ..base.clone()
            },
            LuckySaveError::InvalidFairName,
        ),
        (
            FairArgs {
                criteria: "c".repeat(201),
                ..base.clone()
            },
            LuckySaveError::InvalidCriteria,
        ),
        (
            FairArgs {
                winners_wanted: 0,
                ..base.clone()
            },
            LuckySaveError::InvalidWinnersWanted,
        ),
        (
            FairArgs {
                winners_wanted: MAX_FAIR_WINNERS + 1,
                ..base.clone()
            },
            LuckySaveError::InvalidWinnersWanted,
        ),
        (
            FairArgs {
                closes_at: START_TS,
                ..base.clone()
            },
            LuckySaveError::InvalidDeadline,
        ),
        (
            FairArgs {
                closes_at: START_TS + MAX_FAIR_OPEN_SECS + 1,
                ..base.clone()
            },
            LuckySaveError::InvalidDeadline,
        ),
        // Milliseconds by mistake.
        (
            FairArgs {
                closes_at: CLOSES_AT * 1_000,
                ..base.clone()
            },
            LuckySaveError::InvalidDeadline,
        ),
        (
            FairArgs {
                amount_per_winner: u64::MAX / 2,
                ..base.clone()
            },
            LuckySaveError::MathOverflow,
        ),
    ];
    for (args, error) in invalid {
        assert_error(env.create_fair_draw(&organizer, &args), error);
        assert!(env.svm.get_account(&fair).is_none(), "{args:?}");
    }

    // The limits themselves are fine; the name and criteria are trimmed.
    let ok = FairArgs {
        name: format!("  {}\n", "y".repeat(32)),
        criteria: format!(" {} ", "\u{e9}".repeat(100)),
        winners_wanted: MAX_FAIR_WINNERS,
        closes_at: START_TS + MAX_FAIR_OPEN_SECS,
        ..base.clone()
    };
    assert_ok(env.create_fair_draw(&organizer, &ok));
    let state = env.fair(&fair);
    assert_eq!(state.name, "y".repeat(32));
    assert_eq!(state.criteria, "\u{e9}".repeat(100));
    assert_eq!(state.winners_wanted, MAX_FAIR_WINNERS);
    // The id is taken for this organizer, but free for another one.
    assert!(env.create_fair_draw(&organizer, &base).is_err());
    let other = env.new_user(0);
    assert_ok(env.create_fair_draw(&other, &base));
    assert_eq!(
        env.fair(&fair_address(&other.pubkey(), DRAW_ID)).organizer,
        other.pubkey()
    );
    // Empty criteria are allowed; a vault ATA created in advance is accepted.
    let third = env.new_user(0);
    let third_fair = fair_address(&third.pubkey(), 9);
    env.create_ata(&third_fair);
    let args = FairArgs {
        draw_id: 9,
        criteria: String::new(),
        ..base.clone()
    };
    assert_ok(env.create_fair_draw(&third, &args));
    assert_eq!(env.fair(&third_fair).criteria, "");
    assert_eq!(env.fair(&third_fair).vault, env.ata(&third_fair));
}

#[test]
fn fund_fair_draw_rules() {
    let Setup {
        mut env,
        organizer,
        fair,
    } = setup_with(FairArgs::grants, 0);
    assert_error(
        env.fund_fair_draw(&organizer, &fair, 0),
        LuckySaveError::AmountTooSmall,
    );
    // Only into this draw's vault.
    let mut args = FairArgs::grants(&env);
    args.draw_id = 2;
    assert_ok(env.create_fair_draw(&organizer, &args));
    let other = fair_address(&organizer.pubkey(), 2);
    let ix = Instruction::new_with_bytes(
        luckysave::id(),
        &luckysave::instruction::FundFairDraw { amount: USDC }.data(),
        luckysave::accounts::FundFairDraw {
            funder: organizer.pubkey(),
            fair_draw: fair,
            mint: env.mint,
            vault: env.ata(&other),
            funder_token_account: env.ata(&organizer.pubkey()),
            token_program: spl_token::ID,
        }
        .to_account_metas(None),
    );
    assert_custom_error(
        env.send_ixs(&[ix], &organizer, &[&organizer]),
        anchor_lang::error::ErrorCode::ConstraintHasOne.into(),
        "ConstraintHasOne",
    );
    assert_ok(env.fund_fair_draw(&organizer, &fair, USDC));
    assert_eq!(env.token_balance(&env.ata(&fair)), USDC);
    assert_eq!(env.token_balance(&env.ata(&other)), 0);
}

// ----------------------------------------------------------------- capacity

#[test]
fn a_full_draw_of_200_applicants_and_20_grants_fits_the_compute_budget() {
    let mut env = Env::without_pool();
    let organizer = env.new_user(1_000 * USDC);
    let mut args = FairArgs::grants(&env);
    args.winners_wanted = MAX_FAIR_WINNERS;
    args.amount_per_winner = 10 * USDC;
    args.criteria = "c".repeat(usize::from(MAX_CRITERIA_LEN));
    assert_ok(env.create_fair_draw(&organizer, &args));
    let fair = fair_address(&organizer.pubkey(), DRAW_ID);
    assert_ok(env.fund_fair_draw(&organizer, &fair, 200 * USDC));

    let relayer = env.relayer();
    let mut max_enter = 0;
    for i in 0..MAX_FAIR_ENTRANTS {
        let meta = assert_ok(env.enter_fair_draw(&relayer, &fair, &wallet(i)));
        max_enter = max_enter.max(meta.compute_units_consumed);
    }
    // Removals before the deadline fill the list of removed wallets.
    let mut max_remove = 0;
    for i in 0..MAX_FAIR_REMOVED {
        let meta = assert_ok(env.remove_entrant(&organizer, &fair, &wallet(i), [1; 32]));
        max_remove = max_remove.max(meta.compute_units_consumed);
        let meta = assert_ok(env.enter_fair_draw(&relayer, &fair, &wallet(1_000 + i)));
        max_enter = max_enter.max(meta.compute_units_consumed);
    }
    let state = env.fair(&fair);
    assert_eq!(state.entrants.len(), usize::from(MAX_FAIR_ENTRANTS));
    assert_eq!(state.removed.len(), usize::from(MAX_FAIR_REMOVED));
    // The list of removed wallets is full: one more removal still works (it
    // is just not remembered), and frees a place.
    let meta = assert_ok(env.remove_entrant(&organizer, &fair, &wallet(MAX_FAIR_REMOVED), [1; 32]));
    max_remove = max_remove.max(meta.compute_units_consumed);
    assert_eq!(env.fair(&fair).removed.len(), usize::from(MAX_FAIR_REMOVED));
    println!("remove with 200 applicants: at most {max_remove} compute units");
    assert!(max_remove < 200_000);
    let meta = assert_ok(env.enter_fair_draw(&relayer, &fair, &wallet(2_000)));
    max_enter = max_enter.max(meta.compute_units_consumed);
    assert_error(
        env.enter_fair_draw(&relayer, &fair, &wallet(2_001)),
        LuckySaveError::FairFull,
    );
    println!("enter with up to 200 applicants: at most {max_enter} compute units");
    assert!(max_enter < 200_000);

    env.set_time(CLOSES_AT);
    let meta = assert_ok(env.commit_fair_draw(&relayer, &fair));
    println!(
        "commit with 200 applicants: {} compute units",
        meta.compute_units_consumed
    );
    assert!(meta.compute_units_consumed < 200_000);

    // Worst case reveal: a full 512-entry SlotHashes window.
    let target = env.fair(&fair).target_slot;
    let now = target + 50;
    env.set_slot(now);
    env.set_slot_hashes(&slot_entries((now - 512)..now));
    let meta = assert_ok(env.reveal_fair_draw(&relayer, &fair));
    println!(
        "reveal with 200 applicants, 20 grants and 512 slot hashes: {} compute units",
        meta.compute_units_consumed
    );
    assert!(meta.compute_units_consumed < 200_000);
    let state = env.fair(&fair);
    let account = env.svm.get_account(&fair).unwrap();
    assert_eq!(account.data.len(), 8 + FairDraw::INIT_SPACE);
    assert!(account.data.len() <= 10_240);
    let recipients = verify_fair(&fair, &state);
    assert_eq!(recipients.len(), usize::from(MAX_FAIR_WINNERS));

    let mut max_pay = 0;
    for (index, recipient) in recipients.iter().enumerate() {
        let meta = assert_ok(env.pay_fair_winner(&relayer, &fair, index as u8, recipient));
        max_pay = max_pay.max(meta.compute_units_consumed);
        assert_eq!(env.token_balance(&env.ata(recipient)), 10 * USDC);
    }
    println!("pay a recipient (creating the token account): at most {max_pay} compute units");
    assert!(max_pay < 200_000);
    let meta = assert_ok(env.close_fair_draw(&organizer, &fair));
    println!("close: {} compute units", meta.compute_units_consumed);
    assert!(meta.compute_units_consumed < 200_000);
    assert_eq!(env.token_balance(&env.ata(&organizer.pubkey())), 800 * USDC);
}

// -------------------------------------------------------------- test vector

/// Fixed slot hashes for the deterministic fair draw and
/// `docs/fair-draw-test-vector.json`.
fn vector_slot_hashes() -> ([u8; 32], [u8; 32]) {
    (
        sha256(&[b"LuckySave Fair Grants test vector: slot hash A"]),
        sha256(&[b"LuckySave Fair Grants test vector: slot hash B"]),
    )
}

#[test]
fn deterministic_fair_draw_picks_expected_winners_and_writes_test_vector() {
    // Deterministic keys: the organizer and 12 applicants (half through the relayer).
    let mut env = Env::without_pool();
    let organizer = env.new_user_from_seed(100, 1_000 * USDC);
    let args = FairArgs::grants(&env);
    assert_ok(env.create_fair_draw(&organizer, &args));
    let fair = fair_address(&organizer.pubkey(), DRAW_ID);
    assert_ok(env.fund_fair_draw(&organizer, &fair, 3 * GRANT));
    let relayer = env.relayer();
    let mut entrants = Vec::new();
    for seed in 1..=12u8 {
        let applicant = env.new_user_from_seed(seed, 0);
        let signer = if seed % 2 == 1 { &applicant } else { &relayer };
        assert_ok(env.enter_fair_draw(signer, &fair, &applicant.pubkey()));
        entrants.push(applicant.pubkey());
    }

    env.set_time(CLOSES_AT);
    assert_ok(env.commit_fair_draw(&organizer, &fair));
    let target = env.fair(&fair).target_slot;
    assert_eq!(target, START_SLOT + DRAW_DELAY_SLOTS);
    let (slot_hash_a, slot_hash_b) = vector_slot_hashes();
    let b_slot = target + LEADER_GAP_SLOTS;
    env.produce_fair_slots(&fair, &[(target, slot_hash_a), (b_slot, slot_hash_b)]);
    let meta = assert_ok(env.reveal_fair_draw(&organizer, &fair));
    println!(
        "reveal with 12 applicants and 3 grants: {} compute units",
        meta.compute_units_consumed
    );

    // Expected outcome, computed independently of the program's code, and
    // pinned (cross-checked with an independent Python implementation) so
    // any change to the algorithm, the seeds or the program ID is caught.
    let keys: Vec<&[u8]> = entrants.iter().map(|k| k.as_ref()).collect();
    let list_hash = sha256(&keys);
    let random = sha256(&[&slot_hash_a, &slot_hash_b, fair.as_ref(), &list_hash]);
    let picks = expected_picks(&random, entrants.len(), 3);
    let winners: Vec<u16> = picks.iter().map(|(_, _, w)| *w).collect();
    println!(
        "fair draw {fair}, list hash {}, random {}, winners {winners:?}",
        hex(&list_hash),
        hex(&random)
    );
    assert_eq!(fair.to_string(), PINNED_FAIR_DRAW);
    assert_eq!(hex(&list_hash), PINNED_LIST_HASH);
    assert_eq!(hex(&random), PINNED_RANDOM);
    assert_eq!(winners, PINNED_WINNERS);

    let state = env.fair(&fair);
    assert_eq!(state.target_slot, target);
    assert_eq!(
        (state.hash_slot_a, state.slot_hash_a),
        (target, slot_hash_a)
    );
    assert_eq!(
        (state.hash_slot_b, state.slot_hash_b),
        (b_slot, slot_hash_b)
    );
    assert_eq!(state.list_hash, list_hash);
    assert_eq!(state.random, random);
    assert_eq!(state.winners, winners);
    verify_fair(&fair, &state);
    let recipients: Vec<Pubkey> = winners.iter().map(|w| entrants[usize::from(*w)]).collect();
    assert_eq!(events::<FairDrawRevealed>(&meta)[0].wallets, recipients);

    write_fair_test_vector(&fair, &state, &picks);

    for (index, recipient) in recipients.iter().enumerate() {
        assert_ok(env.pay_fair_winner(&organizer, &fair, index as u8, recipient));
        assert_eq!(env.token_balance(&env.ata(recipient)), GRANT);
    }
    assert_ok(env.close_fair_draw(&organizer, &fair));
}

const PINNED_FAIR_DRAW: &str = "FaAYXp2pfezN527WGJAq8YAZJxkwjQJaoXz9frkEh6xy";
const PINNED_LIST_HASH: &str = "adb635cb8cc071d35fb331b7ed9f5a97cafe4c7d1d8160f06e11b7bd4630580f";
const PINNED_RANDOM: &str = "8480e133f6cdfd9cbd8c1af1780d9a722ac76ef471653381dfc446c7a0c73547";
const PINNED_WINNERS: [u16; 3] = [6, 11, 7];

/// Writes `docs/fair-draw-test-vector.json` in the format given in SPEC.md.
fn write_fair_test_vector(fair_key: &Pubkey, fair: &FairDraw, picks: &[(u64, usize, u16)]) {
    let entrants = fair
        .entrants
        .iter()
        .map(|e| format!("    {{ \"wallet\": \"{}\", \"via\": {} }}", e.wallet, e.via))
        .collect::<Vec<_>>()
        .join(",\n");
    let steps = picks
        .iter()
        .enumerate()
        .map(|(i, (r, j, winner))| {
            format!("    {{ \"i\": {i}, \"r\": \"{r}\", \"j\": {j}, \"winner\": {winner} }}")
        })
        .collect::<Vec<_>>()
        .join(",\n");
    let winners = fair
        .winners
        .iter()
        .map(u16::to_string)
        .collect::<Vec<_>>()
        .join(", ");
    let wallets = fair
        .winners
        .iter()
        .map(|w| format!("    \"{}\"", fair.entrants[usize::from(*w)].wallet))
        .collect::<Vec<_>>()
        .join(",\n");
    let json = format!(
        "{{\n  \"fair_draw\": \"{}\",\n  \"organizer\": \"{}\",\n  \"draw_id\": \"{}\",\n  \"amount_per_winner\": \"{}\",\n  \"winners_wanted\": {},\n  \"target_slot\": \"{}\",\n  \"hash_slot_a\": \"{}\",\n  \"slot_hash_a\": \"{}\",\n  \"hash_slot_b\": \"{}\",\n  \"slot_hash_b\": \"{}\",\n  \"entrants\": [\n{}\n  ],\n  \"list_hash\": \"{}\",\n  \"random\": \"{}\",\n  \"picks\": [\n{}\n  ],\n  \"winners\": [{}],\n  \"winner_wallets\": [\n{}\n  ]\n}}\n",
        fair_key,
        fair.organizer,
        fair.draw_id,
        fair.amount_per_winner,
        fair.winners_wanted,
        fair.target_slot,
        fair.hash_slot_a,
        hex(&fair.slot_hash_a),
        fair.hash_slot_b,
        hex(&fair.slot_hash_b),
        entrants,
        hex(&fair.list_hash),
        hex(&fair.random),
        steps,
        winners,
        wallets,
    );
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../docs/fair-draw-test-vector.json"
    );
    std::fs::write(path, json).expect("write docs/fair-draw-test-vector.json");
}
