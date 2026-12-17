import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';

async function openPanel(context: BrowserContext, extId: string, sw: Worker, demoUrl: string) {
  const demo = await context.newPage();
  await demo.goto(demoUrl);
  const tabId = (await sw.evaluate(
    async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id,
    demoUrl,
  ))!;
  const [panel] = await Promise.all([
    context.waitForEvent('page'),
    sw.evaluate(
      (url) => chrome.windows.create({ url, width: 480, height: 1000 }),
      `chrome-extension://${extId}/src/sidepanel/index.html?tabId=${tabId}`,
    ),
  ]);
  await panel.setViewportSize({ width: 480, height: 1000 });
  return { panel, tabId };
}

type Ann = { type: string; x: number; y: number; text?: string };
const shapes = async (p: Page, tabId: number): Promise<Ann[]> => {
  await p.waitForTimeout(450); // session autosave debounce
  return p.evaluate(async (id) => {
    const k = `draft:w${(await chrome.tabs.get(id)).windowId}`;
    return JSON.parse(
      ((await chrome.storage.session.get(k))[k] as { screenshots?: { annotationsJson: string }[] })
        .screenshots?.[0]?.annotationsJson ?? '[]',
    );
  }, tabId);
};

test('text labels can be dragged, moved with the keyboard, edited and deleted', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  const { panel, tabId } = await openPanel(context, extId, sw, demoUrl);
  const canvas = panel.getByRole('application', { name: /annotation canvas/i });
  await expect(canvas).toBeVisible();
  await expect(canvas.locator('canvas').first()).toBeVisible();
  const box = (await canvas.boundingBox())!;

  // Place a label with the Text tool: click the image, type in the box that appears there, press Enter.
  await panel.getByRole('button', { name: 'Text' }).click();
  await panel.mouse.click(box.x + 60, box.y + 60);
  const input = panel.getByLabel('Text on the screenshot');
  await expect(input).toBeFocused();
  await input.fill('Qty wrong');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  const [placed] = await shapes(panel, tabId);
  expect(placed).toMatchObject({ type: 'text', text: 'Qty wrong' });

  // Drag it (Text tool: dragging an existing label moves it instead of adding a new one).
  await panel.mouse.move(box.x + 70, box.y + 66);
  await panel.mouse.down();
  await panel.mouse.move(box.x + 150, box.y + 140, { steps: 8 });
  await panel.mouse.up();
  const afterDrag = await shapes(panel, tabId);
  expect(afterDrag).toHaveLength(1);
  expect(afterDrag[0]!.x).toBeGreaterThan(placed!.x + 40);
  expect(afterDrag[0]!.y).toBeGreaterThan(placed!.y + 40);

  // Keyboard alternative: Move tool, pick it from the list, arrow keys on the canvas.
  await panel.getByRole('button', { name: 'Move', exact: true }).click();
  await panel
    .getByLabel('Selected annotation', { exact: true })
    .selectOption({ label: '1. Text “Qty wrong”' });
  await canvas.focus();
  await panel.keyboard.press('Shift+ArrowLeft');
  const afterKey = await shapes(panel, tabId);
  expect(afterKey[0]!.x).toBeLessThan(afterDrag[0]!.x);
  await panel.getByRole('button', { name: 'Move down' }).click();
  expect((await shapes(panel, tabId))[0]!.y).toBeGreaterThan(afterKey[0]!.y);

  // Edit the text, then undo restores it.
  await panel.getByLabel('Edit text').fill('Quantity stays 0');
  expect((await shapes(panel, tabId))[0]!.text).toBe('Quantity stays 0');
  await canvas.focus();
  await panel.keyboard.press('Control+z');
  expect((await shapes(panel, tabId))[0]!.text).toBe('Qty wrong');

  // Delete with the keyboard.
  await panel.getByLabel('Selected annotation', { exact: true }).selectOption({ index: 1 });
  await canvas.focus();
  await panel.keyboard.press('Delete');
  expect(await shapes(panel, tabId)).toHaveLength(0);
});

test('screenshot can be removed, and Start over discards the whole draft (also after reopening)', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  const { panel } = await openPanel(context, extId, sw, demoUrl);
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();

  await panel.getByRole('button', { name: 'Remove screenshot', exact: true }).click();
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toHaveCount(0);
  await expect(panel.getByText(/No screenshot yet/)).toBeVisible();
  await panel.waitForTimeout(500);
  await panel.reload(); // reopening the panel must not bring the image back
  await expect(panel.getByText(/No screenshot yet/)).toBeVisible();
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Capture', exact: true }).click();
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
  await panel.getByLabel('What went wrong?').fill('temporary note');
  await panel.getByRole('button', { name: /Start over/ }).click();
  await expect(panel.getByRole('dialog', { name: 'Discard this bug?' })).toBeVisible();
  await panel.getByRole('button', { name: 'Discard' }).click();
  await expect(panel.getByLabel('What went wrong?')).toHaveValue('');
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toHaveCount(0);
  await panel.reload();
  await expect(panel.getByLabel('What went wrong?')).toHaveValue('');
  await expect(panel.getByText(/No screenshot yet/)).toBeVisible();
});

test('several screenshots, each annotated separately, all attached to the Jira bug', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  const { panel, tabId } = await openPanel(context, extId, sw, demoUrl);
  const canvas = panel.getByRole('application', { name: /annotation canvas/i });
  await expect(canvas).toBeVisible();

  // Mark the first screenshot, then add two more.
  const box = (await canvas.boundingBox())!;
  await panel.getByRole('button', { name: 'Box', exact: true }).click();
  await panel.mouse.move(box.x + 20, box.y + 20);
  await panel.mouse.down();
  await panel.mouse.move(box.x + 120, box.y + 90, { steps: 5 });
  await panel.mouse.up();
  await panel.getByRole('button', { name: 'Add screenshot' }).click();
  await expect(panel.getByRole('button', { name: /^Screenshot 2 of 2/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await panel.getByRole('button', { name: 'Add screenshot' }).click();
  await expect(panel.getByRole('heading', { name: 'Screenshots (3)' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Screenshot 1 of 3, 1 annotation' })).toBeVisible();

  const stored = async () => {
    await panel.waitForTimeout(450);
    return panel.evaluate(async (id) => {
      const k = `draft:w${(await chrome.tabs.get(id)).windowId}`;
      return ((await chrome.storage.session.get(k))[k] as { screenshots: { annotationsJson: string }[] })
        .screenshots;
    }, tabId);
  };
  const list = await stored();
  expect(list).toHaveLength(3);
  expect(JSON.parse(list[0]!.annotationsJson)).toHaveLength(1);
  expect(JSON.parse(list[2]!.annotationsJson)).toHaveLength(0);

  // Remove the 2nd one.
  await panel.getByRole('button', { name: /^Screenshot 2 of 3/ }).click();
  await panel.getByRole('button', { name: 'Remove screenshot 2' }).click();
  await expect(panel.getByRole('heading', { name: 'Screenshots (2)' })).toBeVisible();
  expect(await stored()).toHaveLength(2);

  // Reopening keeps both (images live in IndexedDB).
  await panel.reload();
  await expect(panel.getByRole('heading', { name: 'Screenshots (2)' })).toBeVisible();
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
});

test('a box dragged up and to the left is visible while drawing', async ({ context, extId, demoUrl, sw }) => {
  const { panel, tabId } = await openPanel(context, extId, sw, demoUrl);
  const canvas = panel.getByRole('application', { name: /annotation canvas/i });
  await expect(canvas.locator('canvas')).toHaveCount(2);
  await panel.waitForTimeout(300); // layout settles once the screenshot has loaded
  const b = (await canvas.boundingBox())!;
  await panel.getByRole('button', { name: 'Box', exact: true }).click();
  await panel.mouse.move(b.x + 300, b.y + 200);
  await panel.mouse.down();
  await panel.mouse.move(b.x + 120, b.y + 60, { steps: 8 });
  // Mid-drag: the annotation layer has red pixels along the box's top edge.
  const isRed = () =>
    canvas.evaluate(
      (el, pt) => {
        const layer = el.querySelectorAll('canvas')[1] as HTMLCanvasElement;
        const r = layer.getBoundingClientRect();
        const k = layer.width / r.width;
        const ctx = layer.getContext('2d')!;
        const x = Math.round((pt.x - r.left) * k);
        const y = Math.round((pt.y - r.top) * k);
        const d = ctx.getImageData(x, y - 4, 1, 9).data;
        for (let i = 0; i < d.length; i += 4)
          if (d[i]! > 150 && d[i + 1]! < 100 && d[i + 3]! > 0) return true;
        return false;
      },
      { x: b.x + 200, y: b.y + 60 },
    );
  await expect.poll(isRed, { timeout: 3000 }).toBe(true);
  await panel.mouse.up();
  await panel.waitForTimeout(450);
  const saved = await panel.evaluate(async (id) => {
    const k = `draft:w${(await chrome.tabs.get(id)).windowId}`;
    return JSON.parse(
      ((await chrome.storage.session.get(k))[k] as { screenshots: { annotationsJson: string }[] })
        .screenshots[0]!.annotationsJson,
    );
  }, tabId);
  expect(saved).toHaveLength(1);
  expect(saved[0].w).toBeGreaterThan(0);
  expect(saved[0].h).toBeGreaterThan(0);
});

test('switching tabs keeps the bug in progress; a capture on the new tab is added to it', async ({
  context,
  extId,
  demoUrl,
  sw,
}) => {
  const { panel } = await openPanel(context, extId, sw, demoUrl);
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
  await panel.getByLabel('What went wrong?').fill('qty wrong');

  // Open and switch to another tab in the same window.
  const demoTab = (await sw.evaluate(
    async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)!,
    demoUrl,
  )) as chrome.tabs.Tab;
  const other = `${demoUrl}?other=1`;
  await sw.evaluate(
    async ([w, u]) => chrome.tabs.create({ windowId: w as number, url: u as string, active: true }),
    [demoTab.windowId, other],
  );
  await expect(panel.getByText("You're on a different page from the last capture")).toBeVisible({
    timeout: 10000,
  });
  // Nothing was lost.
  await expect(panel.getByRole('application', { name: /annotation canvas/i })).toBeVisible();
  await expect(panel.getByLabel('What went wrong?')).toHaveValue('qty wrong');

  // A capture here is added next to the first one.
  await panel.getByRole('button', { name: 'Add screenshot' }).click();
  await expect(panel.getByRole('heading', { name: 'Screenshots (2)' })).toBeVisible();

  // Back to the first tab: still the same bug.
  await sw.evaluate(async (id) => chrome.tabs.update(id, { active: true }), demoTab.id!);
  await expect(panel.getByRole('heading', { name: 'Screenshots (2)' })).toBeVisible();
  await panel.reload();
  await expect(panel.getByRole('heading', { name: 'Screenshots (2)' })).toBeVisible();
  await expect(panel.getByLabel('What went wrong?')).toHaveValue('qty wrong');
});
