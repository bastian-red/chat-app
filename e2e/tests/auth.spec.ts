import { DEMO_EMAIL, DEMO_PASSWORD, expect, signIn, test } from '../fixtures';

/**
 * Sign in, sign out, and the two refusals.
 *
 * Everything here goes through the real form, because the form is the path a
 * person takes: Auth.js, the credentials provider and the API's `/auth/sign-in`
 * all sit behind it, and a spec that forged a cookie would skip all three.
 */
test.describe('auth', () => {
  test('signs in and lands on the channel list', async ({ page }) => {
    await signIn(page);

    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible();
  });

  test('refuses a wrong password without saying which half was wrong', async ({ page }) => {
    // "No such account" and "wrong password" are the same answer to anybody who
    // is not the account holder. The API equalises the timing of the two for the
    // same reason; a friendlier message here would undo it at the last step.
    await page.goto('/login');
    await page.getByLabel('Email').fill(DEMO_EMAIL);
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in' }).click();

    // Located by its text, not by `getByRole('alert')`. Next mounts its own
    // route announcer as a second `role="alert"` on every page, so the role alone
    // is ambiguous in strict mode and the failure reads as a missing message
    // rather than as two matches.
    await expect(page.getByText('That email and password do not match an account.')).toBeVisible();
    // React 19 clears a form that submits through `action`. This one must not.
    await expect(page.getByLabel('Email')).toHaveValue(DEMO_EMAIL);
  });

  test('gives an unknown address the same answer', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill('nobody@chat.test');
    await page.getByLabel('Password').fill(DEMO_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByText('That email and password do not match an account.')).toBeVisible();
  });

  test('refuses a name nobody can see at sign-up, next to the field', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Create an account' }).click();
    const name = page.getByLabel('Name');
    await page.getByLabel('Email').fill('blank-name@chat.test');
    await page.getByLabel('Password').fill('long-enough-password');

    for (const blank of ['   ', '\u200b', '\u3164']) {
      await name.fill(blank);
      await page.getByRole('button', { name: 'Create account' }).click();
      await expect(name).toHaveAccessibleDescription('A name cannot be blank');
      await expect(name).toBeFocused();
      await page.getByLabel('Email').focus();
    }
    await expect(page).toHaveURL(/\/signup$/);
  });

  test('signs up a new person, who is told why there are no channels yet', async ({ page }) => {
    await page.goto('/signup');
    await page.getByLabel('Name').fill('  Nadia Roy  ');
    await page.getByLabel('Email').fill(`nadia-${String(Date.now())}@chat.test`);
    await page.getByLabel('Password').fill('long-enough-password');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('You are not in any channel yet.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out as Nadia Roy' })).toBeVisible();
  });

  test('sends a signed-out reader to the login page', async ({ page }) => {
    // The browser-side boundary. The data boundary is the API's own token check,
    // so a reader who skipped this redirect would still get a 401 rather than
    // somebody else's messages.
    await page.goto('/channels');

    await expect(page).toHaveURL(/\/login/);
  });

  test('signs out', async ({ page }) => {
    await signIn(page);

    await page.getByRole('button', { name: /Sign out/ }).click();

    await expect(page).toHaveURL(/\/login/);
  });
});
