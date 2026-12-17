// Real screen recording through Chrome's picker (auto-selected by a Chromium test flag) and the offscreen
// recorder: the side panel hides while recording, reopening it pauses, and Stop saves the video into the draft.
import { chromium, expect, test, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';

const EXT = resolve(dirname(fileURLToPath(import.meta.url)), '../../dist-e2e');

async function launch(source: string) {
  const ctx = await chromium.launchPersistentContext('', {
    headless: true,
    channel: 'chromium',
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      `--auto-select-desktop-capture-source=${source}`,
      '--use-fake-ui-for-media-stream',
    ],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  return { ctx, sw, extId: new URL(sw.url()).host };
}

async function openPanel(ctx: BrowserContext, sw: Worker, extId: string, tabId: number): Promise<Page> {
  const [panel] = await Promise.all([
    ctx.waitForEvent('page'),
    sw.evaluate(
      (u) => chrome.windows.create({ url: u, width: 420, height: 900 }),
      `chrome-extension://${extId}/src/sidepanel/index.html?tabId=${tabId}`,
    ),
  ]);
  await panel.waitForLoadState();
  return panel;
}

test('recorder window: real picker, tab recording, then hidden-panel pause/stop flow', async () => {
  const { ctx, sw, extId } = await launch('Recording Demo');
  try {
    const server = createServer((_q, r) => {
      r.writeHead(200, { 'content-type': 'text/html' });
      r.end('<title>Recording Demo</title><h1 style="font-size:64px">Bug demo</h1>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://localhost:${(server.address() as { port: number }).port}/demo`;
    ctx.on('close', () => server.close());
    const demo = await ctx.newPage();
    await demo.goto(url);
    const tabId = (await sw.evaluate(
      async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id,
      url,
    ))!;
    expect(tabId).toBeTruthy();

    const panel = await openPanel(ctx, sw, extId, tabId);
    await expect(panel.getByRole('checkbox', { name: 'Hide this panel while recording' })).toBeChecked();
    const [recorder] = await Promise.all([
      ctx.waitForEvent('page', { predicate: (p) => p.url().includes('/src/recorder/recorder.html') }),
      panel.getByRole('button', { name: 'Start recording', exact: true }).click(),
    ]);
    // Chrome's real picker (auto-selected tab) → recording in the recorder window, badge shows REC.
    await expect(recorder.getByRole('timer')).toBeVisible({ timeout: 15000 });
    await expect
      .poll(() => sw.evaluate(() => chrome.action.getBadgeText({})), { timeout: 10000 })
      .toBe('REC');
    const st = await sw.evaluate(
      async () => (await chrome.storage.session.get('recState')).recState as { surface: string },
    );
    expect(st.surface).toBe('browser'); // a tab: the panel isn't in the video, so it stays open
    expect(panel.isClosed()).toBe(false);

    // Simulate a window/screen recording to check the hidden-panel flow: reopening the panel pauses the recording.
    await sw.evaluate(async () => {
      const s = (await chrome.storage.session.get('recState')).recState as Record<string, unknown>;
      await chrome.storage.session.set({ recState: { ...s, surface: 'monitor', hidePanel: true } });
    });
    await panel.close();
    await demo.waitForTimeout(800);
    const p2 = await openPanel(ctx, sw, extId, tabId);
    await expect(p2.getByText('Paused while this panel is open').first()).toBeVisible({ timeout: 10000 });
    await expect(recorder.getByText(/^Paused/)).toBeVisible();
    await expect.poll(() => sw.evaluate(() => chrome.action.getBadgeText({}))).toBe('❚❚');
    await expect(p2.getByRole('button', { name: 'Resume and hide panel' })).toBeVisible();

    const recorderClosed = recorder.waitForEvent('close', { timeout: 15000 });
    await p2.getByRole('button', { name: 'Stop and save' }).click();
    await recorderClosed;
    await expect(p2.locator('video')).toBeVisible({ timeout: 15000 });
    await expect(p2.getByText('Attached', { exact: true })).toBeVisible();
    await expect.poll(() => sw.evaluate(() => chrome.action.getBadgeText({}))).toBe('');
    const draft = await sw.evaluate(async (id) => {
      const k = `draft:w${(await chrome.tabs.get(id)).windowId}`;
      return (await chrome.storage.session.get(k))[k] as { recording?: { size: number; durationMs: number } };
    }, tabId);
    expect(draft.recording!.size).toBeGreaterThan(0);
  } finally {
    await ctx.close();
  }
});

test('recorder window closed by hand discards the recording with a clear message', async () => {
  const { ctx, sw, extId } = await launch('Recording Demo 2');
  try {
    const server = createServer((_q, r) => {
      r.writeHead(200, { 'content-type': 'text/html' });
      r.end('<title>Recording Demo 2</title><h1>x</h1>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://localhost:${(server.address() as { port: number }).port}/d`;
    ctx.on('close', () => server.close());
    const demo = await ctx.newPage();
    await demo.goto(url);
    const tabId = (await sw.evaluate(
      async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id,
      url,
    ))!;
    const panel = await openPanel(ctx, sw, extId, tabId);
    const [recorder] = await Promise.all([
      ctx.waitForEvent('page', { predicate: (p) => p.url().includes('/src/recorder/recorder.html') }),
      panel.getByRole('button', { name: 'Start recording', exact: true }).click(),
    ]);
    await expect(recorder.getByRole('timer')).toBeVisible({ timeout: 15000 });
    await recorder.close();
    await expect(panel.getByText(/recorder window was closed/)).toBeVisible({ timeout: 10000 });
    await expect(panel.getByRole('button', { name: 'Start recording', exact: true })).toBeVisible();
  } finally {
    await ctx.close();
  }
});
