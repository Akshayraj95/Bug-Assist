import { DEFAULT_MODELS, RETIRED_ANTHROPIC_MODELS, STORAGE_KEYS } from '@/shared/constants';
import { defaultSettings } from '@/shared/defaults';
import { SettingsSchema } from '@/shared/schemas';
import { ValidationError } from '@/shared/errors';
import type { Settings } from '@/shared/types';
import { getItem, setItem } from './kv';

export async function getSettings(): Promise<Settings> {
  const stored = await getItem<Partial<Settings>>('local', STORAGE_KEYS.settings);
  const d = defaultSettings();
  if (!stored) return d;
  const llm = { ...d.llm, ...stored.llm };
  if (llm.provider === 'anthropic' && RETIRED_ANTHROPIC_MODELS.includes(llm.model.trim()))
    llm.model = DEFAULT_MODELS.anthropic!; // the old default was retired by Anthropic
  return {
    ...d,
    ...stored,
    llm,
    jira: { ...d.jira, ...stored.jira },
    stepCapture: { ...d.stepCapture, ...stored.stepCapture },
  };
}

export function normalizeSettings(s: Settings): Settings {
  const parsed = SettingsSchema.safeParse(s);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) fieldErrors[i.path.join('.')] = i.message;
    throw new ValidationError('Settings are invalid', parsed.error.message, fieldErrors);
  }
  const out = parsed.data as Settings;
  out.jira.siteUrl = out.jira.siteUrl.replace(/\/+$/, '');
  if (out.llm.provider === 'azure-openai' && (!out.llm.endpoint || !out.llm.azureDeployment)) {
    throw new ValidationError('Azure OpenAI needs an endpoint and deployment name', undefined, {
      'llm.endpoint': 'Required for Azure OpenAI',
    });
  }
  return out;
}

export async function saveSettings(s: Settings): Promise<Settings> {
  const out = normalizeSettings(s);
  await setItem('local', STORAGE_KEYS.settings, out);
  return out;
}
