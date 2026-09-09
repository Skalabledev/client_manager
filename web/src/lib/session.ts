import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

// Single-user authentication: one password, a stateless signed cookie, no
// database. There is exactly one operator, so a session store would add a
// moving part without buying anything.
//
// Both secrets come from the environment and must never be prefixed
// NEXT_PUBLIC_ — that would ship them to the browser.

export const SESSION_COOKIE = "cm_session";
const SESSION_DAYS = 30;
const SCRYPT_KEYLEN = 32;

export const sessionMaxAge = SESSION_DAYS * 24 * 60 * 60;

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) {
    // Failing closed matters more than a helpful page: without a real secret
    // every signature is forgeable, so refuse to mint or accept anything.
    throw new Error("SESSION_SECRET is missing or shorter than 32 characters");
  }
  return value;
}

/**
 * `scrypt:<salt-b64>:<key-b64>` — the format APP_PASSWORD_HASH holds.
 *
 * The separator is ":" rather than the conventional "$" on purpose. This
 * value travels through a .env file and a systemd EnvironmentFile, and "$"
 * gets read as variable interpolation by dotenv and by several shells, which
 * silently truncates the hash and makes every correct password fail. Base64
 * never contains ":".
 */
export function hashPassword(password: string, salt = randomBytes(16)): string {
  const key = scryptSync(password, salt, SCRYPT_KEYLEN);
  return `scrypt:${salt.toString("base64")}:${key.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltB64, keyB64] = stored.split(":");
  if (scheme !== "scrypt" || !saltB64 || !keyB64) return false;

  const expected = Buffer.from(keyB64, "base64");
  if (expected.length !== SCRYPT_KEYLEN) return false;

  const actual = scryptSync(
    password,
    Buffer.from(saltB64, "base64"),
    SCRYPT_KEYLEN,
  );
  // Constant-time: a length-independent compare would leak how much of the
  // key matched, one byte at a time.
  return timingSafeEqual(actual, expected);
}

const sign = (payload: string) =>
  createHmac("sha256", secret()).update(payload).digest("base64url");

/** `<expiry-epoch>.<hmac>`. Stateless, so logout is best-effort by design. */
export function createSessionToken(now = Date.now()): string {
  const expiry = Math.floor(now / 1000) + sessionMaxAge;
  const payload = `v1.${expiry}`;
  return `${payload}.${sign(payload)}`;
}

export function isValidSessionToken(
  token: string | undefined,
  now = Date.now(),
): boolean {
  if (!token) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const [version, expiryRaw, signature] = parts;
  if (version !== "v1") return false;

  const expiry = Number(expiryRaw);
  if (!Number.isFinite(expiry) || expiry * 1000 < now) return false;

  const expected = Buffer.from(sign(`${version}.${expiryRaw}`));
  const given = Buffer.from(signature);
  // timingSafeEqual throws on a length mismatch, so check that first —
  // signature length is not a secret.
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function passwordHash(): string {
  const value = process.env.APP_PASSWORD_HASH;
  if (!value) throw new Error("APP_PASSWORD_HASH is not set");
  return value;
}
