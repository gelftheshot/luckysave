import { describe, expect, it } from "vitest";
import { currentCopy, humanizeError, PHANTOM_DEVNET_HINT, PROGRAM_ERRORS, walletErrorMessage } from "./errors";

describe("message wording", () => {
  it("maps retired wording to the current copy", () => {
    expect(currentCopy("Your dollars are safe in your deposit box: tap “Add it to my savings” in a moment.")).toBe(
      "Your dollars are safe in your deposit box: tap “Finish deposit” in a moment.",
    );
    expect(currentCopy("A draw is happening right now. Deposits reopen in a minute.")).toBe(
      "A draw is happening right now. Saving resumes when it finishes.",
    );
    expect(currentCopy("A draw is happening right now. Withdrawals reopen in a minute.")).toBe(
      "A draw is happening right now. Withdrawals resume when it finishes.",
    );
    expect(currentCopy("The faucet can't add SOL right now: get free devnet SOL at faucet.solana.com")).toBe(
      "The faucet can't add SOL right now: get devnet SOL at faucet.solana.com",
    );
    expect(
      currentCopy(
        "Every dollar in this circle arrived after the last draw, so the draw moved back one round. From now on, all of it counts.",
      ),
    ).toMatch(/^No savings qualified for this draw yet, so it was postponed by one interval\./);
    expect(currentCopy("Added $2.00 to your savings.")).toBe("Added $2.00 to your savings.");
  });

  it("promises no fixed reopening time and nothing free", () => {
    for (const e of PROGRAM_ERRORS) expect(e.message).not.toMatch(/in a minute|\bfree\b/i);
    expect(humanizeError(new Error("Attempt to debit an account but found no record of a prior credit."))).not.toMatch(/\bfree\b/i);
  });
});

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
