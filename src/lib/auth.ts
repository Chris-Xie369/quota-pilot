export const SESSION_COOKIE_NAME = "qp_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function importHmacKey(passcode: string): Promise<CryptoKey> {
  const secretBytes = encoder.encode(`quotapilot-session-v1:${passcode}`);
  return crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function computeHmacSignature(
  payload: string,
  passcode: string,
): Promise<string> {
  const key = await importHmacKey(passcode);
  const sigBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(payload),
  );
  return toBase64Url(new Uint8Array(sigBuffer));
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;

  for (let i = 0; i < maxLen; i++) {
    const av = i < aBytes.length ? aBytes[i]! : 0;
    const bv = i < bBytes.length ? bBytes[i]! : 0;
    diff |= av ^ bv;
  }

  return diff === 0;
}

export async function signSessionToken(
  passcode: string,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  const exp = nowSec + SESSION_MAX_AGE_SECONDS;
  const payload = `v1.${exp}`;
  const sig = await computeHmacSignature(payload, passcode);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(
  token: string | undefined | null,
  passcode: string | undefined | null,
  nowSec: number = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!token || !passcode) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const [version, expStr, providedSig] = parts;
  if (version !== "v1" || !expStr || !providedSig) return false;

  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= nowSec) return false;

  const expectedSig = await computeHmacSignature(`v1.${expStr}`, passcode);
  return timingSafeEqualStrings(providedSig, expectedSig);
}

export function verifyPasscode(
  input: string,
  expected: string | undefined,
): boolean {
  if (!expected || !input) return false;
  return timingSafeEqualStrings(input, expected);
}

export function verifySyncApiKey(
  input: string | null | undefined,
  expected: string | undefined,
): boolean {
  if (!expected || !input) return false;
  return timingSafeEqualStrings(input, expected);
}
