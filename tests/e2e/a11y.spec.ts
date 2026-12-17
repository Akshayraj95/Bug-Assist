// WCAG 2.2 AA automated scan (axe-core) of every screen, in light and dark mode, at side-panel width.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function scan(page: Page, name: string) {
  // The action bar is sticky at the bottom, so whatever happens to sit under it is "partially obscured" for axe's
  // target-size check. Scroll to the end (where the bar sits in normal flow) so the scan sees the real layout.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const r = await new AxeBuilder({ page }).withTags(TAGS).exclude('canvas').analyze();
  const summary = r.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.nodes.map((n) => `${n.target.join(' ')} — ${n.failureSummary ?? ''}`).join(' | ')}`,
  );
  expect(summary, `${name} has axe violations`).toEqual([]);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`axe: capture, review, settings screens (${scheme})`, async ({ context, extId, demoUrl, sw }) => {
    const demo = await context.newPage();
    await demo.goto(demoUrl);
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
    await panel.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await panel.setViewportSize({ width: 400, height: 900 });
    await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
    await panel.screenshot({ path: `test-results/ui-capture-${scheme}.png`, fullPage: true });
    await scan(panel, 'Capture');
    await panel.getByRole('button', { name: 'Move', exact: true }).click();
    await scan(panel, 'Capture (Move tool)');
    const rec = await panel.context().newPage();
    await rec.emulateMedia({ colorScheme: scheme });
    await rec.goto(`chrome-extension://${extId}/src/recorder/recorder.html?tabId=${id}&mic=0&audio=0&hide=1`);
    await expect(rec.getByText(/Choose a tab, window or your entire screen/)).toBeVisible();
    await scan(rec, 'Recorder window');
    await rec.close();

    await panel.getByRole('button', { name: 'Fill manually' }).click();
    await expect(panel.getByRole('heading', { name: 'Review and create' })).toBeVisible();
    await panel.screenshot({ path: `test-results/ui-review-${scheme}.png`, fullPage: true });
    await scan(panel, 'Review');

    await panel.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(panel.getByRole('tab', { name: 'Connectors' })).toBeVisible();
    await panel.screenshot({ path: `test-results/ui-settings-${scheme}.png`, fullPage: true });
    await scan(panel, 'Settings');
    await panel.getByRole('tab', { name: 'Profiles' }).click();
    await scan(panel, 'Profiles');
    await panel.getByRole('button', { name: /New profile/ }).click();
    await expect(panel.getByText('Draft this profile with AI')).toBeVisible();
    await panel.setViewportSize({ width: 320, height: 900 });
    await scan(panel, 'Profile editor @320');
    await panel.setViewportSize({ width: 1024, height: 900 });
    await scan(panel, 'Profile editor @1024');
    await panel.getByRole('button', { name: /All profiles/ }).click();
  });
}
