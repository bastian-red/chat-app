import { describe, expect, it } from 'vitest';
import {
  CLIENT_ADDRESS_HEADER,
  CLIENT_ADDRESS_MAX_SKEW_SECONDS as SKEW,
  signClientAddress,
  verifyClientAddress,
  visitorHeaders,
} from './client-address';

const SECRET = 'a-test-secret-of-sufficient-length';
const NOW = 1_793_660_000;
const signed = signClientAddress('203.0.113.7', SECRET, NOW);

describe('client address', () => {
  it.each(['203.0.113.7', '2001:db8::1', '::ffff:127.0.0.1'])('round-trips %s', (address) => {
    expect(verifyClientAddress(signClientAddress(address, SECRET, NOW), SECRET, NOW)).toBe(address);
  });

  it('is good for a minute either side', () => {
    expect(verifyClientAddress(signed, SECRET, NOW + SKEW)).toBe('203.0.113.7');
    expect(verifyClientAddress(signed, SECRET, NOW + SKEW + 1)).toBeNull();
    expect(verifyClientAddress(signed, SECRET, NOW - SKEW - 1)).toBeNull();
  });

  it('refuses another secret, another address and another time', () => {
    expect(verifyClientAddress(signed, `${SECRET}-other`, NOW)).toBeNull();
    expect(verifyClientAddress(signed.replace('113.7', '113.8'), SECRET, NOW)).toBeNull();
    expect(verifyClientAddress(signed.replace(`${NOW}`, `${NOW + 1}`), SECRET, NOW)).toBeNull();
  });

  it.each([undefined, ['a'], '', '203.0.113.7', `v2${signed.slice(2)}`, `${signed};x`, 'v1;x;1;A'])(
    'refuses %j without throwing',
    (value) => {
      expect(verifyClientAddress(value, SECRET, NOW)).toBeNull();
    },
  );

  it('vouches for the address the proxy saw, not for the one the visitor wrote', () => {
    const headers = visitorHeaders(
      new Headers({ 'x-forwarded-for': '1.2.3.4, 203.0.113.7' }),
      SECRET,
    );
    expect(verifyClientAddress(headers[CLIENT_ADDRESS_HEADER], SECRET)).toBe('203.0.113.7');
  });

  it('sends nothing when there is no address', () => {
    expect(visitorHeaders(new Headers(), SECRET)).toEqual({});
    expect(visitorHeaders(new Headers({ 'x-forwarded-for': 'unknown' }), SECRET)).toEqual({});
  });
});
