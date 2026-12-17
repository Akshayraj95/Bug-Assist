// E2E: Issues tab — list bugs filed with R.Bug Assist, change status from the list (evidence optional), open one,
// comment with evidence and move it.
import { expect, test } from './fixtures';

const SITE = 'https://acme.atlassian.net';

test('Issues tab: list, status change, read, comment with evidence', async ({ context, extId }) => {
  const calls: { method: string; path: string; body?: unknown; jql?: string }[] = [];
  let status = { name: 'To Do', statusCategory: { key: 'new' } };
  const comments: unknown[] = [
    {
      id: '1',
      author: { displayName: 'Dana Developer' },
      created: new Date(Date.now() - 3600_000).toISOString(),
      body: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fixed in build 1.4.2' }] }],
      },
    },
  ];
  await context.route(`${SITE}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const m = req.method();
    calls.push({
      method: m,
      path: p,
      jql: url.searchParams.get('jql') ?? undefined,
      body: m === 'POST' && !p.endsWith('/attachments') ? req.postDataJSON() : undefined,
    });
    const fields = {
      summary: '[Mini cart] Quantity not updated after Add to Cart',
      status,
      priority: { name: 'High' },
      assignee: { displayName: 'Dana Developer' },
      reporter: { displayName: 'QA Tester' },
      issuetype: { name: 'Bug' },
      created: new Date(Date.now() - 86400_000).toISOString(),
      description: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Qty stays 0.' }] }],
      },
      attachment: [
        { id: '9', filename: 'screenshot-1.png', mimeType: 'image/png', size: 12345, created: '' },
      ],
    };
    if (p === '/rest/api/3/search/jql')
      return route.fulfill({
        json: {
          issues: [
            { key: 'NEJP-99', fields },
            { key: 'NEJP-98', fields: { ...fields, summary: 'Second bug' } },
          ],
        },
      });
    if (p === '/rest/api/3/issue/NEJP-99') return route.fulfill({ json: { key: 'NEJP-99', fields } });
    if (p === '/rest/api/3/issue/NEJP-99/comment') return route.fulfill({ json: { comments } });
    if (p.endsWith('/transitions') && m === 'GET')
      return route.fulfill({
        json: {
          transitions: [
            { id: '11', name: 'Reopen', to: { name: 'To Do', statusCategory: { key: 'new' } } },
            {
              id: '21',
              name: 'Start',
              to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
            },
            {
              id: '41',
              name: 'Done',
              to: { name: 'Done', statusCategory: { key: 'done' } },
              fields: {
                resolution: { required: true, allowedValues: [{ name: 'Fixed' }, { name: "Won't Do" }] },
              },
            },
          ],
        },
      });
    if (p.endsWith('/transitions') && m === 'POST') {
      const id = (req.postDataJSON() as { transition: { id: string } }).transition.id;
      status =
        id === '41'
          ? { name: 'Done', statusCategory: { key: 'done' } }
          : { name: 'In Progress', statusCategory: { key: 'indeterminate' } };
      return route.fulfill({ status: 204, body: '' });
    }
    if (p === '/rest/api/3/issue/NEJP-99/attachments') return route.fulfill({ json: [{}] });
    if (p === '/rest/api/2/issue/NEJP-99/comment') {
      comments.push({
        id: String(comments.length + 1),
        author: { displayName: 'QA Tester' },
        created: new Date().toISOString(),
        body: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Verified on SIT' }] }],
        },
      });
      return route.fulfill({ status: 201, json: {} });
    }
    return route.fulfill({ status: 404, json: { errorMessages: [`unmocked ${p}`] } });
  });

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/index.html`);
  await panel.evaluate(async () => {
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
    await send({ type: 'SECRETS_SAVE', passphrase: 'e2e-passphrase', jiraApiToken: 'jira-e2e' });
  });
  await panel.reload();

  await panel.getByRole('tab', { name: /Issues/ }).click();
  await expect(panel.getByRole('heading', { name: 'Bugs filed', exact: true })).toBeVisible();
  const list = panel.getByRole('list', { name: 'Bugs' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  expect(calls.find((c) => c.path === '/rest/api/3/search/jql')!.jql).toContain('reporter = currentUser()');
  await expect(list).toContainText('To Do');

  // Change the status straight from the list: the current status isn't offered, and Done needs no evidence.
  await list.getByRole('button', { name: 'Status: To Do. Change status of NEJP-98' }).click();
  const menu = panel.getByRole('menu', { name: 'Move NEJP-98 to' });
  await expect(menu.getByRole('menuitem')).toHaveCount(2);
  await expect(menu.getByRole('menuitem', { name: /To Do/ })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: /Done/ }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1); // Open filter: the Done bug leaves the list
  expect(calls.filter((c) => c.method === 'POST')).toEqual([
    expect.objectContaining({
      path: '/rest/api/3/issue/NEJP-98/transitions',
      body: expect.objectContaining({ transition: { id: '41' } }),
    }),
  ]);
  calls.length = 0;
  status = { name: 'To Do', statusCategory: { key: 'new' } };

  // Open the other bug: comment with evidence and move it in one post.
  await list.getByRole('button', { name: /Quantity not updated/ }).click();
  await expect(panel.getByRole('heading', { name: /Quantity not updated/ })).toBeVisible();
  await expect(panel.getByText('Fixed in build 1.4.2')).toBeVisible();
  await expect(panel.getByText('screenshot-1.png')).toBeVisible();
  const after = panel.getByLabel('Status after posting');
  await expect(after.locator('option', { hasText: 'Move to To Do' })).toHaveCount(0);
  await after.selectOption('41');

  await panel.getByLabel('Add a comment').fill('Verified on SIT, quantity updates.');
  await panel.getByLabel('Evidence files').setInputFiles({
    name: 'retest.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await expect(panel.getByRole('list', { name: 'Evidence to attach' })).toContainText('retest.png');
  await panel.getByRole('button', { name: 'Post & move to Done' }).click();
  await expect(panel.getByText('Comment added and NEJP-99 moved to Done.')).toBeVisible({ timeout: 10000 });

  const comment = calls.find((c) => c.path === '/rest/api/2/issue/NEJP-99/comment')!.body as { body: string };
  expect(comment.body).toContain('Verified on SIT, quantity updates.');
  expect(comment.body).toMatch(/!evidence-[\d-]+-1-retest\.png\|width=1,height=1!/); // 1×1 PNG: real size
  const order = calls.filter((c) => c.method === 'POST').map((c) => c.path);
  expect(order).toEqual([
    '/rest/api/3/issue/NEJP-99/attachments',
    '/rest/api/2/issue/NEJP-99/comment',
    '/rest/api/3/issue/NEJP-99/transitions',
  ]);
  expect(calls.filter((c) => c.method === 'POST').at(-1)!.body).toEqual({
    transition: { id: '41' },
    fields: { resolution: { name: 'Fixed' } },
  });
  await expect(panel.getByText('Verified on SIT')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Status: Done/ })).toBeVisible();
  await expect(panel.getByLabel('Status after posting')).toHaveValue('');

  await panel.getByRole('button', { name: 'All bugs' }).click();
  await expect(list).toBeVisible();
});
