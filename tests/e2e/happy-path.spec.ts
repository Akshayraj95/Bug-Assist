// E2E: full happy path on a local demo page with mocked LLM and Jira, plus failure paths.
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';

const SITE = 'https://acme.atlassian.net';
const DRAFT = {
  summary: '[Mini cart] Quantity not updated after Add to Cart on PLP',
  issueDescription:
    'On the PLP, clicking Add to Cart on Widget A (in stock) leaves the mini cart quantity at 0.\n\nAdditionally, a TypeError appears in the console, so the cart badge never updates.',
  module: 'Mini cart',
  severity: 'Major',
  priority: 'High',
  preconditions: ['On the PLP'],
  stepsToReproduce: ['Open PLP', 'Click Add to Cart on Widget A', 'Check mini cart'],
  expectedResult: 'Quantity becomes 1',
  actualResult: 'Quantity stays 0',
  environment: 'SIT',
  testData: [],
  additionalNotes: 'Happens for both widgets; the console shows a TypeError right after the click.',
  labels: [],
  suggestedStoryKeywords: ['mini cart'],
  confidence: 'medium',
  assumptions: ['Widget A is in stock'],
};

const PROFILE_DRAFT = {
  name: 'Demo Shop B2B – SIT',
  urlPatterns: ['http://localhost/*'],
  appContext:
    'B2B demo shop: dealers browse the product list, add items to a mini cart and check out with purchase orders.',
  glossary: [{ term: 'PLP', meaning: 'Product listing page' }],
  modules: [
    { name: 'Product list', jiraComponent: '', urlHint: '/plp' },
    { name: 'Mini cart', jiraComponent: 'Mini cart', urlHint: '' },
  ],
  environments: [{ name: 'SIT', urlPattern: 'http://localhost/*' }],
  severityRules:
    'Blocker: cannot add to cart or check out. Critical: wrong totals. Major: feature broken with workaround.',
  template: {
    summaryFormat: '[{module}] {short description}',
    sections: ['Preconditions', 'Steps to Reproduce', 'Expected Result', 'Actual Result', 'Environment'],
    extraInstructions: 'Write in English.',
  },
  labels: ['demo-shop'],
  assumptions: ['Assumed purchase-order checkout'],
  questions: ['What is the UAT URL?'],
};

interface Calls {
  llmBodies: string[];
  created: unknown[];
  attachments: number;
  uploaded: string[];
  links: unknown[];
  wiki: string[];
}

async function mockApis(
  context: BrowserContext,
  opts: { llmStatus?: number; createStatus?: number; attachFailures?: number } = {},
): Promise<Calls> {
  const calls: Calls = { llmBodies: [], created: [], attachments: 0, uploaded: [], links: [], wiki: [] };
  await context.route('https://api.openai.com/**', async (route) => {
    calls.llmBodies.push(route.request().postData() ?? '');
    if (opts.llmStatus)
      return route.fulfill({ status: opts.llmStatus, json: { error: { message: 'server exploded' } } });
    const isProfile = (route.request().postData() ?? '').includes('"name":"app_profile"');
    await route.fulfill({
      json: {
        choices: [{ message: { content: JSON.stringify(isProfile ? PROFILE_DRAFT : DRAFT) } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      },
    });
  });
  await context.route(`${SITE}/**`, async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    const method = route.request().method();
    if (p === '/rest/api/3/myself')
      return route.fulfill({ json: { accountId: 'me', displayName: 'QA Tester' } });
    if (p === '/rest/api/3/project/search')
      return route.fulfill({
        json: {
          values: [
            { id: '1', key: 'NEJP', name: 'NE JP Storefront – Customer Ordering Platform' },
            { id: '2', key: 'OPS', name: 'Ops Board' },
          ],
          isLast: true,
        },
      });
    if (p === '/rest/api/3/issue/createmeta/NEJP/issuetypes')
      return route.fulfill({
        json: {
          issueTypes: [
            { id: '10001', name: 'Story' },
            { id: '10004', name: 'Bug' },
          ],
        },
      });
    // A second board with its own priority scheme and its own Severity field.
    if (p === '/rest/api/3/issue/createmeta/OPS/issuetypes')
      return route.fulfill({ json: { issueTypes: [{ id: '20004', name: 'Bug' }] } });
    if (p === '/rest/api/3/issue/createmeta/OPS/issuetypes/20004')
      return route.fulfill({
        json: {
          fields: [
            {
              fieldId: 'summary',
              key: 'summary',
              name: 'Summary',
              required: true,
              schema: { type: 'string' },
            },
            {
              fieldId: 'priority',
              key: 'priority',
              name: 'Priority',
              required: false,
              hasDefaultValue: true,
              schema: { type: 'priority' },
              allowedValues: ['P1', 'P2', 'P3', 'P4'].map((name, i) => ({ id: `1${i + 1}`, name })),
            },
            {
              fieldId: 'customfield_300',
              key: 'customfield_300',
              name: 'Severity',
              required: true,
              schema: { type: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select' },
              allowedValues: ['S1 - Critical', 'S2 - Major', 'S3 - Minor'].map((value, i) => ({
                id: `3${i + 1}`,
                value,
              })),
            },
          ],
          total: 3,
        },
      });
    if (p === '/rest/api/3/issue/createmeta/NEJP/issuetypes/10004')
      return route.fulfill({
        json: {
          fields: [
            {
              fieldId: 'summary',
              key: 'summary',
              name: 'Summary',
              required: true,
              schema: { type: 'string' },
            },
            {
              fieldId: 'assignee',
              key: 'assignee',
              name: 'Assignee',
              required: false,
              schema: { type: 'user' },
            },
            {
              fieldId: 'labels',
              key: 'labels',
              name: 'Labels',
              required: false,
              schema: { type: 'array', items: 'string' },
            },
            {
              fieldId: 'components',
              key: 'components',
              name: 'Components',
              required: false,
              schema: { type: 'array', items: 'component' },
            },
            {
              fieldId: 'priority',
              key: 'priority',
              name: 'Priority',
              required: false,
              hasDefaultValue: true,
              schema: { type: 'priority' },
              allowedValues: [
                { id: '2', name: 'High' },
                { id: '3', name: 'Medium' },
              ],
            },
          ],
          total: 5,
        },
      });
    if (p === '/rest/api/3/issueLinkType')
      return route.fulfill({
        json: { issueLinkTypes: [{ id: '1', name: 'Relates', inward: 'relates to', outward: 'relates to' }] },
      });
    if (p === '/rest/api/3/user/assignable/search')
      return route.fulfill({ json: [{ accountId: 'dev1', displayName: 'Dana Developer' }] });
    if (p === '/rest/api/3/search/jql')
      return route.fulfill({
        json: {
          issues: [
            { key: 'NEJP-12', fields: { summary: 'Mini cart story', status: { name: 'In Progress' } } },
            { key: 'NEJP-15', fields: { summary: 'Cart totals story', status: { name: 'To Do' } } },
          ],
        },
      });
    if (p === '/rest/api/3/issue' && method === 'POST') {
      calls.created.push(route.request().postDataJSON());
      if (opts.createStatus === 400)
        return route.fulfill({
          status: 400,
          json: { errorMessages: [], errors: { summary: 'Summary is too vague' } },
        });
      return route.fulfill({ status: 201, json: { id: '99', key: 'NEJP-99' } });
    }
    if (p === '/rest/api/3/issue/NEJP-99/attachments') {
      calls.attachments++;
      const m = /filename="([^"]+)"/.exec(route.request().postDataBuffer()?.toString('latin1') ?? '');
      if (m) calls.uploaded.push(m[1]!);
      if (opts.attachFailures && calls.attachments <= opts.attachFailures)
        return route.fulfill({ status: 503, json: { errorMessages: ['storage down'] } });
      return route.fulfill({ json: [{}] });
    }
    if (p === '/rest/api/2/issue/NEJP-99' && method === 'PUT') {
      calls.wiki.push(
        (route.request().postDataJSON() as { fields: { description: string } }).fields.description,
      );
      return route.fulfill({ status: 204, body: '' });
    }
    if (p === '/rest/api/3/issueLink') {
      calls.links.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, body: '' });
    }
    return route.fulfill({ status: 404, json: { errorMessages: [`unmocked ${p}`] } });
  });
  return calls;
}

async function setup(
  context: BrowserContext,
  extId: string,
  demoUrl: string,
  sw: Worker,
): Promise<{ demo: Page; panel: Page }> {
  const demo = await context.newPage();
  // Seed settings/secrets/profile through the real message API.
  const boot = await context.newPage();
  await boot.goto(`chrome-extension://${extId}/src/sidepanel/index.html`);
  await boot.evaluate(async () => {
    const send = (m: unknown) => chrome.runtime.sendMessage(m);
    await send({
      type: 'SETTINGS_SAVE',
      settings: {
        llm: { provider: 'openai', model: 'gpt-4o', temperature: 0.2, timeoutMs: 45000 },
        jira: { siteUrl: 'https://acme.atlassian.net', email: 'qa@acme.test', authMode: 'api-token' },
        aiEnabled: true,
        defaultProfileId: 'default',
      },
    });
    await send({
      type: 'SECRETS_SAVE',
      passphrase: 'e2e-passphrase',
      llmApiKey: 'sk-e2e',
      jiraApiToken: 'jira-e2e',
    });
    const profiles = (await send({ type: 'PROFILES_LIST' })) as { data: Record<string, unknown>[] };
    const base = profiles.data[0]!;
    await send({
      type: 'PROFILES_SAVE',
      profile: {
        ...base,
        id: 'demo',
        name: 'Demo Shop SIT',
        urlPatterns: ['http://localhost/*'],
        environments: [{ name: 'SIT', urlPattern: 'http://localhost/*' }],
        modules: [{ name: 'Mini cart', jiraComponent: 'Mini cart' }],
        jiraDefaults: { ...(base.jiraDefaults as object), projectKey: 'NEJP', issueTypeId: '10004' },
      },
    });
  });
  await boot.close();
  await demo.goto(demoUrl);
  await demo.click('#add');
  await expect
    .poll(() => demo.evaluate(() => (window as unknown as { __abrHooked?: boolean }).__abrHooked))
    .toBe(true);
  // The real side panel cannot be driven by Playwright, so the panel page is opened in its own window,
  // bound to the demo tab via ?tabId= (the demo tab stays the active tab of its window for capture).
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
  return { demo, panel };
}

test('happy path: capture → AI draft → review → create in Jira', async ({ context, extId, demoUrl, sw }) => {
  const calls = await mockApis(context);
  const { panel } = await setup(context, extId, demoUrl, sw);

  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
  await expect(panel.locator('#profile-select')).toHaveValue('demo');
  // "Powered by Reflections" at the end of the screen, linking to the website in a new tab.
  const brand = panel.getByRole('link', { name: /Powered by Reflections/ });
  await expect(brand).toHaveAttribute('href', 'https://www.reflectionsglobal.com/');
  await expect(brand).toHaveAttribute('target', '_blank');
  await panel.getByText('Page details & evidence').click();
  await expect(panel.getByText('1 error/warning(s)')).toBeVisible();
  await expect(panel.getByText('1 failed request(s)')).toBeVisible();
  await expect(panel.getByLabel('Data disclosure')).toContainText('Data sent to OpenAI');
  // A second screenshot: both go to the AI and both are attached.
  await panel.getByRole('button', { name: 'Add screenshot' }).click();
  await expect(panel.getByRole('heading', { name: 'Screenshots (2)' })).toBeVisible();
  await expect(panel.getByLabel('Data disclosure')).toContainText('2 annotated screenshots');

  await panel.getByLabel(/What went wrong/).fill('mini cart qty not updating after add to cart on PLP');
  await panel.getByRole('button', { name: /Draft bug/ }).click();

  await expect(panel.getByText('Check what the AI assumed')).toBeVisible({ timeout: 15000 });
  await expect(panel.getByLabel(/^Summary/)).toHaveValue(DRAFT.summary);
  await expect(panel.getByLabel('Issue description')).toHaveValue(DRAFT.issueDescription);
  const llm = JSON.parse(calls.llmBodies[0]!);
  const userParts = llm.messages[1].content as { type: string; text?: string; image_url?: { url: string } }[];
  expect(userParts.filter((c) => c.image_url?.url.startsWith('data:image/png;base64,'))).toHaveLength(2);
  const text = userParts.find((c) => c.type === 'text')!.text!;
  expect(text).toContain('mini cart qty not updating');
  expect(text).toContain('Environment: SIT');
  expect(text).toContain('TypeError');
  expect(text).not.toContain('token=secret');

  // Edit a field, pick assignee and story.
  await panel.getByLabel('Actual result').fill('Quantity stays 0 after clicking Add to Cart');
  await expect(panel.getByLabel('Project')).toHaveValue('NEJP');
  await expect(panel.getByLabel('Issue type')).toHaveValue('10004');
  await panel.getByRole('combobox', { name: 'Assignee' }).click();
  await panel.getByRole('combobox', { name: 'Assignee' }).fill('dan');
  await panel.getByRole('option', { name: 'Dana Developer' }).click();
  // Several stories can be linked; selected ones show as removable chips.
  const stories = panel.getByRole('combobox', { name: 'Link to stories' });
  await stories.click();
  await panel.getByRole('option', { name: /NEJP-12/ }).click();
  await stories.click();
  await expect(panel.getByRole('option', { name: /NEJP-12/ })).toHaveCount(0); // already chosen
  await panel.getByRole('option', { name: /NEJP-15/ }).click();
  await expect(panel.getByRole('list', { name: '2 linked stories' })).toBeVisible();
  await panel.getByRole('button', { name: 'Remove NEJP-15' }).click();
  await expect(panel.getByRole('list', { name: '1 linked story' })).toBeVisible();
  await stories.click();
  await panel.getByRole('option', { name: /NEJP-15/ }).click();

  await panel.getByRole('button', { name: 'Create in Jira' }).click();
  await expect(panel.getByRole('link', { name: 'NEJP-99' })).toBeVisible({ timeout: 15000 });

  const body = calls.created[0] as { fields: Record<string, unknown> };
  expect(body.fields).toMatchObject({
    project: { key: 'NEJP' },
    issuetype: { id: '10004' },
    summary: DRAFT.summary,
    assignee: { accountId: 'dev1' },
    components: [{ name: 'Mini cart' }],
    priority: { id: '2' },
    labels: ['ai-drafted', 'rbug-assist'],
  });
  expect(JSON.stringify(body.fields.description)).toContain('Quantity stays 0 after clicking Add to Cart');
  // The issue description opens the Jira description, under an "Issue" heading.
  const desc = body.fields.description as { content: { type: string; content?: { text?: string }[] }[] };
  expect(desc.content[0]).toMatchObject({ type: 'heading', content: [{ text: 'Issue' }] });
  expect(desc.content[1]!.content![0]!.text).toContain('On the PLP, clicking Add to Cart');
  expect(JSON.stringify(desc)).toContain('Additional Notes');
  expect(JSON.stringify(desc)).toContain(DRAFT.additionalNotes);
  expect(calls.attachments).toBe(5); // 2 screenshots + logs.html + console.txt + network.txt
  expect(calls.uploaded).toContain('logs.html');
  // Screenshots are shown inline right under Actual Result (description re-saved as wiki markup).
  const wiki = calls.wiki[0]!;
  const actualAt = wiki.indexOf('h3. Actual Result');
  expect(actualAt).toBeGreaterThan(-1);
  expect(wiki.indexOf('!screenshot-1-of-2-')).toBeGreaterThan(actualAt);
  expect(wiki.indexOf('!screenshot-2-of-2-')).toBeGreaterThan(wiki.indexOf('!screenshot-1-of-2-'));
  expect(wiki.indexOf('h3. Environment')).toBeGreaterThan(wiki.indexOf('!screenshot-2-of-2-'));
  // Real size goes with the width, so Jira shows them large and at the right shape.
  expect(wiki).toMatch(/!screenshot-1-of-2-[^!|]+\.png\|width=\d+,height=\d+!/);
  expect(wiki).not.toContain('!logs.html!');
  expect(calls.uploaded.filter((n) => /^screenshot-[12]-of-2-.*\.png$/.test(n))).toHaveLength(2);
  expect(calls.links).toEqual([
    { type: { name: 'Relates' }, inwardIssue: { key: 'NEJP-12' }, outwardIssue: { key: 'NEJP-99' } },
    { type: { name: 'Relates' }, inwardIssue: { key: 'NEJP-15' }, outwardIssue: { key: 'NEJP-99' } },
  ]);

  await panel.getByRole('button', { name: 'File another bug' }).click();
  await expect(panel.getByLabel(/What went wrong/)).toHaveValue('');
});

test('LLM failure offers Retry and manual fill; Jira 400 highlights the field', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  await mockApis(context, { llmStatus: 500, createStatus: 400 });
  const { panel } = await setup(context, extId, demoUrl, sw);
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
  await panel.getByRole('button', { name: /Draft bug/ }).click();
  await expect(panel.getByRole('alert').filter({ hasText: 'OpenAI returned HTTP 500' })).toBeVisible({
    timeout: 15000,
  });
  await expect(panel.getByRole('button', { name: 'Retry' })).toBeVisible();
  await panel.getByRole('button', { name: 'Fill manually' }).last().click();

  await expect(panel.getByRole('textbox', { name: 'Environment' })).toHaveValue(/SIT/);
  await panel.getByLabel(/^Summary/).fill('Mini cart quantity broken');
  await panel.getByLabel('Steps to reproduce item 1').fill('Click add to cart');
  await panel.getByLabel('Expected result').fill('qty 1');
  await panel.getByLabel('Actual result').fill('qty 0');
  await expect(panel.getByLabel('Issue type')).toHaveValue('10004');
  await panel.getByRole('button', { name: 'Create in Jira' }).click();
  await expect(panel.getByText('Summary is too vague').first()).toBeVisible({ timeout: 15000 });
  await expect(panel.getByLabel(/^Summary/)).toHaveAttribute('aria-invalid', 'true');
});

test('draft survives closing and reopening the panel (FR-19)', async ({ context, extId, demoUrl, sw }) => {
  await mockApis(context);
  const { panel } = await setup(context, extId, demoUrl, sw);
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
  await panel.getByLabel(/What went wrong/).fill('remember me');
  await panel.waitForTimeout(600);
  const url = panel.url();
  await panel.close();
  const [again] = await Promise.all([
    context.waitForEvent('page'),
    sw.evaluate((u) => chrome.windows.create({ url: u }), url),
  ]);
  await expect(again.getByLabel(/What went wrong/)).toHaveValue('remember me');
});

test('attachment failure: issue created once, retry only the attachment step', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  const calls = await mockApis(context, { attachFailures: 3 }); // screenshot fails its 3 attempts
  const { panel } = await setup(context, extId, demoUrl, sw);
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
  await panel.getByRole('button', { name: /Draft bug/ }).click();
  await expect(panel.getByLabel(/^Summary/)).toHaveValue(DRAFT.summary, { timeout: 15000 });
  await expect(panel.getByLabel('Issue type')).toHaveValue('10004');
  await panel.screenshot({ path: 'test-results/review-screen.png', fullPage: true });
  await panel.getByRole('button', { name: 'Create in Jira' }).click();
  await expect(panel.getByText(/Issue NEJP-99 created; attachment failed/)).toBeVisible({ timeout: 15000 });
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('link', { name: 'NEJP-99' })).toBeVisible({ timeout: 15000 });
  expect(calls.created).toHaveLength(1);
});

test('screen recording: record, preview, use a frame, upload to Jira', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  // Chrome's tab/window/screen picker can't be driven headlessly: stub it and return a canvas stream.
  await context.addInitScript(() => {
    const w = window as unknown as { chrome?: { desktopCapture?: unknown } };
    if (!location.protocol.startsWith('chrome-extension') || !w.chrome) return;
    (w.chrome as Record<string, unknown>).desktopCapture = {
      chooseDesktopMedia: (_s: string[], cb: (id: string, o: { canRequestAudioTrack: boolean }) => void) => {
        setTimeout(() => cb('fake-stream', { canRequestAudioTrack: false }), 50);
        return 1;
      },
    };
    const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => {
      if (c && typeof c.video === 'object') {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 360;
        const g = canvas.getContext('2d')!;
        let n = 0;
        setInterval(() => {
          g.fillStyle = `hsl(${(n += 10) % 360} 70% 50%)`;
          g.fillRect(0, 0, 640, 360);
          g.fillStyle = '#fff';
          g.font = '40px sans-serif';
          g.fillText(`frame ${n}`, 40, 180);
        }, 40);
        return canvas.captureStream(25);
      }
      return orig(c);
    };
  });
  const calls = await mockApis(context);
  const { panel } = await setup(context, extId, demoUrl, sw);
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();

  // Keep the panel open for this test (hiding would close the test page).
  await panel.getByRole('checkbox', { name: 'Hide this panel while recording' }).uncheck();
  const [recorder] = await Promise.all([
    context.waitForEvent('page', { predicate: (p) => p.url().includes('/src/recorder/recorder.html') }),
    panel.getByRole('button', { name: 'Start recording', exact: true }).click(),
  ]);
  await expect(recorder.getByRole('timer')).toBeVisible({ timeout: 10000 });
  await expect(panel.getByRole('timer')).toBeVisible();
  await panel.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(panel.getByText('Paused', { exact: true })).toBeVisible();
  await expect(recorder.getByText(/^Paused/)).toBeVisible();
  await panel.getByRole('button', { name: 'Resume', exact: true }).click();
  await panel.waitForTimeout(1500);
  const recorderClosed = recorder.waitForEvent('close');
  await panel.getByRole('button', { name: 'Stop', exact: true }).click();
  await recorderClosed; // the recorder window closes itself after saving

  const video = panel.locator('video');
  await expect(video).toBeVisible({ timeout: 10000 });
  await expect(panel.getByText('Attached', { exact: true })).toBeVisible();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(0);
  await panel.getByRole('button', { name: 'Use this frame as screenshot' }).click();
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();

  await panel.getByRole('button', { name: 'Fill manually' }).click();
  await expect(panel.getByText(/Screen recording ·/)).toBeVisible();
  await panel.getByLabel(/^Summary/).fill('Mini cart quantity not updated');
  await panel.getByLabel('Steps to reproduce item 1').fill('Click add to cart');
  await panel.getByLabel('Expected result').fill('qty 1');
  await panel.getByLabel('Actual result').fill('qty 0');
  await expect(panel.getByLabel('Issue type')).toHaveValue('10004');
  await panel.getByRole('button', { name: 'Create in Jira' }).click();
  await expect(panel.getByRole('link', { name: /NEJP-99/ })).toBeVisible({ timeout: 15000 });
  expect(calls.uploaded.some((n) => /^recording-.*\.(mp4|webm)$/.test(n))).toBe(true);
  await expect(
    panel.getByText('Screenshots and the screen recording are shown under Actual Result.'),
  ).toBeVisible();
});

test('error summary lists invalid fields and moves focus (WCAG 3.3.1)', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  await mockApis(context);
  const { panel } = await setup(context, extId, demoUrl, sw);
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
  await panel.getByRole('button', { name: 'Fill manually' }).click();
  await expect(panel.getByLabel('Issue type')).toHaveValue('10004');
  await panel.getByRole('button', { name: 'Create in Jira' }).click();
  const summary = panel.getByRole('alert').filter({ hasText: /Fix \d+ fields before creating/ });
  await expect(summary).toBeFocused();
  await summary.getByRole('button', { name: /^Expected result/ }).click();
  await expect(panel.getByLabel('Expected result')).toBeFocused();
});

test('no screenshot: protected page → AI draft from the note → create without attachments', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  const calls = await mockApis(context);
  await setup(context, extId, demoUrl, sw); // seeds settings/profile
  const id = await sw.evaluate(
    // A browser page: Chrome never lets extensions capture these.
    async () => (await chrome.tabs.create({ url: 'chrome://version/' })).id,
  );
  const [panel] = await Promise.all([
    context.waitForEvent('page', (p) => p.url().includes('/sidepanel/')),
    sw.evaluate(
      (url) => chrome.windows.create({ url, width: 420, height: 900 }),
      `chrome-extension://${extId}/src/sidepanel/index.html?tabId=${id}`,
    ),
  ]);
  await expect(panel.getByText('A screenshot is optional.')).toBeVisible();

  // Without a note the AI button asks for one instead of failing silently.
  await panel.getByRole('button', { name: /Draft bug with AI/ }).click();
  await expect(panel.getByText(/Describe what went wrong first/)).toBeVisible();

  await panel
    .getByLabel('What went wrong?')
    .fill('Mini cart quantity stays 0 after Add to Cart on the product list page');
  await panel.getByRole('button', { name: /Draft bug with AI/ }).click();
  await expect(panel.getByLabel(/^Summary/)).toHaveValue(DRAFT.summary, { timeout: 15000 });
  const llm = JSON.parse(calls.llmBodies.at(-1)!);
  const parts = llm.messages[1].content as { type: string; text?: string }[];
  expect(parts.some((c) => c.type === 'image_url')).toBe(false);
  expect(parts[0]!.text).toContain('[No screenshot attached]');
  expect(llm.messages[0].content).toContain('No screenshot is available');
  await expect(panel.getByText('No screenshot', { exact: true })).toBeVisible();

  await panel.getByLabel('Project').selectOption('NEJP');
  await expect(panel.getByLabel('Issue type')).toHaveValue('10004');
  await panel.getByRole('button', { name: 'Create in Jira' }).click();
  await expect(panel.getByRole('link', { name: /NEJP-99/ })).toBeVisible({ timeout: 15000 });
  expect(calls.created).toHaveLength(1);
  expect(calls.attachments).toBe(0);
});

test('no screenshot: Fill manually works too', async ({ context, extId, demoUrl, sw }) => {
  const calls = await mockApis(context);
  await setup(context, extId, demoUrl, sw);
  const id = await sw.evaluate(
    // A browser page: Chrome never lets extensions capture these.
    async () => (await chrome.tabs.create({ url: 'chrome://version/' })).id,
  );
  const [panel] = await Promise.all([
    context.waitForEvent('page', (p) => p.url().includes('/sidepanel/')),
    sw.evaluate(
      (url) => chrome.windows.create({ url }),
      `chrome-extension://${extId}/src/sidepanel/index.html?tabId=${id}`,
    ),
  ]);
  await expect(panel.getByText('A screenshot is optional.')).toBeVisible();
  await panel.getByRole('button', { name: 'Fill manually' }).click();
  await panel.getByLabel(/^Summary/).fill('Checkout button does nothing');
  await panel.getByLabel('Steps to reproduce item 1').fill('Click Checkout');
  await panel.getByLabel('Expected result').fill('Checkout opens');
  await panel.getByLabel('Actual result').fill('Nothing happens');
  await panel.getByLabel('Project').selectOption('NEJP');
  await expect(panel.getByLabel('Issue type')).toHaveValue('10004');
  await panel.getByRole('button', { name: 'Create in Jira' }).click();
  await expect(panel.getByRole('link', { name: /NEJP-99/ })).toBeVisible({ timeout: 15000 });
  expect(calls.attachments).toBe(0);
});

test('priority options come from the chosen board, in the Jira section only', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  const calls = await mockApis(context);
  const { panel } = await setup(context, extId, demoUrl, sw);
  await panel.getByLabel(/What went wrong/).fill('mini cart qty not updating after add to cart on PLP');
  await panel.getByRole('button', { name: /Draft bug/ }).click();
  await expect(panel.getByLabel(/^Summary/)).toHaveValue(DRAFT.summary, { timeout: 15000 });

  // Long names stay on one line in the field (ending in "…") instead of wrapping.
  await expect(panel.getByLabel('Project')).toHaveJSProperty('offsetHeight', 40);
  // Module and Severity are gone from the form; Priority lives in the Jira section.
  await expect(panel.getByLabel('Module', { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Bug details' }).getByLabel('Priority')).toHaveCount(0);
  const jira = panel.getByRole('region', { name: 'Jira' });
  const priority = jira.getByLabel('Priority');
  await expect(priority.locator('option')).toHaveText(['High', 'Medium']);
  await expect(priority).toHaveValue('High');
  await expect(jira.getByLabel(/Severity/)).toHaveCount(0); // NEJP has no Severity field

  // Switch board: options are replaced and the AI's "High" maps onto them.
  await jira.getByLabel('Project').selectOption('OPS');
  await expect(priority.locator('option')).toHaveText(['P1', 'P2', 'P3', 'P4']);
  await expect(priority).toHaveValue('P2');
  await expect(panel.getByText('AI suggested “High”')).toBeVisible();
  await priority.selectOption('P1');
  // OPS requires its own Severity field: it is asked for like any other required Jira field.
  await jira.getByLabel(/^Severity/).selectOption({ label: 'S2 - Major' });

  await panel.getByRole('button', { name: 'Create in Jira' }).click();
  await expect(panel.getByRole('link', { name: 'NEJP-99' })).toBeVisible({ timeout: 15000 });
  const body = calls.created[0] as { fields: Record<string, unknown> };
  expect(body.fields).toMatchObject({
    project: { key: 'OPS' },
    issuetype: { id: '20004' },
    priority: { id: '11' },
    customfield_300: { id: '32' },
  });
});
