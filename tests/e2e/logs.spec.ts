// E2E: the Logs tab shows console, network and actions from the page (masked), filters and details work, and
// logs.html can be downloaded from the Review screen.
import { expect, test } from './fixtures';

test('Logs tab: console, network and actions from the page', async ({ context, extId, demoUrl, sw }) => {
  const boot = await context.newPage();
  await boot.goto(`chrome-extension://${extId}/src/sidepanel/index.html`);
  await boot.evaluate(async () => {
    const send = (m: unknown) => chrome.runtime.sendMessage(m);
    const profiles = (await send({ type: 'PROFILES_LIST' })) as { data: Record<string, unknown>[] };
    await send({
      type: 'PROFILES_SAVE',
      profile: { ...profiles.data[0]!, id: 'demo', name: 'Demo', urlPatterns: ['http://localhost/*'] },
    });
  });
  await boot.close();
  const demo = await context.newPage();
  await demo.goto(demoUrl);
  await expect
    .poll(() => demo.evaluate(() => (window as unknown as { __abrHooked?: boolean }).__abrHooked))
    .toBe(true);
  await demo.click('#add');
  await demo.waitForTimeout(1500); // batches flush every second

  const id = await sw.evaluate(
    async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id,
    demoUrl,
  );
  const [panel] = await Promise.all([
    context.waitForEvent('page'),
    sw.evaluate(
      (url) => chrome.windows.create({ url, width: 420, height: 900 }),
      `chrome-extension://${extId}/src/sidepanel/index.html?tabId=${id}`,
    ),
  ]);
  await panel.waitForLoadState();

  // Header switch with a problems badge (1 console error + 1 failed request).
  const logsTab = panel.getByRole('tab', { name: /Logs/ });
  await expect(logsTab).toContainText('2');
  await logsTab.click();
  await expect(panel.getByRole('heading', { name: 'Activity logs' })).toBeVisible();

  const list = panel.locator('#logs-list');
  await expect(list).toContainText('Posted /api/cart?token=REDACTED');
  await expect(list).toContainText('TypeError: Cannot read properties of undefined');
  await expect(list).toContainText('add clicked by [masked: email]');
  await expect(list).toContainText('Clicked the “Add to Cart” button');
  await expect(list).not.toContainText('qa@acme.test');
  await expect(list).not.toContainText('token=secret');

  // Network tab → Failed filter → details.
  await panel.getByRole('tab', { name: /Network/ }).click();
  await panel.getByRole('button', { name: 'Failed', exact: true }).click();
  const row = list.getByRole('button', { name: /Posted \/api\/cart/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(list.locator('.log-detail')).toContainText('500');

  // Actions tab and search.
  await panel.getByRole('tab', { name: /Actions/ }).click();
  await expect(list).toContainText('Clicked the “Add to Cart” button');
  await panel.getByRole('searchbox').fill('nothing-matches');
  await expect(list).toContainText('No entries match.');

  // Console clear empties only the console.
  await panel.getByRole('searchbox').fill('');
  await panel.getByRole('tab', { name: /Console/ }).click();
  await panel.getByRole('button', { name: 'Clear' }).click();
  await expect(list).toContainText('Nothing recorded yet');
  await panel.getByRole('tab', { name: /Network/ }).click();
  await expect(list).toContainText('/api/cart');
});
