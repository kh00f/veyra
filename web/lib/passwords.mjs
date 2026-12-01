import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(scryptCallback);
const N = 16384, r = 8, p = 1, length = 32;
const dummy = `scrypt$${N}$${r}$${p}$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(length).toString('base64url')}`;
export function validPassword(password) { return typeof password === 'string' && password.length >= 12 && Buffer.byteLength(password, 'utf8') <= 256; }
export async function hashPassword(password) {
  if (!validPassword(password)) throw new Error('Password must contain at least 12 characters and at most 256 UTF-8 bytes.');
  const salt = randomBytes(16); const derived = await scrypt(password, salt, length, {N,r,p,maxmem:64*1024*1024});
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}
export async function verifyPassword(password, stored = dummy) {
  const parts = String(stored || dummy).split('$');
  // Reject untrusted parameters rather than letting a damaged DB drive scrypt cost.
  const valid = parts.length === 6 && parts[0] === 'scrypt' && parts[1] === String(N) && parts[2] === String(r) && parts[3] === String(p) && /^[A-Za-z0-9_-]{22}$/.test(parts[4]) && /^[A-Za-z0-9_-]{43}$/.test(parts[5]);
  const selected = valid ? parts : dummy.split('$');
  const candidate = typeof password === 'string' && Buffer.byteLength(password,'utf8') <= 256 ? password : '';
  const expected = Buffer.from(selected[5], 'base64url');
  const actual = await scrypt(candidate, Buffer.from(selected[4], 'base64url'), length, {N,r,p,maxmem:64*1024*1024});
  return valid && timingSafeEqual(actual, expected);
}
