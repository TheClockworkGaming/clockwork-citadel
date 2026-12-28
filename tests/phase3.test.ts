import { describe, expect, it } from "vitest";
import { redactBackupPayload } from "../src/lib/backup-redact";
import { hashPin, pinMatches, setOwnerPin, verifyOwnerPin } from "../src/lib/owner-guard";

describe("phase 3 owner pin", () => {
  it("hashes a 4-digit pin and rejects a wrong pin", () => {
    const stored = hashPin("2468", "abc123");
    expect(stored.includes("2468")).toBe(false);
    expect(pinMatches("2468", stored)).toBe(true);
    expect(pinMatches("0000", stored)).toBe(false);
    expect(pinMatches("246", stored)).toBe(false);
  });

  it("requires the current pin before replacing an existing owner pin", async () => {
    await setOwnerPin("1357", undefined, "user:owner");
    await expect(setOwnerPin("2468", undefined, "user:owner")).rejects.toThrow(/Current owner PIN/);
    await expect(setOwnerPin("2468", "0000", "user:owner")).rejects.toThrow(/Current owner PIN/);
    await expect(setOwnerPin("2468", "1357", "user:teammate")).rejects.toThrow(/owner who set the PIN/);
    await setOwnerPin("2468", "1357", "user:owner");
    expect(await verifyOwnerPin("2468")).toBe(true);
    expect(await verifyOwnerPin("1357")).toBe(false);
  });

  it("keeps the owner PIN hash out of backup downloads", () => {
    const redacted = redactBackupPayload({
      settings: [
        { key: "staff_budget", value: { enabled: true, amount: 500, pinHash: "salt:hash", ownerSub: "user:owner" } },
        { key: "dry_run_shopify", value: false },
      ],
    }) as { settings: Array<{ key: string; value: Record<string, unknown> | boolean }> };
    expect(redacted.settings[0]?.value).toEqual({ enabled: true, amount: 500 });
    expect(JSON.stringify(redacted)).not.toContain("pinHash");
    expect(JSON.stringify(redacted)).not.toContain("salt:hash");
  });
});
