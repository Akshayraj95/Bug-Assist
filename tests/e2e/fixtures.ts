import { test as base, chromium, type BrowserContext, type Worker } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const EXT = resolve(__dirname, '../../dist-e2e');

export const test = base.extend<{ context: BrowserContext; sw: Worker; extId: string; demoUrl: string }>({
  // eslint-disable-next-line no-empty-pattern
  demoUrl: async ({}, use) => {
    const html = readFileSync(resolve(__dirname, 'demo/index.html'));
    const server: Server = createServer((req, res) => {
      if (req.url?.startsWith('/api/')) {
        res.writeHead(500, { 'content-type': 'application/json' });
        return res.end('{"error":"boom"}');
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(html);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    await use(`http://localhost:${port}/plp`);
    server.close();
  },
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      headless: true,
      channel: 'chromium', // full Chromium (new headless) — the headless shell cannot load extensions
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
      viewport: { width: 1200, height: 800 },
    });
    await use(context);
    await context.close();
  },
  sw: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    await use(sw);
  },
  extId: async ({ sw }, use) => {
    await use(new URL(sw.url()).host);
  },
});

export const expect = test.expect;
