import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { config, isAppMint, settingValue } from "./config";
import { DEVNET_USDC_MINT } from "./constants";

describe("isAppMint", () => {
  it("is true only for the app's test-dollar mint", () => {
    expect(isAppMint(config.usdcMint)).toBe(true);
    // Anyone can mint a token of their own and make a circle or a grant draw with it.
    expect(isAppMint(Keypair.generate().publicKey.toBase58())).toBe(false);
    expect(isAppMint("")).toBe(false);
    expect(isAppMint(null)).toBe(false);
    expect(isAppMint(undefined)).toBe(false);
  });

  it("defaults to Circle's devnet USDC", () => {
    if (!process.env.NEXT_PUBLIC_USDC_MINT) expect(config.usdcMint).toBe(DEVNET_USDC_MINT);
  });
});

describe("settingValue", () => {
  it("keeps a plain value and drops spaces, quotes and a pasted NAME= prefix", () => {
    expect(settingValue("KEY", "abc")).toBe("abc");
    expect(settingValue("KEY", "  abc \n")).toBe("abc");
    expect(settingValue("KEY", "KEY=abc")).toBe("abc");
    expect(settingValue("KEY", 'KEY="abc"')).toBe("abc");
    expect(settingValue("KEY", "'abc'")).toBe("abc");
    expect(settingValue("KEY", "OTHER=abc")).toBe("OTHER=abc");
    expect(settingValue("KEY", "KEY=")).toBeUndefined();
    expect(settingValue("KEY", "")).toBeUndefined();
    expect(settingValue("KEY", undefined)).toBeUndefined();
  });
});
