import { Controller, Get } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { CLIENT_ADDRESS_HEADER, signClientAddress } from '@chat/shared/server';
import { describe, expect, it } from 'vitest';

import type { ApiConfig } from '../config/config';
import { Budget, budgetOf, throttlers, trackerFor } from './throttle';

@Controller()
class Probe {
  @Budget('auth')
  @Get()
  signUp(): void {}

  @Budget('sign-in')
  @Get()
  signIn(): void {}

  @Get()
  list(): void {}
}

function contextFor(handler: keyof Probe): ExecutionContext {
  return {
    getHandler: () => Probe.prototype[handler],
    getClass: () => Probe,
  } as unknown as ExecutionContext;
}

const SECRET = 'a-test-secret-of-sufficient-length';
const CONFIG = {
  rateLimitGlobal: 240,
  rateLimitAuth: 10,
  rateLimitAccount: 20,
  authSecret: SECRET,
} as ApiConfig;

describe('throttlers', () => {
  const [general, auth, account] = throttlers(CONFIG);

  it('applies the auth budget to auth routes ONLY', () => {
    // The bug this file exists to prevent: in @nestjs/throttler v6 every named
    // throttler applies to every route unless it skips. Without `skipIf`, the
    // ten-per-minute auth budget limits the channel list too.
    expect(auth!.skipIf!(contextFor('signUp'))).toBe(false);
    expect(auth!.skipIf!(contextFor('signIn'))).toBe(false);
    expect(auth!.skipIf!(contextFor('list'))).toBe(true);
  });

  it('counts sign-ins by the account they are for, however it is written', async () => {
    expect(account!.skipIf!(contextFor('signIn'))).toBe(false);
    expect(account!.skipIf!(contextFor('signUp'))).toBe(true);
    expect(account!.skipIf!(contextFor('list'))).toBe(true);
    const key = (email: string) =>
      account!.getTracker!({ body: { email } }, contextFor('signIn')) as unknown as string;
    expect(key(' Ana@x.co')).toBe(key('ana@x.co'));
    expect(key('ben@x.co')).not.toBe(key('ana@x.co'));
    expect(key('ana@x.co')).not.toContain('ana');
  });

  it('applies the general budget everywhere', () => {
    expect(general!.skipIf).toBeUndefined();
    expect(budgetOf(contextFor('list'))).toBeUndefined();
  });

  it('keys a counter by budget and caller, not by route', () => {
    // Per-route keys would let a flood split itself across register and sign-in
    // and get twice the budget.
    const key = auth!.generateKey!(contextFor('signIn'), 'ip:1.2.3.4', 'auth');
    expect(key).toBe('throttle:auth:ip:1.2.3.4');
  });
});

describe('trackerFor', () => {
  it('counts signed-in calls per user, because they all arrive from the web server', () => {
    const user = { id: 'cuser000000000000000001', email: 'a@b.co', name: 'A' };
    expect(trackerFor({ user, ip: '10.0.0.5' }, SECRET)).toBe('user:cuser000000000000000001');
  });

  it('counts anonymous calls per address', () => {
    expect(trackerFor({ user: undefined, ip: '203.0.113.9' }, SECRET)).toBe('ip:203.0.113.9');
  });

  it('counts a visitor by the address the web server signed, and believes nobody else', () => {
    const from = (value: string) =>
      trackerFor(
        { user: undefined, ip: '10.0.0.5', headers: { [CLIENT_ADDRESS_HEADER]: value } },
        SECRET,
      );
    const direct = trackerFor({ user: undefined, ip: '10.0.0.5' }, SECRET);
    expect(from(signClientAddress('203.0.113.7', SECRET))).toBe(
      trackerFor({ user: undefined, ip: '203.0.113.7' }, SECRET),
    );
    expect(from(signClientAddress('203.0.113.7', 'another-secret'))).toBe(direct);
    expect(from('203.0.113.7')).toBe(direct);
  });
});
