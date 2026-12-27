import { describe, expect, it } from "vitest";
import { hashPin, pinMatches } from "../src/lib/owner-guard";

describe("phase 3 owner pin", () => {
  it("hashes a 4-digit pin and rejects a wrong pin", () => {
    const stored = hashPin("2468", "abc123");
    expect(stored.includes("2468")).toBe(false);
    expect(pinMatches("2468", stored)).toBe(true);
    expect(pinMatches("0000", stored)).toBe(false);
    expect(pinMatches("246", stored)).toBe(false);
  });
});
