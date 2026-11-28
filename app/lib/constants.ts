// Values shared with the on-chain program. Keep in sync with docs/SPEC.md
// (lib/program.test.ts checks them against the constants in the synced IDL).

export const POOL_SEED = "pool";
export const RECEIPT_SEED = "receipt";
export const DRAW_SEED = "draw";
/** A saver's deposit box: PDA ["deposit", pool, owner]. USDC sent to it lands in ATA(box, mint). */
export const DEPOSIT_SEED = "deposit";

export const MAX_SAVERS = 64;
/** 1 USDC in base units: the smallest deposit, and the smallest balance a partial withdrawal may leave. */
export const MIN_DEPOSIT = BigInt(1_000_000);
/** Longest circle name: bytes of UTF-8 after trimming (an accented letter takes 2, an emoji 4). */
export const MAX_NAME_LEN = 32;
/** Shortest draw interval a circle can have (1 minute). */
export const MIN_DRAW_INTERVAL_SECS = 60;
/** Longest draw interval a circle can have (30 days). */
export const MAX_DRAW_INTERVAL_SECS = 2_592_000;
/** Bytes of a Pool account: 8 + Pool::INIT_SPACE (64 savers, a 32-byte name). Its rent is paid by the creator. */
export const POOL_ACCOUNT_SPACE = 3958;
/** Bytes of an SPL token account (the circle's vault). */
export const TOKEN_ACCOUNT_SPACE = 165;
/** `start_draw` sets target_slot = current slot + DRAW_DELAY_SLOTS. */
export const DRAW_DELAY_SLOTS = 8;
/**
 * The draw mixes two block hashes: A, the first block at or after target_slot, and
 * B, the first block at or after target_slot + LEADER_GAP_SLOTS. Leaders produce 4
 * blocks in a row, so A and B normally come from two different block producers.
 * `draw` needs current_slot > target_slot + LEADER_GAP_SLOTS.
 */
export const LEADER_GAP_SLOTS = 8;

export const USDC_DECIMALS = 6;
export const USDC_UNIT = BigInt(10 ** USDC_DECIMALS);

/** Rough slot time on devnet, only used to turn slots into a countdown. */
export const APPROX_SLOT_MS = 420;

export const DEFAULT_PROGRAM_ID = "2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ";
/** Circle's devnet USDC. The program does not hard-code it; the pool stores its mint. */
export const DEVNET_USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
export const DEFAULT_RPC_URL = "https://api.devnet.solana.com";
export const CLUSTER = "devnet";

/**
 * `Deposited.via`: 0 = signed by the saver's wallet, 1 = credited by the server
 * (`credit_deposit`, the Pollar fallback), 2 = swept from the saver's deposit box
 * (`sweep_deposit`, the Pollar route).
 */
export const VIA_WALLET = 0;
export const VIA_CREDIT = 1;
export const VIA_DEPOSIT_BOX = 2;
