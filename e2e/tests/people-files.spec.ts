import { asSecondPerson, expect, SECOND_NAME, signIn, test } from '../fixtures';

/** A picture a browser can draw: one pixel, as bytes, so this file holds no binary. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test('a private channel is created, somebody is added, and it shows up in their list', async ({
  page,
  browser,
}) => {
  const name = `Hiring ${String(Date.now())}`;
  const other = await browser.newContext();
  const theirs = await asSecondPerson(other);

  await signIn(page);
  await page.getByRole('link', { name: 'New channel' }).click();
  // A refusal keeps what was chosen, and says why on its own field.
  await page.getByLabel(/^Only the people you add/).check();
  await page.getByRole('button', { name: 'Create channel' }).click();
  await expect(page.getByText('A name cannot be blank')).toBeVisible();
  await expect(page.getByLabel('Name')).toBeFocused();
  await expect(page.getByLabel(/^Only the people you add/)).toBeChecked();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Topic (optional)').fill('Who we talk to next');
  await page.getByRole('button', { name: 'Create channel' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });

  await expect(theirs.getByText(name)).toHaveCount(0);
  await page.getByRole('button', { name: 'Add people' }).click();
  await page.getByLabel('Name, or a whole email address').fill('bruno');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: `Add ${SECOND_NAME}` }).click();
  await expect(page.getByText(`${SECOND_NAME} was added.`)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Members' })).toContainText(SECOND_NAME);

  // Their list was open the whole time.
  await theirs.getByRole('link', { name }).click();
  await expect(theirs.getByRole('heading', { name })).toBeVisible();
  // Only whoever looks after the channel adds people.
  await expect(theirs.getByRole('button', { name: 'Add people' })).toHaveCount(0);
  await other.close();
});

test('a public channel can be joined from the list', async ({ page, browser }) => {
  const name = `Lunch ${String(Date.now())}`;
  await signIn(page);
  await page.goto('/channels/new');
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Create channel' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();

  const other = await browser.newContext();
  const theirs = await asSecondPerson(other);
  await theirs.getByRole('button', { name: `Join ${name}` }).click();
  await expect(theirs.getByRole('heading', { name })).toBeVisible();
  await expect(theirs.getByRole('list', { name: 'Members' })).toContainText(SECOND_NAME);
  await other.close();
});

test('somebody is found by name and written to', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'People' }).click();
  await expect(page.getByRole('link', { name: 'People' })).toHaveAttribute('aria-current', 'page');
  await page.getByLabel('Name, or a whole email address').fill('nobody at all');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('Nobody found for “nobody at all”.')).toBeVisible();

  await page.getByLabel('Name, or a whole email address').fill('dana');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: 'Message Dana Weiss' }).click();
  await expect(page.getByRole('heading', { name: 'Dana Weiss' })).toBeVisible();
  // A direct message is between two people.
  await expect(page.getByRole('button', { name: 'Add people' })).toHaveCount(0);
});

test('files are attached, sent, seen and downloaded', async ({ page }) => {
  await signIn(page);
  await page.goto('/channels/new');
  await page.getByLabel('Name').fill(`Files ${String(Date.now())}`);
  await page.getByRole('button', { name: 'Create channel' }).click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });

  const picker = page.getByLabel('Choose files to attach');
  const send = page.getByRole('button', { name: 'Send', exact: true });
  await picker.setInputFiles([
    { name: 'pixel.png', mimeType: 'image/png', buffer: PIXEL },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('the notes') },
    { name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) },
  ]);
  const chosen = page.getByRole('list', { name: 'Files to send' });
  await expect(chosen.getByRole('listitem')).toHaveCount(2);
  await expect(page.getByText('empty.txt: That file is empty.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove notes.txt' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeFocused();

  // No text is needed when there is a file.
  await send.click();
  const row = page.getByRole('listitem').filter({ hasText: 'Sent a file' });
  await expect(row.getByRole('time')).toBeVisible();
  await expect(chosen).toHaveCount(0);
  await expect
    .poll(() => row.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(1);

  await picker.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('the notes'),
  });
  await expect(chosen).toContainText('9 bytes');
  await page.getByRole('textbox', { name: 'Message' }).fill('for tomorrow');
  await send.click();
  const link = page.getByRole('link', { name: 'notes.txt' });
  const href = (await link.getAttribute('href'))!;
  await page.reload();
  await expect(link).toBeVisible();
  const download = page.waitForEvent('download');
  await link.click();
  expect((await download).suggestedFilename()).toBe('notes.txt');
  expect(await (await page.request.get(href)).text()).toBe('the notes');
});
