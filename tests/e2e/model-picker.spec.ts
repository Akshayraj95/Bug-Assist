// E2E: Settings → Connectors → AI provider: the Model dropdown lists the models the key can use.
import { expect, test } from './fixtures';

test('AI provider: load the available models into the Model dropdown and pick one', async ({
  context,
  extId,
}) => {
  let key = '';
  await context.route('https://api.anthropic.com/**', async (route) => {
    key = route.request().headers()['x-api-key'] ?? '';
    return route.fulfill({
      json: {
        data: [
          { id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', created_at: '2026-12-01T00:00:00Z' },
          { id: 'claude-sonnet-5-6', display_name: 'Claude Sonnet 5.6', created_at: '2026-12-21T00:00:00Z' },
        ],
      },
    });
  });

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/src/sidepanel/index.html`);
  await panel.getByRole('button', { name: 'Settings', exact: true }).click();
  const ai = panel.getByRole('region', { name: 'AI provider' });
  await ai.getByLabel('Provider').selectOption('anthropic');
  const model = ai.getByLabel('Model', { exact: true });
  await expect(model).toHaveValue('claude-sonnet-5-6');
  // Before a key there is nothing to load.
  const load = ai.getByRole('button', { name: 'Load available models' });
  await expect(load).toBeDisabled();
  await expect(ai.getByText('Enter the API key to see the models it can use.')).toBeVisible();

  await ai.getByLabel('API key').fill('sk-ant-e2e');
  await load.click();
  await expect(ai.getByText('2 models available to your key.')).toBeVisible();
  expect(key).toBe('sk-ant-e2e');
  await expect(model.locator('option')).toHaveText([
    'Claude Sonnet 5.6 (claude-sonnet-5-6)',
    'Claude Opus 5.6 (claude-opus-5-6)',
    'Other model ID…',
  ]);
  await model.selectOption('claude-opus-5-6');
  await expect(model).toHaveValue('claude-opus-5-6');

  // Anything not listed can still be typed.
  await model.selectOption({ label: 'Other model ID…' });
  await ai.getByLabel('Model ID').fill('claude-custom-1');
  await expect(ai.getByLabel('Model ID')).toHaveValue('claude-custom-1');
});
