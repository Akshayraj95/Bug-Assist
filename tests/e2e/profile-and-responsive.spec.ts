import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';

async function openPanel(context: BrowserContext, extId: string, sw: Worker, demoUrl: string): Promise<Page> {
  const demo = await context.newPage();
  await demo.goto(demoUrl);
  const id = await sw.evaluate(
    async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id,
    demoUrl,
  );
  const [panel] = await Promise.all([
    context.waitForEvent('page'),
    sw.evaluate(
      (url) => chrome.windows.create({ url }),
      `chrome-extension://${extId}/src/sidepanel/index.html?tabId=${id}`,
    ),
  ]);
  await panel.waitForLoadState();
  return panel;
}

const noHorizontalScroll = (p: Page) =>
  p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('responsive: no horizontal scrolling from 320 px to 1440 px on every screen', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  const panel = await openPanel(context, extId, sw, demoUrl);
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
  const widths = [320, 360, 400, 600, 768, 1024, 1440];
  const check = async (screen: string) => {
    for (const w of widths) {
      await panel.setViewportSize({ width: w, height: 900 });
      expect(await noHorizontalScroll(panel), `${screen} @ ${w}px`).toBe(true);
    }
  };
  await check('Capture');
  // Two columns on wide panels, one on narrow.
  await panel.setViewportSize({ width: 1024, height: 900 });
  const shot = await panel.getByRole('region', { name: 'Screenshot' }).boundingBox();
  const rec = await panel.getByRole('region', { name: 'Screen recording' }).boundingBox();
  expect(rec!.x).toBeGreaterThan(shot!.x + shot!.width - 1);
  await panel.setViewportSize({ width: 400, height: 900 });
  const rec2 = await panel.getByRole('region', { name: 'Screen recording' }).boundingBox();
  const shot2 = await panel.getByRole('region', { name: 'Screenshot' }).boundingBox();
  expect(rec2!.y).toBeGreaterThan(shot2!.y + shot2!.height - 1);

  await panel.getByRole('button', { name: 'Fill manually' }).click();
  await check('Review');
  await panel.getByRole('button', { name: 'Settings', exact: true }).click();
  await check('Settings');
  await panel.getByRole('tab', { name: 'Profiles' }).click();
  await panel.getByRole('button', { name: /New profile/ }).click();
  await check('Profile editor');
});

test('AI drafts a profile from a description, then the tester saves it', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  let body = '';
  await context.route('https://api.openai.com/**', async (route) => {
    body = route.request().postData() ?? '';
    await route.fulfill({
      json: {
        choices: [
          {
            message: {
              content: JSON.stringify({
                name: 'Demo Shop B2B – SIT',
                urlPatterns: ['http://localhost/*', 'not a pattern'],
                appContext:
                  'B2B demo shop: dealers browse the product list, add to the mini cart and check out with purchase orders.',
                glossary: [{ term: 'PLP', meaning: 'Product listing page' }],
                modules: [
                  { name: 'Product list', jiraComponent: '', urlHint: '/plp' },
                  { name: 'Mini cart', jiraComponent: 'Mini cart', urlHint: '' },
                ],
                environments: [{ name: 'SIT', urlPattern: 'http://localhost/*' }],
                severityRules:
                  'Blocker: cannot add to cart or check out. Critical: wrong totals. Major: broken with workaround.',
                template: {
                  summaryFormat: '[{module}] {short description}',
                  sections: [
                    'Preconditions',
                    'Steps to Reproduce',
                    'Expected Result',
                    'Actual Result',
                    'Environment',
                  ],
                  extraInstructions: 'Write in English.',
                },
                labels: ['Demo Shop'],
                assumptions: ['Assumed purchase-order checkout'],
                questions: ['What is the UAT URL?'],
              }),
            },
          },
        ],
      },
    });
  });
  const panel = await openPanel(context, extId, sw, demoUrl);
  await panel.evaluate(async () => {
    await chrome.runtime.sendMessage({
      type: 'SETTINGS_SAVE',
      settings: {
        llm: { provider: 'openai', model: 'gpt-4o', temperature: 0.2, timeoutMs: 45000 },
        jira: { siteUrl: '', email: '', authMode: 'api-token' },
        aiEnabled: true,
        defaultProfileId: 'default',
      },
    });
    await chrome.runtime.sendMessage({
      type: 'SECRETS_SAVE',
      passphrase: 'e2e-passphrase',
      llmApiKey: 'sk-e2e',
    });
  });
  await panel.reload();
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();

  await panel.getByRole('button', { name: 'Create profile' }).click();
  await expect(panel.getByRole('tab', { name: 'Profiles', selected: true })).toBeVisible();
  await panel.getByRole('button', { name: /New profile/ }).click();
  await expect(panel.getByText('Draft this profile with AI')).toBeVisible();

  await panel.getByRole('button', { name: 'Draft profile' }).click();
  await expect(panel.getByText(/Describe the application first/)).toBeVisible();

  await panel
    .getByLabel('Tell the AI about this application')
    .fill('Dealer web shop: product list, mini cart and PO checkout. SIT runs on localhost.');
  await panel.getByRole('button', { name: 'Draft profile' }).click();
  await expect(panel.getByText('AI drafted this profile — review it before saving')).toBeVisible({
    timeout: 15000,
  });
  await expect(panel.getByText('What is the UAT URL?')).toBeVisible();

  const sent = JSON.parse(body);
  expect(sent.response_format.json_schema.name).toBe('app_profile');
  const userText = sent.messages[1].content.find((c: { type: string }) => c.type === 'text').text as string;
  expect(userText).toContain('Dealer web shop');
  expect(userText).toContain('Current page: http://localhost');
  expect(sent.messages[1].content.some((c: { type: string }) => c.type === 'image_url')).toBe(true);

  await expect(panel.getByLabel(/^Name/)).toHaveValue('Demo Shop B2B – SIT');
  await expect(panel.getByLabel('Application context')).toHaveValue(/dealers browse/);
  await expect(panel.getByLabel(/^Modules/)).toHaveValue(/Mini cart \| Mini cart/);
  await expect(panel.getByLabel(/^Labels/)).toHaveValue(/demo-shop/);

  // Undo restores, redo by drafting again is possible; here we keep the draft and save it.
  await panel.getByRole('button', { name: 'Undo AI changes' }).click();
  await expect(panel.getByLabel(/^Name/)).toHaveValue('New profile');
  await panel.getByRole('button', { name: 'Draft profile' }).click();
  await expect(panel.getByLabel(/^Name/)).toHaveValue('Demo Shop B2B – SIT', { timeout: 15000 });

  await panel.getByRole('button', { name: 'Save profile' }).click();
  await expect(panel.getByRole('button', { name: /New profile/ })).toBeVisible({ timeout: 10000 });
  const saved = await panel.evaluate(
    async () =>
      (await chrome.runtime.sendMessage({ type: 'PROFILES_LIST' })) as {
        data: { name: string; modules: { name: string }[]; glossary: unknown[] }[];
      },
  );
  const p = saved.data.find((x) => x.name === 'Demo Shop B2B – SIT')!;
  expect(p.modules.map((m) => m.name)).toEqual(['Product list', 'Mini cart']);
  expect(p.glossary).toHaveLength(1);
});
