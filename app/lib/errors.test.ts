import { describe, expect, it } from "vitest";
import {
  anchorErrorName,
  currentCopy,
  humanizeError,
  PHANTOM_DEVNET_HINT,
  PROGRAM_ERRORS,
  programErrorName,
  walletErrorMessage,
} from "./errors";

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

describe("Fair Grants errors", () => {
  it("names the appended codes 6020 to 6041 and explains them plainly", () => {
    expect(programErrorName("custom program error: 0x1784")).toBe("FairNotOpen"); // 6020
    expect(programErrorName("custom program error: 0x1799")).toBe("TooManyRemovals"); // 6041
    expect(programErrorName('{"InstructionError":[0,{"Custom":6027}]}')).toBe("Underfunded");
    expect(humanizeError(new Error("Error Code: AlreadyEntered. Error Number: 6023."))).toMatch(/already applied/);
    expect(humanizeError(new Error("custom program error: 0x1785"))).toMatch(/deadline has passed, so applications and removals are closed/); // 6021
    expect(humanizeError(new Error("Error Code: RevealExpired. Error Number: 6036."))).toMatch(/re-armed/);
    expect(humanizeError(new Error("Error Code: CloseNotAllowed. Error Number: 6039."))).toMatch(/30 days must pass after the pick/);
  });

  it("explains an application sent without the server's co-signature (Anchor 3010)", () => {
    const logs = { message: "Simulation failed", logs: ["AnchorError caused by account: relayer. Error Code: AccountNotSigner. Error Number: 3010. Error Message: A signature was expected."] };
    expect(anchorErrorName(logs)).toBe("AccountNotSigner");
    expect(anchorErrorName(new Error("custom program error: 0xbc2"))).toBe("AccountNotSigner");
    expect(anchorErrorName('{"InstructionError":[0,{"Custom":2015}]}')).toBe("ConstraintTokenOwner");
    expect(anchorErrorName(new Error("custom program error: 0x1"))).toBeNull();
    expect(humanizeError(logs)).toMatch(/server must co-sign every application/);
    expect(walletErrorMessage(logs)).toBe(humanizeError(logs));
    // Program errors keep their own names.
    expect(programErrorName(logs)).toBeNull();
  });

  it("makes no promises about money", () => {
    for (const e of PROGRAM_ERRORS) {
      expect(e.message).not.toMatch(/guarantee|risk-free|never lose|unriggable|free money|\bjargon\b/i);
    }
    expect(humanizeError(new Error("Allocate: account Address { abc } already in use"))).toBe("That number was just taken. Please try again.");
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
