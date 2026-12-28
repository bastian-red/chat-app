import { CLIENT_EVENTS } from '@chat/shared';
import type { APIRequestContext, Page } from '@playwright/test';

import {
  DEMO_CHANNEL,
  SECOND_NAME,
  asSecondPerson,
  controlNetwork,
  expect,
  openDemoChannel,
  signIn,
  test,
} from '../fixtures';
import { apiBaseUrl, realtimeBaseUrl } from '../playwright.config';

/** How many sockets the gateway is holding. */
async function gatewaySockets(request: APIRequestContext): Promise<number> {
  const health = (await (await request.get(`${realtimeBaseUrl}/health`)).json()) as {
    connectedSockets: number;
  };
  return health.connectedSockets;
}

async function sendAndStore(page: Page, body: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Message' }).fill(body);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(
    page.getByRole('listitem').filter({ hasText: body }).getByRole('time'),
  ).toBeVisible();
}

const unreadCount = (page: Page) =>
  page
    .getByRole('listitem')
    .filter({ hasText: DEMO_CHANNEL })
    .getByLabel(/unread message/i);

/**
 * Two people, two browser contexts, one conversation.
 *
 * **Contexts, not pages.** Two pages in one context share a cookie jar, so they
 * are one session and one person, and a spec that used them would prove a browser
 * can render the same conversation twice rather than that two people see each
 * other's messages.
 *
 * This is the browser-level half of the project's headline claim. The
 * process-level half -- that a message sent through the gateway on :4100 reaches a
 * client on :4101 -- is in `apps/api/test/realtime.integration.test.ts`, because
 * it needs two gateway processes and a browser cannot tell which one it is talking
 * to.
 */
test.describe('two people in one channel', () => {
  test('a message crosses without a reload', async ({ page, browser }) => {
    await signIn(page);
    await openDemoChannel(page);

    const other = await browser.newContext();
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs);

    const body = `crossing between contexts ${String(Date.now())}`;
    await theirs.getByRole('textbox', { name: 'Message' }).fill(body);
    await theirs.getByRole('button', { name: 'Send' }).click();

    // No reload anywhere in this test. The only way this text reaches the first
    // page is the socket.
    await expect(page.getByText(body)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(body)).toHaveCount(1);

    await other.close();
  });

  test('the typing indicator names who is typing', async ({ page, browser }) => {
    await signIn(page);
    await openDemoChannel(page);

    const other = await browser.newContext();
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs);

    await theirs.getByRole('textbox', { name: 'Message' }).fill('halfway through a sentence');
    // The typing event fires from the change handler, so waiting for the button
    // to enable is what says React has processed the input and the emit has been
    // issued. Without it the assertion below races the keystroke under Firefox.
    await expect(theirs.getByRole('button', { name: 'Send' })).toBeEnabled();

    // Names, not a count. "Somebody is typing" tells a reader nothing they can
    // act on, and the set is bounded by the membership and a five-second TTL, so
    // sending all of it costs nothing.
    // Scoped to the live region, not to the page. The conversation itself
    // contains a seeded line about typing indicators written by Bruno, so a bare
    // text match resolves to the message list as well and fails in strict mode.
    // Two elements carry `role="status"` here -- the connection state and this --
    // so the filter is what picks the right one.
    await expect(
      page.getByRole('status').filter({ hasText: new RegExp(`${SECOND_NAME}.*typing`) }),
    ).toBeVisible({ timeout: 15_000 });

    await other.close();
  });

  test('the roster shows the other person as online', async ({ page, browser }) => {
    await signIn(page);
    await openDemoChannel(page);

    const other = await browser.newContext();
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs);

    const roster = page.getByRole('list', { name: 'Members' });
    const row = roster.getByRole('listitem').filter({ hasText: SECOND_NAME });

    // The word, which is the state. The dot beside it is decoration and is
    // `aria-hidden`, because a screen reader announcing "black circle Online" is
    // worse off than one announcing "Online".
    await expect(row.getByText('Online')).toBeVisible({ timeout: 15_000 });

    await other.close();
  });

  test('messages sent while a reader is offline appear by themselves when they return', async ({
    page,
    browser,
    request,
  }) => {
    await signIn(page);
    await openDemoChannel(page);

    const other = await browser.newContext();
    const network = await controlNetwork(other);
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs);

    // Two people, two sockets. Waited for and not sampled: a page that has just
    // changed channel holds its old socket for a moment more.
    await expect.poll(() => gatewaySockets(request)).toBe(2);
    await network.cut();

    // Gone for the reader and gone for the gateway.
    await expect(theirs.getByText('Reconnecting', { exact: true })).toBeVisible();
    await expect.poll(() => gatewaySockets(request)).toBe(1);

    const stamp = String(Date.now());
    const bodies = [`gap one ${stamp}`, `gap two ${stamp}`, `gap three ${stamp}`];
    for (const body of bodies) await sendAndStore(page, body);
    await expect(theirs.getByText(stamp)).toHaveCount(0);

    await network.restore();

    // Nobody writes again and nobody reloads: the reader's own page has to ask.
    await expect(theirs.getByText(stamp)).toHaveText(bodies, { timeout: 30_000 });
    // They are looking at the messages, so nothing is left unread.
    await expect(theirs.getByText('New messages', { exact: true })).toHaveCount(0);
    await theirs.goto('/channels');
    await expect(unreadCount(theirs)).toHaveCount(0);

    await other.close();
  });

  test('a message lost between two gateways appears without a reconnect', async ({
    page,
    browser,
  }) => {
    await signIn(page);
    await openDemoChannel(page);

    const other = await browser.newContext();
    const network = await controlNetwork(other);
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs);

    network.loseBroadcasts();
    const body = `lost on the way ${String(Date.now())}`;
    await sendAndStore(page, body);

    // The next heartbeat says there is more. One goes out every ten seconds.
    await expect(theirs.getByText(body)).toHaveCount(1, { timeout: 20_000 });
    await expect(theirs.getByText('Live', { exact: true })).toBeVisible();

    await other.close();
  });

  test('an edit lost while Redis was away appears when it returns, with the same socket', async ({
    page,
    browser,
  }) => {
    await signIn(page);
    await openDemoChannel(page, 'Incidents');
    const other = await browser.newContext();
    const network = await controlNetwork(other);
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs, 'Incidents');

    const stamp = String(Date.now());
    await sendAndStore(page, `before ${stamp}`);
    await expect(theirs.getByText(`before ${stamp}`)).toBeVisible();

    network.loseEdits();
    const mine = page.getByRole('listitem').filter({ hasText: stamp });
    await mine.hover();
    await mine.getByRole('button', { name: /^Edit/ }).click();
    await page.getByLabel('Correct the text').fill(`after ${stamp}`);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(`after ${stamp}`)).toBeVisible();
    await expect(theirs.getByText(stamp)).toHaveText(`before ${stamp}`);

    network.redisReturns();
    await expect(theirs.getByText(stamp)).toHaveText(`after ${stamp}`);
    await expect(theirs.getByText('Live', { exact: true })).toBeVisible();
    await other.close();
  });

  test('edits and deletions made while a reader is offline appear when they return', async ({
    page,
    browser,
  }) => {
    // Not in the demo channel: this leaves a tombstone, and other specs count those.
    await signIn(page);
    await openDemoChannel(page, 'Incidents');

    const other = await browser.newContext();
    const network = await controlNetwork(other);
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs, 'Incidents');

    const stamp = String(Date.now());
    await sendAndStore(page, `to edit ${stamp}`);
    await sendAndStore(page, `to delete ${stamp}`);
    await expect(theirs.getByText(stamp)).toHaveCount(2);
    const tombstones = await theirs.getByText('This message was deleted').count();

    await network.cut();
    await expect(theirs.getByText('Reconnecting', { exact: true })).toBeVisible();

    // Over REST, so that this test is about what the other reader sees.
    const { token } = (await (await page.request.get('/api/socket-token')).json()) as {
      token: string;
    };
    const channelId = new URL(page.url()).pathname.split('/').pop()!;
    const headers = { authorization: `Bearer ${token}` };
    const channel = `${apiBaseUrl}/channels/${channelId}`;
    const { messages } = (await (await page.request.get(channel, { headers })).json()) as {
      messages: { id: string; body: string }[];
    };
    const idOf = (body: string) => messages.find((message) => message.body === body)!.id;
    const editing = idOf(`to edit ${stamp}`);
    const deleting = idOf(`to delete ${stamp}`);
    const edit = await page.request.patch(`${channel}/messages/${editing}`, {
      headers,
      data: { channelId, messageId: editing, body: `edited ${stamp}` },
    });
    const remove = await page.request.post(`${channel}/messages/${deleting}/delete`, {
      headers,
      data: { channelId, messageId: deleting },
    });
    expect([edit.ok(), remove.ok()]).toEqual([true, true]);
    await expect(theirs.getByText(stamp)).toHaveText([`to edit ${stamp}`, `to delete ${stamp}`]);

    await network.restore();

    await expect(theirs.getByText(stamp)).toHaveText([`edited ${stamp}`], { timeout: 30_000 });
    await expect(theirs.getByText('This message was deleted')).toHaveCount(tombstones + 1);

    await other.close();
  });

  test('an old message edited while a reader is offline is right when they return', async ({
    page,
    browser,
  }) => {
    await signIn(page);
    await openDemoChannel(page);

    const other = await browser.newContext();
    const network = await controlNetwork(other);
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs);

    // Further back than the page of history that a join answers with.
    const list = theirs.getByRole('list', { name: 'Conversation' });
    const earlier = theirs.getByRole('button', { name: 'Show earlier messages' });
    while (await earlier.isVisible()) {
      const before = await list.getByRole('time').count();
      await earlier.click();
      await expect.poll(() => list.getByRole('time').count()).toBeGreaterThan(before);
    }
    const channelId = new URL(page.url()).pathname.split('/').pop()!;
    const { token } = (await (await page.request.get('/api/socket-token')).json()) as {
      token: string;
    };
    const headers = { authorization: `Bearer ${token}` };
    const messagesUrl = `${apiBaseUrl}/channels/${channelId}/messages`;
    const oldest = (await (
      await page.request.get(`${messagesUrl}?beforeSeq=4`, { headers })
    ).json()) as { messages: { id: string; seq: number }[] };
    const target = oldest.messages.find((message) => message.seq === 3)!;

    await network.cut();
    await expect(theirs.getByText('Reconnecting', { exact: true })).toBeVisible();
    const body = `rewritten ${String(Date.now())}`;
    const edit = await page.request.patch(`${messagesUrl}/${target.id}`, {
      headers,
      data: { channelId, messageId: target.id, body },
    });
    expect(edit.ok()).toBe(true);
    await expect(theirs.getByText(body)).toHaveCount(0);

    await network.restore();
    await expect(theirs.getByText(body)).toHaveCount(1, { timeout: 30_000 });
    // In its place, near the top, and not added at the end.
    await expect(
      list
        .getByRole('listitem')
        .filter({ has: theirs.getByRole('time') })
        .nth(2),
    ).toContainText(body);
    await other.close();
  });

  test('a message that could not be sent can be sent again, once, or thrown away', async ({
    browser,
  }) => {
    const mine = await browser.newContext();
    const network = await controlNetwork(mine);
    const page = await asSecondPerson(mine);
    await openDemoChannel(page);
    await network.cut();
    await expect(page.getByText('Reconnecting', { exact: true })).toBeVisible();

    const stamp = String(Date.now());
    const line = (text: string) => page.getByRole('listitem').filter({ hasText: text });
    for (const body of [`keep ${stamp}`, `throw away ${stamp}`]) {
      await page.getByRole('textbox', { name: 'Message' }).fill(body);
      await page.getByRole('button', { name: 'Send' }).click();
    }
    await expect(line(`throw away ${stamp}`).getByText(/^Not sent/)).toBeVisible({
      timeout: 20_000,
    });
    await line(`throw away ${stamp}`).getByRole('button', { name: 'Discard' }).click();

    await network.restore();
    await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 30_000 });
    await line(`keep ${stamp}`).getByRole('button', { name: 'Try again' }).click();
    await expect(line(`keep ${stamp}`).getByRole('time')).toBeVisible();

    await page.reload();
    await expect(page.getByText(stamp)).toHaveText([`keep ${stamp}`]);
    await mine.close();
  });

  test('a reader who scrolled up keeps their place', async ({ page, browser }) => {
    await signIn(page);
    await openDemoChannel(page);
    const list = page.getByRole('list', { name: 'Conversation' });
    const top = () => list.evaluate((el) => el.scrollTop);
    const end = () => list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    await expect.poll(end).toBeLessThan(2);

    // Earlier messages go above, and the line being read stays where it was.
    await list.evaluate((el) => el.scrollTo(0, 0));
    const first = list
      .getByRole('listitem')
      .filter({ has: page.getByRole('time') })
      .first();
    const line = page.locator(
      `time[datetime="${(await first.getByRole('time').getAttribute('datetime'))!}"]`,
    );
    const before = (await line.boundingBox())!.y;
    await page.getByRole('button', { name: 'Show earlier messages' }).click();
    await expect.poll(top).toBeGreaterThan(200);
    expect(Math.abs((await line.boundingBox())!.y - before)).toBeLessThan(60);

    const other = await browser.newContext();
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs);
    const place = await top();
    const body = `below ${String(Date.now())}`;
    await sendAndStore(theirs, body);

    const jump = page.getByRole('button', { name: 'New messages below' });
    await expect(jump).toBeVisible({ timeout: 15_000 });
    expect(await top()).toBe(place);
    await jump.click();
    await expect(page.getByText(body)).toBeInViewport();
    await expect(jump).toHaveCount(0);
    await other.close();
  });

  test('opens at the first unread message, and says when another channel needs the reader', async ({
    page,
    browser,
  }) => {
    // Not in the seeded conversation: this many messages would push it off the first page.
    await signIn(page);
    await openDemoChannel(page, 'Incidents');
    await page.goto('/channels');

    const other = await browser.newContext();
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs, 'Incidents');
    const stamp = String(Date.now());
    for (let i = 1; i <= 25; i += 1) await sendAndStore(theirs, `unread ${String(i)} of ${stamp}`);

    await openDemoChannel(page, 'Incidents');
    await expect(page.getByText('New messages', { exact: true })).toBeInViewport();
    await expect(page.getByText(`unread 1 of ${stamp}`)).toBeInViewport();
    await expect(page.getByText(`unread 25 of ${stamp}`)).not.toBeInViewport();

    await openDemoChannel(page);
    await sendAndStore(theirs, `@anaruiz look here ${stamp}`);
    await page.getByRole('link', { name: 'Somebody mentioned you in another channel' }).click();
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible();
    await other.close();
  });

  test('messages a reader never received stay unread', async ({ page, browser }) => {
    await signIn(page);
    await openDemoChannel(page);

    const other = await browser.newContext();
    const network = await controlNetwork(other);
    const theirs = await asSecondPerson(other);
    await openDemoChannel(theirs);

    await network.cut();
    await expect(theirs.getByText('Reconnecting', { exact: true })).toBeVisible();
    const stamp = String(Date.now());
    await sendAndStore(page, `missed one ${stamp}`);
    await sendAndStore(page, `missed two ${stamp}`);

    network.loseCatchUps();
    await network.restore();
    await expect(theirs.getByText('Live', { exact: true })).toBeVisible({ timeout: 30_000 });
    // This one arrives, above a hole of two. Reading it does not read the other two.
    await sendAndStore(page, `arrived ${stamp}`);
    await expect(theirs.getByText(stamp)).toHaveText([`arrived ${stamp}`]);

    await theirs.goto('/channels');
    await expect(unreadCount(theirs)).toHaveText('3');

    await other.close();
  });

  test('an idle conversation joins once, keeps its heartbeat and can still send', async ({
    page,
  }) => {
    const sent: string[] = [];
    const refused: string[] = [];
    page.on('websocket', (ws) => {
      ws.on('framesent', ({ payload }) => {
        const event = /\["([a-z.]+)"/.exec(String(payload))?.[1];
        if (event !== undefined) sent.push(event);
      });
      ws.on('framereceived', ({ payload }) => {
        if (String(payload).includes('"ok":false')) refused.push(String(payload));
      });
    });

    await signIn(page);
    await openDemoChannel(page);

    await expect
      .poll(() => sent.includes(CLIENT_EVENTS.presencePing), { timeout: 15_000 })
      .toBe(true);
    expect(sent.filter((event) => event === CLIENT_EVENTS.channelJoin)).toHaveLength(1);

    const body = `after a pause ${String(Date.now())}`;
    await page.getByRole('textbox', { name: 'Message' }).fill(body);
    await page.getByRole('button', { name: 'Send' }).click();
    const line = page.getByRole('listitem').filter({ hasText: body });
    await expect(line.getByRole('time')).toBeVisible();
    expect(refused).toEqual([]);
  });

  test('the connection state is a word', async ({ page }) => {
    await signIn(page);
    await openDemoChannel(page);

    // "Live" or "Reconnecting", never a coloured dot alone. The dot is a `::before`
    // and the word is what a screen reader in the live region hears.
    await expect(page.getByText('Live', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: DEMO_CHANNEL })).toBeVisible();
  });
});
