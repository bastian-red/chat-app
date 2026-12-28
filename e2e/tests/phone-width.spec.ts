import type { Page } from '@playwright/test';

import { DEMO_CHANNEL, expect, openDemoChannel, signIn, test } from '../fixtures';

test.use({ viewport: { width: 390, height: 844 } });

/**
 * What sticks out past the right edge. Measured per element, because the shell can
 * hide its overflow, and then the page itself never reports being too wide.
 */
const cutOff = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('body *'))
      .filter((element) => element.getBoundingClientRect().right > window.innerWidth + 1)
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`),
  );

test.describe('at 390 px', () => {
  test('the public pages fit', async ({ page }) => {
    for (const route of ['/', '/login', '/signup', '/status']) {
      await page.goto(route);
      expect(await cutOff(page), route).toEqual([]);
    }
  });

  test('the status page fits and scrolls to its end when something is down', async ({ page }) => {
    await page.goto('/status');
    // The stack under test is healthy, and the healthy table is narrow. These are the
    // texts the page shows when it is not.
    await page.getByRole('row').evaluateAll((rows) => {
      for (const row of rows.slice(1)) {
        row.querySelector('td')!.textContent = 'configured';
        row.querySelector('.pill')!.textContent = 'Not configured';
        row.lastElementChild!.textContent =
          'Cannot reach Postgres: DatabaseNotReachable. Set REALTIME_BASE_URL_2 to probe a second.';
      }
    });

    expect(await cutOff(page)).toEqual([]);

    await page.mouse.move(195, 400);
    await page.mouse.wheel(0, 5000);
    await expect(page.locator('.endpoint')).toBeInViewport({ ratio: 1 });
  });

  test('the channel list and the conversation fit, with the composer on screen', async ({
    page,
  }) => {
    await signIn(page);
    await expect(page.getByRole('link', { name: DEMO_CHANNEL })).toBeVisible();
    expect(await cutOff(page)).toEqual([]);

    for (const route of ['/channels/new', '/people']) {
      await page.goto(route);
      await expect(page.locator('.field-input').first()).toBeVisible();
      expect(await cutOff(page), route).toEqual([]);
    }

    await openDemoChannel(page);
    await page.getByLabel('Choose files to attach').setInputFiles({
      name: `${'long-name-'.repeat(12)}.txt`,
      mimeType: 'text/plain',
      buffer: Buffer.from('a'),
    });
    await expect(page.getByRole('list', { name: 'Files to send' })).toContainText('long-name');
    expect(await cutOff(page)).toEqual([]);
    // Only the messages scroll. The page does not.
    await page.mouse.move(195, 400);
    await page.mouse.wheel(0, -5000);
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('heading', { name: DEMO_CHANNEL })).toBeInViewport({ ratio: 1 });
  });
});
