import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;
const KEY_LENGTH = 64;

export async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: (await scrypt(password, salt, KEY_LENGTH)).toString('hex') };
}

export async function verifyPassword(password: string, stored: { hash: string; salt: string }): Promise<boolean> {
  const derived = await scrypt(password, stored.salt, KEY_LENGTH);
  const expected = Buffer.from(stored.hash, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

export const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

export const randomToken = (prefix: string, bytes = 24) =>
  `${prefix}_${crypto.randomBytes(bytes).toString('base64url')}`;

/** Short, unambiguous ids for things people read out or paste. */
export const readableId = (prefix: string, bytes = 6) =>
  `${prefix}_${crypto.randomBytes(bytes).toString('hex').toUpperCase()}`;

export function safeEqual(a: string, b: string): boolean {
  return crypto.timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));
}
