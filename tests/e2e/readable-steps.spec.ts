import { createServer } from 'node:http';
import { expect, test } from './fixtures';

const DASH = `<!doctype html><title>OrangeHRM</title><style>.oxd-userdropdown-tab{cursor:pointer}</style>
<header><ul><li class="oxd-userdropdown"><span class="oxd-userdropdown-tab" id="tab"><p class="oxd-userdropdown-name">Paul Collings</p>
<i class="oxd-icon bi-caret-down-fill oxd-userdropdown-icon" id="caret" style="display:inline-block;width:12px;height:12px;background:#999"></i></span>
<ul role="menu" id="menu" hidden><li><a role="menuitem" class="oxd-userdropdown-link" href="/web/index.php/auth/login">Logout</a></li></ul></li></ul></header>
<h1>Dashboard</h1><script>document.getElementById('tab').onclick=()=>document.getElementById('menu').hidden=false</script>`;
const LOGIN = `<!doctype html><title>OrangeHRM</title><h1>Login</h1><form onsubmit="event.preventDefault();fetch('/api/login',{method:'POST'}).then(()=>console.info('login attempted'))">
<label>Username <input name="username"></label><label>Password <input name="password" type="password"></label>
<button type="submit">Login</button></form>`;

// E2E: an OrangeHRM-like flow (icon inside a user dropdown, menu, login form) reads as plain instructions.
test('steps and action logs read as plain instructions', async ({ context, extId, sw }) => {
  test.setTimeout(90000);
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/api/')) {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end('{}');
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(req.url?.includes('auth/login') ? LOGIN : DASH);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const origin = `http://localhost:${port}`;
  const boot = await context.newPage();
  await boot.goto(`chrome-extension://${extId}/src/sidepanel/index.html`);
  await boot.evaluate(async () => {
    const send = (m: unknown) => chrome.runtime.sendMessage(m);
    const profiles = (await send({ type: 'PROFILES_LIST' })) as { data: Record<string, unknown>[] };
    await send({
      type: 'PROFILES_SAVE',
      profile: { ...profiles.data[0]!, id: 'hrm', name: 'HRM', urlPatterns: ['http://localhost/*'] },
    });
  });
  await boot.close();
  const page = await context.newPage();
  await page.goto(`${origin}/web/index.php/dashboard/index`);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __abrHooked?: boolean }).__abrHooked))
    .toBe(true);
  await page.waitForTimeout(400);
  await page.click('#caret');
  await page.waitForTimeout(300);
  await page.click('text=Logout');
  await page.waitForURL(/auth\/login/);
  await page.waitForTimeout(600);
  await page.fill('input[name=username]', 'Admin');
  await page.fill('input[name=password]', 'admin123');
  await page.click('button[type=submit]');
  await page.waitForTimeout(1600);
  const id = await sw.evaluate(
    async () => (await chrome.tabs.query({})).find((t) => t.url?.includes('auth/login'))?.id,
  );
  const [panel] = await Promise.all([
    context.waitForEvent('page'),
    sw.evaluate(
      (url) => chrome.windows.create({ url, width: 440, height: 900 }),
      `chrome-extension://${extId}/src/sidepanel/index.html?tabId=${id}`,
    ),
  ]);
  await panel.waitForLoadState();
  await panel.setViewportSize({ width: 440, height: 900 });
  const list = panel.getByRole('list', { name: 'Recorded steps' });
  await expect(list).toBeVisible({ timeout: 10000 });
  for (const line of [
    'Open the Dashboard page (/web/index.php/dashboard/index)',
    'Click “Paul Collings” (user dropdown)',
    'Choose “Logout” from the menu',
    'opens the Login page',
    'Type “Admin” in the “Username” field',
    'Enter the password in the “Password” field (hidden)',
    'Click the “Login” button',
  ])
    await expect(list).toContainText(line);
  await expect(list).not.toContainText('admin123');
  await expect(list).not.toContainText('span > i');
  await panel.getByRole('tab', { name: /Logs/ }).click();
  await panel.getByRole('tab', { name: /Actions/ }).click();
  const logs = panel.locator('#logs-list');
  await expect(logs).toContainText('Opened the Dashboard page');
  await expect(logs).toContainText('/web/index.php/auth/login');
  await expect(logs).toContainText('Clicked “Paul Collings” (user dropdown)');
  await expect(logs).toContainText('Chose “Logout” from the menu');
  await expect(logs).not.toContainText('Submitted');
  server.close();
});
