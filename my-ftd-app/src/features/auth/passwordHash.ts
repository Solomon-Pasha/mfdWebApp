// ---------------------------------------------------------------------------
// features/auth/passwordHash.ts
// Hashes a password in the browser before it is sent to the server, so the
// plaintext never crosses the network or reaches the backend (or its logs).
//
//   clientHash = hex( PBKDF2-SHA256(password, "mfd-fated-to-die:v1:" +
//                     normalised username, 100 000 iterations, 32 bytes) )
//
// The server still BCrypts this value before storing it (AuthController.cs),
// so a leaked database doesn't hand out working login values. Over plain
// HTTP an eavesdropper who captures clientHash can still replay it to log
// in here — it protects the password itself (and so other sites it's reused
// on), not this session. HTTPS is still what protects the login.
//
// Uses @noble/hashes rather than WebCrypto because crypto.subtle is missing
// on plain-HTTP pages served from anything but localhost.
//
// The salt and iteration count are part of the stored credential: changing
// them locks every account out. Bump the "v1" and add a server-side upgrade
// path instead.
// ---------------------------------------------------------------------------

import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

const SALT_PREFIX = "mfd-fated-to-die:v1:";
const ITERATIONS = 100_000;

/** Same normalisation the server applies to usernames (trim + lower-case). */
export function normaliseUsername(username: string): string {
  return username.trim().toLowerCase();
}

/** 64 lowercase hex chars — the only password value the API ever receives. */
export async function clientPasswordHash(username: string, password: string): Promise<string> {
  const salt = utf8ToBytes(SALT_PREFIX + normaliseUsername(username));
  const key = await pbkdf2Async(sha256, utf8ToBytes(password), salt, { c: ITERATIONS, dkLen: 32 });
  return bytesToHex(key);
}
