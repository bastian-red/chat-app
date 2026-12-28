/**
 * The visitor's address, as the web server vouches for it.
 *
 * Every page and form reaches the API through the web server, so the address of the
 * connection is the same for everybody. `x-forwarded-for` cannot carry the real one: any
 * caller can write it, and would get a fresh sign-in budget with every value.
 *
 * So the web server signs it with the AUTH_SECRET both sides already share. The value is
 * `v1;<address>;<unix seconds>;<HMAC-SHA256 of the rest, base64url>`, good for a minute.
 * This module needs node:crypto, so it is not part of the package's main entry.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export const CLIENT_ADDRESS_HEADER = 'x-client-address';
export const CLIENT_ADDRESS_MAX_SKEW_SECONDS = 60;

const now = () => Math.floor(Date.now() / 1000);

function mac(secret: string, payload: string): Buffer {
  return createHmac('sha256', secret).update(`client-address:${payload}`).digest();
}

export function signClientAddress(address: string, secret: string, nowSeconds = now()): string {
  if (isIP(address) === 0) throw new Error(`not an IP address: ${address}`);
  const payload = `v1;${address};${nowSeconds}`;
  return `${payload};${mac(secret, payload).toString('base64url')}`;
}

/** The vouched-for address, or null for anything that does not verify. Never throws. */
export function verifyClientAddress(
  value: unknown,
  secret: string,
  nowSeconds = now(),
): string | null {
  if (typeof value !== 'string' || value.length > 200) return null;
  const [version, address = '', stamp = '', signature = '', ...rest] = value.split(';');
  if (version !== 'v1' || isIP(address) === 0 || !/^\d{1,12}$/.test(stamp) || rest.length > 0) {
    return null;
  }
  if (Math.abs(nowSeconds - Number(stamp)) > CLIENT_ADDRESS_MAX_SKEW_SECONDS) return null;
  const expected = mac(secret, `v1;${address};${stamp}`);
  const given = Buffer.from(signature, 'base64url');
  return given.length === expected.length && timingSafeEqual(given, expected) ? address : null;
}

/**
 * The headers a web server adds to a call it makes for a visitor. The last entry of
 * `x-forwarded-for` is the one written by the proxy in front of it, or by Next itself when
 * there is none; the entries before it are whatever the visitor sent.
 */
export function visitorHeaders(
  incoming: { get(name: string): string | null },
  secret: string,
): Record<string, string> {
  const address = incoming.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? '';
  return isIP(address) === 0 ? {} : { [CLIENT_ADDRESS_HEADER]: signClientAddress(address, secret) };
}
