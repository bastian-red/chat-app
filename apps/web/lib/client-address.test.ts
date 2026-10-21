import { describe, expect, it } from 'vitest';

import { clientAddress } from './client-address';

const request = (headers: Record<string, string>) => ({ headers: new Headers(headers) });

describe('clientAddress', () => {
  it('takes the client, the left-most entry, from a proxy chain', () => {
    expect(clientAddress(request({ 'x-forwarded-for': '203.0.113.9, 10.0.0.2' }))).toBe(
      '203.0.113.9',
    );
  });

  it('falls back to x-real-ip', () => {
    expect(clientAddress(request({ 'x-real-ip': '198.51.100.4' }))).toBe('198.51.100.4');
  });

  it('is null with no proxy headers, so the API sees this server', () => {
    expect(clientAddress(request({}))).toBeNull();
    expect(clientAddress(undefined)).toBeNull();
  });

  it('treats an empty header as absent rather than forwarding ""', () => {
    expect(clientAddress(request({ 'x-forwarded-for': ' ' }))).toBeNull();
  });
});
