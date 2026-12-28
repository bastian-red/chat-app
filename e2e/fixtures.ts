/**
 * What every spec needs: the seeded facts, a signed-in page, and a second person.
 *
 * The seeded values are **read out of `packages/db/prisma/seed.ts`** rather than
 * retyped. A copy that drifts produces a spec confidently asserting on data that
 * no longer exists, which fails as a product bug and is a test bug. The seed
 * declares them as one-line constants for exactly this, and `scripts/seed-check.sh`
 * and `scripts/dev-smoke.sh` read them the same way.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CLIENT_EVENTS, SERVER_EVENTS } from '@chat/shared';
import {
  expect,
  test as base,
  type BrowserContext,
  type Page,
  type WebSocketRoute,
} from '@playwright/test';

const SEED = readFileSync(join(__dirname, '..', 'packages', 'db', 'prisma', 'seed.ts'), 'utf8');

function seedConst(name: string): string {
  const match = new RegExp(`^const ${name} = '([^']*)';`, 'm').exec(SEED);
  if (!match) throw new Error(`Could not read ${name} out of packages/db/prisma/seed.ts.`);
  return match[1]!;
}

export const DEMO_EMAIL = seedConst('DEMO_EMAIL');
export const DEMO_PASSWORD = seedConst('DEMO_PASSWORD');
export const DEMO_CHANNEL = seedConst('DEMO_CHANNEL');
export const DEMO_MESSAGE = seedConst('DEMO_MESSAGE');

/** The second seeded account, for the two-context specs. */
export const SECOND_EMAIL = 'bruno@chat.test';
export const SECOND_NAME = 'Bruno Salas';

/**
 * Sign in through the real form.
 *
 * Not by setting a cookie. The form is the path a person takes and the one that
 * exercises Auth.js, the credentials provider and the API's sign-in route; a
 * fixture that forged a session would skip all three and would keep passing after
 * any of them broke.
 *
 * Located by **role and accessible name**, never by CSS class or test id. That is
 * only possible because every control in this app has a real label, and holding
 * the specs to it is what keeps that true: a field whose label disappears breaks
 * a spec rather than quietly becoming unreachable to a screen reader.
 */
export async function signIn(page: Page, email = DEMO_EMAIL, password = DEMO_PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible();
  // The list asks for itself again once its socket is up. Leaving in the middle of that
  // makes Firefox abort the next navigation.
  await page.waitForLoadState('networkidle');
}

/** Open a channel, the seeded one by default, and wait for the conversation to be live. */
export async function openDemoChannel(page: Page, name = DEMO_CHANNEL) {
  if (new URL(page.url()).pathname !== '/channels') {
    await page.goto('/channels');
    await page.waitForLoadState('networkidle');
  }
  await page.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  // The socket, not the render. Everything a spec does after this depends on the
  // gateway having accepted the handshake, and waiting for the text rather than
  // the connection would race every assertion after it.
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
}

/**
 * A second signed-in person, in their own **context**.
 *
 * A context, not a second page. Two pages in one context share a cookie jar, so
 * they are one session and one person, and a spec that used them would prove that
 * a browser can render the same conversation twice rather than that two people
 * see each other's messages.
 */
export async function asSecondPerson(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await signIn(page, SECOND_EMAIL, DEMO_PASSWORD);
  return page;
}

/** A connection to the gateway that a spec can break. */
export interface Network {
  cut: () => Promise<void>;
  restore: () => Promise<void>;
  /** The connection works, but requests for missed messages get lost. */
  loseCatchUps: () => void;
  /** The connection works, but new messages get lost on the way to this person. */
  loseBroadcasts: () => void;
  /** The connection works, but edits get lost, as when Redis is away between two gateways. */
  loseEdits: () => void;
  /** Redis is back: nothing is lost any more, and the gateway says so to every open page. */
  redisReturns: () => void;
}

/**
 * Control one person's connection. Call it before their page opens.
 *
 * `setOffline` alone is not enough: it stops new connections and leaves an open
 * WebSocket working, so messages keep arriving. This closes both ends of it too.
 */
export async function controlNetwork(context: BrowserContext): Promise<Network> {
  const open = new Set<{ page: WebSocketRoute; gateway: WebSocketRoute }>();
  let down = false;
  let losingCatchUps = false;
  let losingBroadcasts = false;
  let losingEdits = false;

  await context.routeWebSocket(/\/socket\.io\//, async (page) => {
    if (down) {
      await page.close();
      return;
    }
    const gateway = page.connectToServer();
    open.add({ page, gateway });
    page.onMessage((frame) => {
      if (losingCatchUps && String(frame).includes(CLIENT_EVENTS.channelCatchUp)) return;
      gateway.send(frame);
    });
    gateway.onMessage((frame) => {
      if (losingBroadcasts && String(frame).includes(SERVER_EVENTS.messageNew)) return;
      if (losingEdits && String(frame).includes(SERVER_EVENTS.messageUpdated)) return;
      page.send(frame);
    });
  });

  return {
    cut: async () => {
      // Close first, then go offline. The other way round the gateway sometimes never
      // hears the close, and keeps the socket of a reader who has gone.
      down = true;
      for (const { page, gateway } of open) {
        await gateway.close();
        await page.close();
      }
      open.clear();
      await context.setOffline(true);
    },
    restore: async () => {
      down = false;
      await context.setOffline(false);
    },
    loseCatchUps: () => {
      losingCatchUps = true;
    },
    loseBroadcasts: () => {
      losingBroadcasts = true;
    },
    loseEdits: () => {
      losingEdits = true;
    },
    redisReturns: () => {
      losingEdits = false;
      // Socket.io's own frame for an event with no payload.
      for (const { page } of open) page.send(`42${JSON.stringify([SERVER_EVENTS.resync])}`);
    },
  };
}

export const test = base;
export { expect };
