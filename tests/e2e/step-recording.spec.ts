// E2E: navigation step recording on a small shop app (full page loads + a pushState route), masking, trimming,
// the recording mode, and the trail reaching the AI.
import { createServer, type Server } from 'node:http';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';

const PAGE = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${title}</title></head><body>${body}</body></html>`;

const HOME = PAGE(
  'Home',
  `<h1>Shop</h1>
  <nav aria-label="Account">
    <button id="acct" aria-expanded="false">Account</button>
    <a href="/account/orders" id="orders-link" data-testid="nav-orders">Order History</a>
  </nav>
  <main id="view"></main>
  <script>
    document.getElementById('acct').addEventListener('click', (e) => e.target.setAttribute('aria-expanded', 'true'));
    // Single-page navigation: pushState only (AC-8).
    document.getElementById('orders-link').addEventListener('click', (e) => {
      e.preventDefault();
      history.pushState({}, '', '/account/orders?page=1');
      document.title = 'Orders';
      document.getElementById('view').innerHTML = \`
        <label>Search orders <input id="q" type="search"></label>
        <label>Contact email <input id="email" type="email"></label>
        <label>Password <input id="pw" type="password"></label>
        <ul><li><strong>Order #4821</strong> <a href="/account/orders/4821">View details</a></li></ul>\`;
    });
  </script>`,
);
const ORDER = PAGE(
  'Order details',
  `<h1>Order #4821</h1><script>fetch('/api/orders/4821').catch(() => {});</script>`,
);

const DRAFT = {
  summary: '[Orders] Order details fail to load',
  issueDescription:
    'Opening an order from Order History shows an error instead of the order details because the order API returns 500.',
  module: 'Orders',
  severity: 'Major',
  priority: 'High',
  preconditions: ['Logged in as a customer'],
  stepsToReproduce: ['Open /home', 'Click Order History', 'Click View details'],
  expectedResult: 'Order details show',
  actualResult: 'Error',
  environment: 'SIT',
  testData: [],
  additionalNotes: 'The order API returns 500 every time for this order.',
  labels: [],
  suggestedStoryKeywords: [],
  confidence: 'medium',
  assumptions: [],
};

async function startShop(): Promise<{ origin: string; server: Server }> {
  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    if (url.startsWith('/api/')) {
      res.writeHead(500, { 'content-type': 'application/json' });
      return res.end('{"error":"boom"}');
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(url.startsWith('/account/orders/') ? ORDER : HOME);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { origin: `http://localhost:${(server.address() as { port: number }).port}`, server };
}

async function seed(context: BrowserContext, extId: string) {
  const boot = await context.newPage();
  await boot.goto(`chrome-extension://${extId}/src/sidepanel/index.html`);
  await boot.evaluate(async () => {
    const send = (m: unknown) => chrome.runtime.sendMessage(m);
    await send({
      type: 'SETTINGS_SAVE',
      settings: {
        llm: { provider: 'openai', model: 'gpt-4o', temperature: 0.2, timeoutMs: 45000 },
        jira: { siteUrl: '', email: '', authMode: 'api-token' },
        aiEnabled: true,
        defaultProfileId: 'default',
        stepCapture: { enabled: true, extraSites: [] },
      },
    });
    await send({ type: 'SECRETS_SAVE', passphrase: 'e2e-passphrase', llmApiKey: 'sk-e2e' });
    const profiles = (await send({ type: 'PROFILES_LIST' })) as { data: Record<string, unknown>[] };
    await send({
      type: 'PROFILES_SAVE',
      profile: { ...profiles.data[0]!, id: 'shop', name: 'Shop', urlPatterns: ['http://localhost/*'] },
    });
  });
  await boot.close();
}

async function openPanel(context: BrowserContext, extId: string, sw: Worker, url: string) {
  const tabId = (await sw.evaluate(
    async (u) => (await chrome.tabs.query({})).find((t) => t.url?.startsWith(u))?.id,
    url,
  ))!;
  const [panel] = await Promise.all([
    context.waitForEvent('page', (p) => p.url().includes('/sidepanel/')),
    sw.evaluate(
      (u) => chrome.windows.create({ url: u, width: 480, height: 1000 }),
      `chrome-extension://${extId}/src/sidepanel/index.html?tabId=${tabId}`,
    ),
  ]);
  await panel.setViewportSize({ width: 480, height: 1000 });
  return { panel, tabId };
}

async function walk(shop: Page, origin: string) {
  await shop.goto(`${origin}/home`);
  await expect.poll(() => shop.evaluate(() => (window as { __abrHooked?: boolean }).__abrHooked)).toBe(true);
  await shop.waitForTimeout(300);
  await shop.click('#acct');
  await shop.click('#orders-link');
  await shop.fill('#q', 'deliv');
  await shop.fill('#q', 'delivered');
  await shop.fill('#email', 'jane.doe@example.com');
  await shop.fill('#pw', 'hunter2-secret');
  await shop.click('text=View details');
  await shop.waitForURL('**/account/orders/4821');
  await shop.waitForTimeout(1500); // the failing API call + the 1 s batch
}

test('steps are recorded, masked, trimmed and sent to the AI as the trail', async ({
  context,
  extId,
  sw,
}) => {
  const { origin, server } = await startShop();
  try {
    await seed(context, extId);
    const llmBodies: string[] = [];
    await context.route('https://api.openai.com/**', async (route) => {
      llmBodies.push(route.request().postData() ?? '');
      await route.fulfill({
        json: { choices: [{ message: { content: JSON.stringify(DRAFT) } }], usage: {} },
      });
    });
    const shop = await context.newPage();
    await walk(shop, origin);
    const { panel, tabId } = await openPanel(context, extId, sw, `${origin}/account/orders/4821`);

    // AC-1, AC-4, AC-8: steps start at /home and end on the order page; typing merged; route from pushState.
    const list = panel.getByRole('list', { name: 'Recorded steps' });
    await expect(list).toBeVisible({ timeout: 10000 });
    await expect(list).toContainText('Open the Home page (/home)');
    await expect(list).toContainText('Click the “Account” button in the “Account” navigation');
    await expect(list).toContainText('Click the “Order History” link in the “Account” navigation');
    await expect(list).toContainText('opens the Orders page');
    await expect(list).toContainText('Type “delivered” in the “Search orders” search field');
    await expect(list).not.toContainText('“deliv”');
    await expect(list).toContainText('Click the “View details” link for “Order #4821”');
    await expect(list).toContainText('opens the Order details page');
    // AC-6: the failing API call shows under the step it followed.
    await expect(list).toContainText('GET /api/orders/4821 returned 500');
    // AC-5: no raw personal or secret values anywhere in the buffer.
    const raw = await panel.evaluate(
      async (k) => JSON.stringify((await chrome.storage.session.get(k))[k]),
      `steps:${tabId}`,
    );
    expect(raw).toContain('[masked: email]');
    expect(raw).toContain('[redacted]');
    expect(raw).not.toContain('jane.doe');
    expect(raw).not.toContain('hunter2');

    // AC-7: excluding the step that opens the bug page warns.
    await panel.getByRole('checkbox', { name: /View details/ }).uncheck();
    await expect(panel.getByText("These steps don't reach this page")).toBeVisible();
    await panel.getByRole('checkbox', { name: /View details/ }).check();
    await expect(panel.getByText("These steps don't reach this page")).toHaveCount(0);

    // FR-17: choose a later first step.
    await panel
      .getByRole('listitem')
      .filter({ hasText: 'Order History' })
      .getByRole('button', { name: 'Start here' })
      .click();
    await expect(panel.getByText(/Using 5 of 7 steps/)).toBeVisible();

    // FR-21/22: the trail reaches the AI as structured JSON with the rules.
    await panel.getByLabel(/What went wrong/).fill('Order details page fails');
    await panel.getByRole('button', { name: /Draft bug with AI/ }).click();
    await expect(panel.getByLabel(/^Summary/)).toHaveValue(DRAFT.summary, { timeout: 15000 });
    const body = JSON.parse(llmBodies[0]!) as { messages: { role: string; content: unknown }[] };
    const all = JSON.stringify(body.messages);
    expect(all).toContain('RECORDED NAVIGATION TRAIL');
    expect(all).toContain('Do NOT invent steps');
    expect(all).toContain('\\"schemaVersion\\": 1');
    expect(all).toContain('Click the “Order History” link in the “Account” navigation');
    expect(all).not.toContain('jane.doe');
  } finally {
    server.close();
  }
});

test('Start recording: clean trail from that point, badge while recording, Fill manually uses the steps', async ({
  context,
  extId,
  sw,
}) => {
  const { origin, server } = await startShop();
  try {
    await seed(context, extId);
    const shop = await context.newPage();
    await shop.goto(`${origin}/home`);
    await expect
      .poll(() => shop.evaluate(() => (window as { __abrHooked?: boolean }).__abrHooked))
      .toBe(true);
    await shop.click('#acct');
    const { panel, tabId } = await openPanel(context, extId, sw, `${origin}/home`);
    await panel.getByRole('button', { name: 'Start recording steps' }).click();
    await expect(panel.getByText(/Recording for/)).toBeVisible();
    await expect
      .poll(() => sw.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId))
      .toBe('STEP');

    await shop.bringToFront();
    await shop.click('#orders-link');
    await shop.reload(); // AC-9
    await shop.waitForTimeout(1500);
    await panel.bringToFront();
    const list = panel.getByRole('list', { name: 'Recorded steps' });
    await expect(list).toContainText('Reload the Orders page', { timeout: 10000 });
    // AC-3: the earlier "Account" click is before the start (faded, not numbered).
    await expect(panel.getByText(/Using 2 of 4 steps/)).toBeVisible();

    await panel.getByRole('button', { name: 'Fill manually' }).click();
    await expect.poll(() => sw.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId)).toBe('');
    const steps = panel.getByRole('textbox', { name: /^Steps to reproduce item \d/ });
    await expect(steps.first()).toHaveValue(/Click the “Order History” link/);
    await expect(steps.nth(1)).toHaveValue(/^Reload the .+ page$/);
  } finally {
    server.close();
  }
});

test('step capture can be turned on for a new site from the panel (AC-11)', async ({
  context,
  extId,
  sw,
}) => {
  const { origin, server } = await startShop();
  try {
    const boot = await context.newPage();
    await boot.goto(`chrome-extension://${extId}/src/sidepanel/index.html`);
    await boot.close();
    // 127.0.0.1 is not in any profile: capture is off there.
    const other = origin.replace('localhost', '127.0.0.1');
    const shop = await context.newPage();
    await shop.goto(`${other}/home`);
    const { panel } = await openPanel(context, extId, sw, `${other}/home`);
    await expect(panel.getByText(/Step capture isn't turned on for 127\.0\.0\.1/)).toBeVisible();
    await panel.getByRole('button', { name: /Turn on for 127\.0\.0\.1/ }).click();
    await expect(panel.getByText(/No steps yet|recent step/)).toBeVisible({ timeout: 10000 });
    await shop.bringToFront();
    await shop.click('#acct');
    await shop.waitForTimeout(1300);
    await panel.bringToFront();
    await expect(panel.getByRole('list', { name: 'Recorded steps' })).toContainText('Account', {
      timeout: 10000,
    });
  } finally {
    server.close();
  }
});
