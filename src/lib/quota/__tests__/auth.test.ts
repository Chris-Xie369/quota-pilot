import { describe, expect, it } from "vitest";
import {
  SESSION_MAX_AGE_SECONDS,
  signSessionToken,
  timingSafeEqualStrings,
  verifyPasscode,
  verifySessionToken,
  verifySyncApiKey,
} from "@/lib/auth";

describe("auth crypto helpers", () => {
  it("signs and verifies valid session tokens", async () => {
    const nowSec = 1_700_000_000;
    const token = await signSessionToken("my-secret-pass", nowSec);

    expect(await verifySessionToken(token, "my-secret-pass", nowSec + 100)).toBe(
      true,
    );
  });

  it("rejects tampered, expired, or passcode-mismatched tokens", async () => {
    const nowSec = 1_700_000_000;
    const token = await signSessionToken("pass-1", nowSec);

    // Tampered signature
    const tampered = token.slice(0, -2) + (token.endsWith("aa") ? "bb" : "aa");
    expect(await verifySessionToken(tampered, "pass-1", nowSec + 10)).toBe(false);

    // Expired token
    expect(
      await verifySessionToken(
        token,
        "pass-1",
        nowSec + SESSION_MAX_AGE_SECONDS + 1,
      ),
    ).toBe(false);

    // Passcode rotated on server
    expect(await verifySessionToken(token, "pass-2", nowSec + 10)).toBe(false);
  });

  it("performs constant-time comparison for passcodes and sync API keys", () => {
    expect(timingSafeEqualStrings("abc123", "abc123")).toBe(true);
    expect(timingSafeEqualStrings("abc123", "abc124")).toBe(false);
    expect(timingSafeEqualStrings("abc", "abcdef")).toBe(false);

    expect(verifyPasscode("123456", "123456")).toBe(true);
    expect(verifyPasscode("123456", undefined)).toBe(false);
    expect(verifyPasscode("", "123456")).toBe(false);

    expect(verifySyncApiKey("key-xyz", "key-xyz")).toBe(true);
    expect(verifySyncApiKey(null, "key-xyz")).toBe(false);
    expect(verifySyncApiKey("wrong", "key-xyz")).toBe(false);
  });
});
