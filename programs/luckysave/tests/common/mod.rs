//! LiteSVM harness for the LuckySave integration tests.
#![allow(dead_code, clippy::result_large_err)]

use {
    anchor_lang::{
        prelude::{Clock, Pubkey},
        solana_program::{
            instruction::Instruction, program_pack::Pack, system_instruction, system_program,
        },
        AccountDeserialize, AnchorDeserialize, Discriminator, InstructionData, ToAccountMetas,
    },
    anchor_spl::{
        associated_token::{self, get_associated_token_address, spl_associated_token_account},
        token::spl_token,
    },
    litesvm::{
        types::{FailedTransactionMetadata, TransactionMetadata},
        LiteSVM,
    },
    luckysave::{
        constants::{
            DEPOSIT_SEED, DRAW_SEED, LEADER_GAP_SLOTS, MIN_DEPOSIT, POOL_SEED, RECEIPT_SEED,
            SLOT_HASHES_SYSVAR_ID,
        },
        error::LuckySaveError,
        state::{Pool, PoolStatus, Saver},
    },
    solana_hash::Hash,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_slot_hashes::SlotHashes,
    solana_transaction::{versioned::VersionedTransaction, InstructionError, TransactionError},
};

pub const USDC: u64 = 1_000_000;
pub const DECIMALS: u8 = 6;
pub const POOL_ID: u64 = 1;
pub const POOL_NAME: &str = "Family Circle";
pub const DRAW_INTERVAL_SECS: i64 = 3_600;
pub const START_SLOT: u64 = 1_000;
pub const START_TS: i64 = 1_800_000_000;
const SOL: u64 = 1_000_000_000;

pub type TxResult = Result<TransactionMetadata, FailedTransactionMetadata>;

pub struct Env {
    pub svm: LiteSVM,
    pub authority: Keypair,
    pub relayer: Keypair,
    pub mint_authority: Keypair,
    pub mint: Pubkey,
    pub pool: Pubkey,
    pub vault: Pubkey,
}

impl Env {
    /// Program loaded, clock set, a 6-decimal mock USDC mint, and pool `POOL_ID`
    /// (named `POOL_NAME`) initialized.
    pub fn new() -> Self {
        let mut env = Self::without_pool();
        let authority = env.authority.insecure_clone();
        let relayer = env.relayer.pubkey();
        assert_ok(env.initialize_pool(&authority, POOL_ID, POOL_NAME, DRAW_INTERVAL_SECS, relayer));
        env
    }

    /// Program loaded, clock set and mint created; no pool yet.
    pub fn without_pool() -> Self {
        let mut svm = LiteSVM::new();
        let program = include_bytes!(concat!(
            env!("CARGO_TARGET_TMPDIR"),
            "/../deploy/luckysave.so"
        ));
        svm.add_program(luckysave::id(), program).unwrap();

        let mut clock = svm.get_sysvar::<Clock>();
        clock.slot = START_SLOT;
        clock.unix_timestamp = START_TS;
        svm.set_sysvar(&clock);

        let authority = Keypair::new();
        let relayer = Keypair::new();
        let mint_authority = Keypair::new();
        for kp in [&authority, &relayer, &mint_authority] {
            svm.airdrop(&kp.pubkey(), 10 * SOL).unwrap();
        }

        let mint = Keypair::new();
        let rent = svm.minimum_balance_for_rent_exemption(spl_token::state::Mint::LEN);
        let ixs = [
            system_instruction::create_account(
                &mint_authority.pubkey(),
                &mint.pubkey(),
                rent,
                spl_token::state::Mint::LEN as u64,
                &spl_token::ID,
            ),
            spl_token::instruction::initialize_mint2(
                &spl_token::ID,
                &mint.pubkey(),
                &mint_authority.pubkey(),
                None,
                DECIMALS,
            )
            .unwrap(),
        ];
        assert_ok(send(
            &mut svm,
            &ixs,
            &mint_authority,
            &[&mint_authority, &mint],
        ));

        let pool = pool_address(POOL_ID);
        let vault = get_associated_token_address(&pool, &mint.pubkey());
        Self {
            svm,
            authority,
            relayer,
            mint_authority,
            mint: mint.pubkey(),
            pool,
            vault,
        }
    }

    pub fn relayer(&self) -> Keypair {
        self.relayer.insecure_clone()
    }

    pub fn authority(&self) -> Keypair {
        self.authority.insecure_clone()
    }

    /// Points `pool`, `vault` and every pool helper below at circle `pool_id`.
    pub fn use_pool(&mut self, pool_id: u64) {
        self.pool = pool_address(pool_id);
        self.vault = get_associated_token_address(&self.pool, &self.mint);
    }

    // ---------------------------------------------------------------- clock

    pub fn clock(&self) -> Clock {
        self.svm.get_sysvar::<Clock>()
    }

    pub fn set_slot(&mut self, slot: u64) {
        let mut clock = self.clock();
        clock.slot = slot;
        self.svm.set_sysvar(&clock);
    }

    pub fn set_time(&mut self, unix_timestamp: i64) {
        let mut clock = self.clock();
        clock.unix_timestamp = unix_timestamp;
        self.svm.set_sysvar(&clock);
    }

    /// Replaces the SlotHashes sysvar. `SlotHashes::new` sorts newest first,
    /// exactly like the runtime.
    pub fn set_slot_hashes(&mut self, entries: &[(u64, [u8; 32])]) {
        let entries: Vec<(u64, Hash)> = entries
            .iter()
            .map(|(slot, hash)| (*slot, Hash::new_from_array(*hash)))
            .collect();
        self.svm.set_sysvar(&SlotHashes::new(&entries));
    }

    // ---------------------------------------------------------------- tokens

    /// A funded wallet with an ATA holding `usdc` base units (no ATA if 0).
    pub fn new_user(&mut self, usdc: u64) -> Keypair {
        self.user_from_keypair(Keypair::new(), usdc)
    }

    /// Like `new_user`, with a deterministic key.
    pub fn new_user_from_seed(&mut self, seed: u8, usdc: u64) -> Keypair {
        self.user_from_keypair(Keypair::new_from_array([seed; 32]), usdc)
    }

    fn user_from_keypair(&mut self, user: Keypair, usdc: u64) -> Keypair {
        self.svm.airdrop(&user.pubkey(), 10 * SOL).unwrap();
        if usdc > 0 {
            self.mint_to(&user.pubkey(), usdc);
        }
        user
    }

    pub fn ata(&self, owner: &Pubkey) -> Pubkey {
        get_associated_token_address(owner, &self.mint)
    }

    pub fn create_ata(&mut self, owner: &Pubkey) -> Pubkey {
        let payer = self.mint_authority.insecure_clone();
        let ix = spl_associated_token_account::instruction::create_associated_token_account(
            &payer.pubkey(),
            owner,
            &self.mint,
            &spl_token::ID,
        );
        assert_ok(send(&mut self.svm, &[ix], &payer, &[&payer]));
        self.ata(owner)
    }

    /// Mints mock USDC to `owner`'s ATA, creating the ATA if needed.
    pub fn mint_to(&mut self, owner: &Pubkey, amount: u64) {
        let ata = self.ata(owner);
        if self.svm.get_account(&ata).is_none() {
            self.create_ata(owner);
        }
        let authority = self.mint_authority.insecure_clone();
        let ix = spl_token::instruction::mint_to(
            &spl_token::ID,
            &self.mint,
            &ata,
            &authority.pubkey(),
            &[],
            amount,
        )
        .unwrap();
        assert_ok(send(&mut self.svm, &[ix], &authority, &[&authority]));
    }

    /// A plain SPL transfer into the vault (what a Pollar `sendPayment` to the
    /// pool PDA does): it arrives unallocated.
    pub fn transfer_to_vault(&mut self, from: &Keypair, amount: u64) {
        let ix = spl_token::instruction::transfer_checked(
            &spl_token::ID,
            &self.ata(&from.pubkey()),
            &self.mint,
            &self.vault,
            &from.pubkey(),
            &[],
            amount,
            DECIMALS,
        )
        .unwrap();
        assert_ok(send(&mut self.svm, &[ix], from, &[from]));
    }

    /// `owner`'s deposit box in the current pool: the PDA `["deposit", pool, owner]`.
    pub fn deposit_box(&self, owner: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(
            &[DEPOSIT_SEED, self.pool.as_ref(), owner.as_ref()],
            &luckysave::id(),
        )
        .0
    }

    /// The box's USDC account: ATA(deposit box, mint), an off-curve owner.
    pub fn deposit_box_ata(&self, owner: &Pubkey) -> Pubkey {
        self.ata(&self.deposit_box(owner))
    }

    /// What a Pollar `sendPayment` to `owner`'s deposit box does: creates the
    /// box's ATA if it is missing (idempotent), then a plain SPL transfer
    /// into it, all signed by `from`. Nothing is credited yet.
    pub fn pay_to_deposit_box(&mut self, from: &Keypair, owner: &Pubkey, amount: u64) {
        let deposit_box = self.deposit_box(owner);
        let ixs = [
            spl_associated_token_account::instruction::create_associated_token_account_idempotent(
                &from.pubkey(),
                &deposit_box,
                &self.mint,
                &spl_token::ID,
            ),
            spl_token::instruction::transfer_checked(
                &spl_token::ID,
                &self.ata(&from.pubkey()),
                &self.mint,
                &self.ata(&deposit_box),
                &from.pubkey(),
                &[],
                amount,
                DECIMALS,
            )
            .unwrap(),
        ];
        assert_ok(send(&mut self.svm, &ixs, from, &[from]));
    }

    pub fn token_account(&self, address: &Pubkey) -> spl_token::state::Account {
        let account = self
            .svm
            .get_account(address)
            .expect("token account missing");
        assert_eq!(account.owner, spl_token::ID);
        spl_token::state::Account::unpack(&account.data).unwrap()
    }

    pub fn token_balance(&self, token_account: &Pubkey) -> u64 {
        self.token_account(token_account).amount
    }

    pub fn vault_balance(&self) -> u64 {
        self.token_balance(&self.vault)
    }

    // ---------------------------------------------------------------- state

    pub fn fetch<T: AccountDeserialize>(&self, address: &Pubkey) -> T {
        let account = self.svm.get_account(address).expect("account missing");
        T::try_deserialize(&mut account.data.as_slice()).unwrap()
    }

    pub fn pool_state(&self) -> Pool {
        self.fetch(&self.pool)
    }

    pub fn balance_of(&self, owner: &Pubkey) -> Option<u64> {
        self.saver(owner).map(|s| s.balance)
    }

    pub fn saver(&self, owner: &Pubkey) -> Option<Saver> {
        self.pool_state()
            .savers
            .into_iter()
            .find(|s| s.owner == *owner)
    }

    /// Vault invariant from the spec, plus sum(balances) == total_principal,
    /// no dust entries, fresh <= balance, nothing fresh before the first draw,
    /// and a frozen snapshot that matches the weights while Drawing.
    pub fn assert_invariants(&self) {
        let pool = self.pool_state();
        let sum: u64 = pool.savers.iter().map(|s| s.balance).sum();
        assert_eq!(
            sum, pool.total_principal,
            "sum of balances != total_principal"
        );
        assert!(
            self.vault_balance() >= pool.total_principal + pool.prize_pot,
            "vault invariant broken: vault {} < principal {} + prize {}",
            self.vault_balance(),
            pool.total_principal,
            pool.prize_pot
        );
        assert!(
            pool.savers.iter().all(|s| s.balance >= MIN_DEPOSIT),
            "a saver holds less than MIN_DEPOSIT: {:?}",
            pool.savers
        );
        assert!(
            pool.savers.iter().all(|s| s.fresh <= s.balance),
            "fresh > balance"
        );
        if pool.round == 0 {
            assert!(
                pool.savers.iter().all(|s| s.fresh == 0),
                "fresh money before the first draw"
            );
        }
        if pool.status == PoolStatus::Drawing {
            assert_eq!(pool.snapshot_total, pool.total_draw_weight().unwrap());
        }
    }

    pub fn draw_record_address(&self, round: u32) -> Pubkey {
        Pubkey::find_program_address(
            &[DRAW_SEED, self.pool.as_ref(), &round.to_le_bytes()],
            &luckysave::id(),
        )
        .0
    }

    pub fn receipt_address(&self, payment_id: &[u8; 32]) -> Pubkey {
        Pubkey::find_program_address(
            &[RECEIPT_SEED, self.pool.as_ref(), payment_id],
            &luckysave::id(),
        )
        .0
    }

    // ---------------------------------------------------------- instructions
    // `*_ix` builds an instruction (to bundle several in one transaction with
    // `send_ixs`); the plain method sends it alone, signed by the obvious key.

    pub fn send_ixs(
        &mut self,
        ixs: &[Instruction],
        payer: &Keypair,
        signers: &[&Keypair],
    ) -> TxResult {
        send(&mut self.svm, ixs, payer, signers)
    }

    pub fn initialize_pool_ix(
        &self,
        authority: &Pubkey,
        pool_id: u64,
        name: &str,
        draw_interval_secs: i64,
        relayer: Pubkey,
    ) -> Instruction {
        let pool = pool_address(pool_id);
        Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::InitializePool {
                pool_id,
                name: name.to_string(),
                draw_interval_secs,
                relayer,
            }
            .data(),
            luckysave::accounts::InitializePool {
                authority: *authority,
                pool,
                mint: self.mint,
                vault: get_associated_token_address(&pool, &self.mint),
                token_program: spl_token::ID,
                associated_token_program: associated_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn initialize_pool(
        &mut self,
        authority: &Keypair,
        pool_id: u64,
        name: &str,
        draw_interval_secs: i64,
        relayer: Pubkey,
    ) -> TxResult {
        let ix = self.initialize_pool_ix(
            &authority.pubkey(),
            pool_id,
            name,
            draw_interval_secs,
            relayer,
        );
        send(&mut self.svm, &[ix], authority, &[authority])
    }

    pub fn deposit_ix(&self, owner: &Pubkey, amount: u64) -> Instruction {
        Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::Deposit { amount }.data(),
            luckysave::accounts::Deposit {
                owner: *owner,
                pool: self.pool,
                mint: self.mint,
                vault: self.vault,
                owner_token_account: self.ata(owner),
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn deposit(&mut self, owner: &Keypair, amount: u64) -> TxResult {
        let ix = self.deposit_ix(&owner.pubkey(), amount);
        send(&mut self.svm, &[ix], owner, &[owner])
    }

    pub fn credit_deposit_ix(
        &self,
        signer: &Pubkey,
        owner: &Pubkey,
        amount: u64,
        payment_id: [u8; 32],
    ) -> Instruction {
        Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::CreditDeposit {
                owner: *owner,
                amount,
                payment_id,
            }
            .data(),
            luckysave::accounts::CreditDeposit {
                relayer: *signer,
                pool: self.pool,
                vault: self.vault,
                receipt: self.receipt_address(&payment_id),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn credit_deposit(
        &mut self,
        signer: &Keypair,
        owner: &Pubkey,
        amount: u64,
        payment_id: [u8; 32],
    ) -> TxResult {
        let ix = self.credit_deposit_ix(&signer.pubkey(), owner, amount, payment_id);
        send(&mut self.svm, &[ix], signer, &[signer])
    }

    pub fn withdraw_ix(
        &self,
        signer: &Pubkey,
        owner: &Pubkey,
        destination: &Pubkey,
        amount: u64,
    ) -> Instruction {
        Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::Withdraw { amount }.data(),
            luckysave::accounts::Withdraw {
                authority_signer: *signer,
                saver_owner: *owner,
                pool: self.pool,
                mint: self.mint,
                vault: self.vault,
                owner_token_account: *destination,
                token_program: spl_token::ID,
                associated_token_program: associated_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn withdraw(&mut self, signer: &Keypair, owner: &Pubkey, amount: u64) -> TxResult {
        let destination = self.ata(owner);
        self.withdraw_to(signer, owner, &destination, amount)
    }

    /// `withdraw` with an arbitrary destination token account (for attack tests).
    pub fn withdraw_to(
        &mut self,
        signer: &Keypair,
        owner: &Pubkey,
        destination: &Pubkey,
        amount: u64,
    ) -> TxResult {
        let ix = self.withdraw_ix(&signer.pubkey(), owner, destination, amount);
        send(&mut self.svm, &[ix], signer, &[signer])
    }

    pub fn sweep_deposit_ix(&self, payer: &Pubkey, owner: &Pubkey) -> Instruction {
        let deposit_box = self.deposit_box(owner);
        self.sweep_deposit_ix_with(payer, owner, &deposit_box, &self.ata(&deposit_box))
    }

    /// `sweep_deposit` naming arbitrary box accounts (for attack tests).
    pub fn sweep_deposit_ix_with(
        &self,
        payer: &Pubkey,
        owner: &Pubkey,
        deposit_box: &Pubkey,
        deposit_token_account: &Pubkey,
    ) -> Instruction {
        Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::SweepDeposit { owner: *owner }.data(),
            luckysave::accounts::SweepDeposit {
                payer: *payer,
                pool: self.pool,
                mint: self.mint,
                vault: self.vault,
                deposit_box: *deposit_box,
                deposit_token_account: *deposit_token_account,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    /// Sweeps `owner`'s deposit box, signed (and paid) by `payer` alone.
    pub fn sweep_deposit(&mut self, payer: &Keypair, owner: &Pubkey) -> TxResult {
        let ix = self.sweep_deposit_ix(&payer.pubkey(), owner);
        send(&mut self.svm, &[ix], payer, &[payer])
    }

    pub fn fund_prize_ix(&self, funder: &Pubkey, amount: u64) -> Instruction {
        Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::FundPrize { amount }.data(),
            luckysave::accounts::FundPrize {
                funder: *funder,
                pool: self.pool,
                mint: self.mint,
                vault: self.vault,
                funder_token_account: self.ata(funder),
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn fund_prize(&mut self, funder: &Keypair, amount: u64) -> TxResult {
        let ix = self.fund_prize_ix(&funder.pubkey(), amount);
        send(&mut self.svm, &[ix], funder, &[funder])
    }

    pub fn start_draw_ix(&self) -> Instruction {
        Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::StartDraw {}.data(),
            luckysave::accounts::StartDraw { pool: self.pool }.to_account_metas(None),
        )
    }

    pub fn start_draw(&mut self, caller: &Keypair) -> TxResult {
        let ix = self.start_draw_ix();
        send(&mut self.svm, &[ix], caller, &[caller])
    }

    /// `draw` completing round `round` (normally `pool.round + 1`).
    pub fn draw_ix(&self, caller: &Pubkey, round: u32, slot_hashes: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::Draw {}.data(),
            luckysave::accounts::Draw {
                payer: *caller,
                pool: self.pool,
                draw_record: self.draw_record_address(round),
                slot_hashes: *slot_hashes,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    pub fn draw(&mut self, caller: &Keypair) -> TxResult {
        self.draw_with_slot_hashes_account(caller, &SLOT_HASHES_SYSVAR_ID)
    }

    /// `draw` with an arbitrary account in the SlotHashes position (for spoofing tests).
    pub fn draw_with_slot_hashes_account(
        &mut self,
        caller: &Keypair,
        slot_hashes: &Pubkey,
    ) -> TxResult {
        let round_next = self.pool_state().round + 1;
        let ix = self.draw_ix(&caller.pubkey(), round_next, slot_hashes);
        send(&mut self.svm, &[ix], caller, &[caller])
    }

    /// With the pool Drawing: produces every slot from `target - 2` through
    /// `target + LEADER_GAP_SLOTS + 1` (filler hashes, `slot_hash` overrides)
    /// and moves the clock past them, so `draw` can run.
    pub fn produce_draw_slots(&mut self, overrides: &[(u64, [u8; 32])]) {
        let target = self.pool_state().target_slot;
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

    pub fn rearm_draw(&mut self, caller: &Keypair) -> TxResult {
        let ix = Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::RearmDraw {}.data(),
            luckysave::accounts::RearmDraw {
                pool: self.pool,
                slot_hashes: SLOT_HASHES_SYSVAR_ID,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], caller, &[caller])
    }

    pub fn update_settings_ix(
        &self,
        signer: &Pubkey,
        draw_interval_secs: Option<i64>,
        relayer: Option<Pubkey>,
        next_draw_at: Option<i64>,
    ) -> Instruction {
        Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::UpdateSettings {
                draw_interval_secs,
                relayer,
                next_draw_at,
            }
            .data(),
            luckysave::accounts::UpdateSettings {
                authority: *signer,
                pool: self.pool,
            }
            .to_account_metas(None),
        )
    }

    pub fn update_settings(
        &mut self,
        signer: &Keypair,
        draw_interval_secs: Option<i64>,
        relayer: Option<Pubkey>,
        next_draw_at: Option<i64>,
    ) -> TxResult {
        let ix =
            self.update_settings_ix(&signer.pubkey(), draw_interval_secs, relayer, next_draw_at);
        send(&mut self.svm, &[ix], signer, &[signer])
    }

    pub fn sweep_unallocated(&mut self, signer: &Keypair, amount: u64) -> TxResult {
        let ix = Instruction::new_with_bytes(
            luckysave::id(),
            &luckysave::instruction::SweepUnallocated { amount }.data(),
            luckysave::accounts::SweepUnallocated {
                authority: signer.pubkey(),
                pool: self.pool,
                vault: self.vault,
            }
            .to_account_metas(None),
        );
        send(&mut self.svm, &[ix], signer, &[signer])
    }
}

/// A distinct, recognisable hash for any slot without a chosen one.
pub fn filler_hash(slot: u64) -> [u8; 32] {
    let mut hash = [0xF1u8; 32];
    hash[..8].copy_from_slice(&slot.to_le_bytes());
    hash
}

pub fn slot_entries(slots: impl IntoIterator<Item = u64>) -> Vec<(u64, [u8; 32])> {
    slots.into_iter().map(|s| (s, filler_hash(s))).collect()
}

pub fn pool_address(pool_id: u64) -> Pubkey {
    Pubkey::find_program_address(&[POOL_SEED, &pool_id.to_le_bytes()], &luckysave::id()).0
}

/// Signs and sends, then expires the blockhash so an identical later
/// transaction is not deduplicated as already processed.
pub fn send(
    svm: &mut LiteSVM,
    ixs: &[Instruction],
    payer: &Keypair,
    signers: &[&Keypair],
) -> TxResult {
    let blockhash = svm.latest_blockhash();
    let msg = Message::new_with_blockhash(ixs, Some(&payer.pubkey()), &blockhash);
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
    let result = svm.send_transaction(tx);
    svm.expire_blockhash();
    result
}

#[track_caller]
pub fn assert_ok(result: TxResult) -> TransactionMetadata {
    match result {
        Ok(meta) => meta,
        Err(failed) => panic!(
            "transaction failed: {:?}\n{}",
            failed.err,
            failed.meta.pretty_logs()
        ),
    }
}

/// The custom error code of a failed transaction, if any.
pub fn custom_error_code(result: &TxResult) -> Option<u32> {
    match result {
        Err(FailedTransactionMetadata {
            err: TransactionError::InstructionError(_, InstructionError::Custom(code)),
            ..
        }) => Some(*code),
        _ => None,
    }
}

#[track_caller]
pub fn assert_error(result: TxResult, expected: LuckySaveError) {
    assert_custom_error(result, u32::from(expected), &format!("{expected:?}"));
}

#[track_caller]
pub fn assert_custom_error(result: TxResult, code: u32, name: &str) {
    match &result {
        Ok(meta) => panic!(
            "expected {name} ({code}), but the transaction succeeded\n{}",
            meta.pretty_logs()
        ),
        Err(failed) => {
            if custom_error_code(&result) != Some(code) {
                panic!(
                    "expected {name} ({code}), got {:?}\n{}",
                    failed.err,
                    failed.meta.pretty_logs()
                );
            }
        }
    }
}

/// Decodes Anchor events of type `T` from a transaction's "Program data:" logs.
pub fn events<T: AnchorDeserialize + Discriminator>(meta: &TransactionMetadata) -> Vec<T> {
    use anchor_lang::__private::base64::{engine::general_purpose::STANDARD, Engine};
    meta.logs
        .iter()
        .filter_map(|line| line.strip_prefix("Program data: "))
        .filter_map(|b64| STANDARD.decode(b64).ok())
        .filter(|bytes| bytes.starts_with(T::DISCRIMINATOR))
        .map(|bytes| T::deserialize(&mut &bytes[T::DISCRIMINATOR.len()..]).unwrap())
        .collect()
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
