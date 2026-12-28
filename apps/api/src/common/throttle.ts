/**
 * Rate-limit budgets, scoped explicitly.
 *
 * `@nestjs/throttler` v6 applies EVERY named throttler to EVERY route unless a
 * route skips it, and by default keys each counter per route handler. Measured
 * against `ThrottlerGuard.canActivate` in 6.5.0: the loop runs all throttlers in
 * the list, and only `@SkipThrottle({ name: true })` or a `skipIf` stops one.
 * This API used to register the 5/min `auth` budget next to the general one and
 * "select" it with `@Throttle({ auth: {} })` on register and sign-in. That
 * overrides the auth budget's numbers on those routes and does nothing else, so
 * the auth budget limited every route, `/health` included.
 *
 * Here the auth budget has a `skipIf` that reads the route's `@Budget()`
 * metadata, so it applies to the routes that ask for it and to nothing else.
 *
 * **What a counter is keyed by.** Signed-in calls all arrive from the web
 * server, so the address is the same for every person; keying them by address
 * would make one busy writer throttle everybody. They are keyed by the user id
 * in the verified token instead, which is why `SessionGuard` runs BEFORE the
 * throttler (`app.module.ts`). Anonymous calls (register, sign-in) are keyed by
 * address: the browser's, when the web server vouches for it with a signed
 * `x-client-address` (`@chat/shared/server` client-address), else the one the call
 * comes from. `x-forwarded-for` alone is never enough: any caller can write it. Counters are per budget, not per route, so splitting
 * a flood across register and sign-in buys nothing.
 */
import { createHash } from 'node:crypto';

import { SetMetadata, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ThrottlerOptions } from '@nestjs/throttler';
import { CLIENT_ADDRESS_HEADER, verifyClientAddress } from '@chat/shared/server';
import type { Request } from 'express';

import type { ApiConfig } from '../config/config';
import type { RequestWithUser } from './session.guard';

export const BUDGET = 'chat:budget';

/** `sign-in` spends the `auth` budget and, besides, the one of the account it is for. */
export type BudgetName = 'sign-in' | 'auth';

/** Opt a route into a special budget, on top of the general one. */
export const Budget = (name: BudgetName): MethodDecorator => SetMetadata(BUDGET, name);

// Reflector is stateless; a module-level instance reads the same metadata the
// injected one would, and `skipIf` is called without access to the container.
const reflector = new Reflector();

export function budgetOf(context: ExecutionContext): BudgetName | undefined {
  return reflector.getAllAndOverride<BudgetName | undefined>(BUDGET, [
    context.getHandler(),
    context.getClass(),
  ]);
}

export function trackerFor(
  request: Pick<RequestWithUser, 'user' | 'ip'> & {
    headers?: Record<string, string | string[] | undefined>;
  },
  secret: string,
): string {
  if (request.user !== undefined) return `user:${request.user.id}`;
  const vouched = verifyClientAddress(request.headers?.[CLIENT_ADDRESS_HEADER], secret);
  return `ip:${vouched ?? request.ip ?? 'unknown'}`;
}

/** The account a sign-in is for. Hashed: a rate-limit key is no place to keep an email. */
function accountOf(request: Record<string, unknown>): string {
  return createHash('sha256').update(emailOf(request)).digest('hex');
}

function emailOf(request: Record<string, unknown>): string {
  const email = (request.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

const MINUTE = 60_000;

export function throttlers(config: ApiConfig): ThrottlerOptions[] {
  const common = {
    ttl: MINUTE,
    getTracker: (request: Record<string, unknown>) =>
      trackerFor(request as unknown as Request & RequestWithUser, config.authSecret),
    generateKey: (_context: ExecutionContext, tracker: string, name: string) =>
      `throttle:${name}:${tracker}`,
  };
  return [
    // The general budget, per caller, per minute.
    { ...common, name: 'default', limit: config.rateLimitGlobal },
    // Auth is the credential-stuffing surface, so its budget is an order of
    // magnitude below the general one. `config/boot.ts` refuses to start if the
    // two numbers are the wrong way round.
    {
      ...common,
      name: 'auth',
      limit: config.rateLimitAuth,
      skipIf: (context) => !['auth', 'sign-in'].includes(budgetOf(context) ?? ''),
    },
    // By the account being tried, whatever address the attempts come from: a guesser with a
    // thousand addresses has a thousand `auth` budgets and one of these. It slows the
    // guessing and never locks the account, because a stranger could use a lock against
    // its owner.
    {
      ...common,
      name: 'account',
      ttl: 15 * MINUTE,
      limit: config.rateLimitAccount,
      getTracker: accountOf,
      skipIf: (context) => budgetOf(context) !== 'sign-in',
    },
  ];
}
