import { describe, expect, it } from "vitest";
import { humanizeError, PHANTOM_DEVNET_HINT, walletErrorMessage } from "./errors";

describe("Phantom on the wrong network", () => {
  it("points a failed send at the devnet switch", () => {
    const blockhash = new Error("Transaction simulation failed: Blockhash not found");
    expect(humanizeError(blockhash)).toMatch(/took too long/);
    expect(walletErrorMessage(blockhash)).toContain(PHANTOM_DEVNET_HINT);
    const noSol = new Error("Attempt to debit an account but found no record of a prior credit.");
    expect(walletErrorMessage(noSol)).toMatch(/SOL[^]*If Phantom is on mainnet/);
  });

  it("leaves program errors and cancellations alone", () => {
    const drawing = new Error("Simulation failed: custom program error: 0x1771"); // DrawInProgress (6001)
    expect(walletErrorMessage(drawing)).toBe(humanizeError(drawing));
    expect(walletErrorMessage(drawing)).not.toContain(PHANTOM_DEVNET_HINT);
    expect(walletErrorMessage(new Error("User rejected the request."))).toBe("You cancelled the request.");
  });
});
