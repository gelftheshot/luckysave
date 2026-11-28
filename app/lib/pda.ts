import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { DEPOSIT_SEED, DRAW_SEED, POOL_SEED, RECEIPT_SEED } from "./constants";

const enc = new TextEncoder();

export function u64Le(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, value, true);
  return out;
}

export function u32Le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, true);
  return out;
}

/** Pool: PDA ["pool", pool_id.to_le_bytes()]. */
export function findPoolPda(programId: PublicKey, poolId: bigint): PublicKey {
  return PublicKey.findProgramAddressSync([enc.encode(POOL_SEED), u64Le(poolId)], programId)[0];
}

/**
 * Vault: ATA(pool PDA, mint). The owner is a PDA (off curve), so
 * allowOwnerOffCurve must be true. Anyone who sends USDC to the pool PDA
 * address lands here.
 */
export function findVaultAta(pool: PublicKey, mint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, pool, true);
}

/** CreditReceipt: PDA ["receipt", pool, payment_id]. */
export function findReceiptPda(programId: PublicKey, pool: PublicKey, paymentId: Uint8Array): PublicKey {
  if (paymentId.length !== 32) throw new Error("payment_id must be 32 bytes");
  return PublicKey.findProgramAddressSync([enc.encode(RECEIPT_SEED), pool.toBytes(), paymentId], programId)[0];
}

/** DrawRecord: PDA ["draw", pool, round.to_le_bytes()] (round: u32). */
export function findDrawRecordPda(programId: PublicKey, pool: PublicKey, round: number): PublicKey {
  return PublicKey.findProgramAddressSync([enc.encode(DRAW_SEED), pool.toBytes(), u32Le(round)], programId)[0];
}

/**
 * A saver's deposit box: PDA ["deposit", pool, owner]. It holds no data and is
 * never created; it only owns its token account (findDepositBoxAta). Only the
 * program's `sweep_deposit` can move that money, into this circle's vault and
 * credited to `owner`, so whoever pays the box, the box decides who is credited.
 */
export function findDepositBoxPda(programId: PublicKey, pool: PublicKey, owner: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([enc.encode(DEPOSIT_SEED), pool.toBytes(), owner.toBytes()], programId)[0];
}

/** The deposit box's USDC account: ATA(box, mint). The box is a PDA, so allowOwnerOffCurve. */
export function findDepositBoxAta(depositBox: PublicKey, mint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, depositBox, true);
}
