import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64, SCRYPT_PARAMS).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, "hex");
  const derived = scryptSync(password, salt, expected.length || 64, SCRYPT_PARAMS);
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/**
 * Hash que não é de conta nenhuma: o login o confere quando o e-mail não existe, para gastar o mesmo cálculo.
 * Vem escrito, nos tamanhos de `hashPassword`; gerá-lo no primeiro uso atrasaria só a primeira tentativa.
 */
export const NO_ACCOUNT_HASH = `scrypt$${"0".repeat(32)}$${"0".repeat(128)}`;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
