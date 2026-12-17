// E2E: Settings → Connectors → Jira → Sign in with Atlassian (token service and Atlassian mocked; Chrome's
// consent window is replaced by a stub that "approves" and returns the service's hand-off redirect).
import { expect, test } from './fixtures';

const SERVER = 'https://oauth.example.test';

test('Jira OAuth: sign in, pick up the site, test and disconnect', async ({ context, extId, sw }) => {
  let claimed = 0;
  await context.route(`${SERVER}/**`, async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/oauth/atlassian/config')
      return route.fulfill({
        json: {
          clientId: 'cid',
          scopes: 'read:jira-work offline_access',
          callbackUrl: `${SERVER}/oauth/atlassian/callback`,
        },
      });
    if (p === '/oauth/atlassian/claim') {
      claimed++;
      const b = route.request().postDataJSON() as { handoff: string; verifier: string };
      expect(b.handoff).toBe('h1');
      expect(b.verifier.length).toBeGreaterThan(20);
      return route.fulfill({ json: { access_token: 'at1', refresh_token: 'rt1', expires_in: 3600 } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await context.route('https://api.atlassian.com/**', async (route) => {
    const req = route.request();
    expect(req.headers()['authorization']).toBe('Bearer at1');
    const p = new URL(req.url()).pathname;
    if (p === '/oauth/token/accessible-resources')
      return route.fulfill({
        json: [
          { id: 'cloud-1', url: 'https://acme.atlassian.net', name: 'acme', scopes: ['read:jira-work'] },
        ],
      });
    if (p === '/ex/jira/cloud-1/rest/api/3/myself')
      return route.fulfill({ json: { accountId: 'me', displayName: 'QA Tester' } });
    return route.fulfill({ status: 404, json: {} });
  });
  // Stand-in for Chrome's Atlassian consent window: approve and return the service's redirect.
  await sw.evaluate(() => {
    (chrome.identity as unknown as { launchWebAuthFlow: unknown }).launchWebAuthFlow = async (d: {
      url: string;
    }) => {
      const state = new URL(d.url).searchParams.get('state');
      return `https://${chrome.runtime.id}.chromiumapp.org/atlassian?handoff=h1&state=${state}`;
    };
  });

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/index.html`);
  await panel.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(panel.getByRole('tab', { name: 'Connectors' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('heading', { name: 'Jira Cloud' })).toBeVisible();
  await expect(panel.getByText('Not connected')).toBeVisible();

  await panel.getByRole('button', { name: 'Sign in with Atlassian' }).first().click(); // method switch
  await panel.getByRole('button', { name: 'Use a different sign-in service' }).click();
  await panel.getByLabel('Sign-in service').fill(SERVER);
  await panel.getByLabel('New passphrase (min 8)').fill('e2e-passphrase');
  await panel.getByLabel('Repeat passphrase').fill('e2e-passphrase');
  await panel.locator('button.btn-primary', { hasText: 'Sign in with Atlassian' }).click();

  await expect(panel.getByText('Connected to acme as QA Tester.')).toBeVisible({ timeout: 10000 });
  await expect(panel.getByText('Connected · OAuth')).toBeVisible();
  await expect(panel.getByText('signed in as QA Tester')).toBeVisible();
  expect(claimed).toBe(1);
  const settings = await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  expect(settings.jira).toMatchObject({
    authMode: 'oauth',
    cloudId: 'cloud-1',
    siteUrl: 'https://acme.atlassian.net',
  });
  // Tokens are only in the encrypted vault.
  const local = JSON.stringify(await sw.evaluate(async () => chrome.storage.local.get(null)));
  expect(local).not.toContain('rt1');
  expect(local).not.toContain('at1');

  const jira = panel.getByRole('region', { name: 'Jira Cloud' });
  await jira.getByRole('button', { name: 'Test connection' }).click();
  await expect(panel.getByText('Connected as QA Tester.')).toBeVisible();

  panel.once('dialog', (d) => void d.accept());
  await panel.getByRole('button', { name: 'Disconnect' }).click();
  await expect(panel.getByText('Jira disconnected.')).toBeVisible();

  // The General tab holds steps & logs and the default profile.
  await panel.getByRole('tab', { name: 'General' }).click();
  await expect(panel.getByRole('heading', { name: 'Steps and logs' })).toBeVisible();
});
