// Values shared with the on-chain program. Keep in sync with docs/SPEC.md.

export const POOL_SEED = "pool";
export const RECEIPT_SEED = "receipt";
export const DRAW_SEED = "draw";

export const MAX_SAVERS = 64;
/** 0.10 USDC in base units. */
export const MIN_DEPOSIT = BigInt(100_000);
export const DRAW_DELAY_SLOTS = 8;
/** `rearm_draw` is allowed once current_slot > target_slot + REARM_AFTER_SLOTS. */
export const REARM_AFTER_SLOTS = 400;

export const USDC_DECIMALS = 6;
export const USDC_UNIT = BigInt(10 ** USDC_DECIMALS);

/** Rough slot time on devnet, only used to turn slots into a countdown. */
export const APPROX_SLOT_MS = 420;

export const DEFAULT_PROGRAM_ID = "2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ";
/** Circle's devnet USDC. The program does not hard-code it; the pool stores its mint. */
export const DEVNET_USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
export const DEFAULT_RPC_URL = "https://api.devnet.solana.com";
export const CLUSTER = "devnet";

/** Deposit via: 0 = signed by the saver's wallet, 1 = credited by the server (Pollar). */
export const VIA_WALLET = 0;
export const VIA_CREDIT = 1;
