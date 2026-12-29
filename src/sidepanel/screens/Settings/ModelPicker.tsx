// Model dropdown for Settings → Connectors → AI provider: the models the provider offers to the API key
// (loaded from the provider), with "Other model ID…" for anything not listed. Azure uses deployments: free text.
import { useCallback, useEffect, useState } from 'react';
import { ensureOrigins, errorMessage, send } from '../../bridge';
import { SelectField, TextField } from '../../components/Fields';
import { Icon, Spinner } from '../../components/Icon';
import { LLM_HOSTS } from '@/shared/constants';
import type { LlmProvider } from '@/shared/types';

type Option = { id: string; label: string };
const OTHER = '__other__';

/** Shown before the list is loaded (current models; the live list replaces it). */
const SUGGESTED: Partial<Record<LlmProvider, Option[]>> = {
  anthropic: [
    { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6' },
    { id: 'claude-opus-5-6', label: 'Claude Opus 5.6' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  ],
  openai: [{ id: 'gpt-4o', label: 'gpt-4o' }],
};

const canList = (p: LlmProvider) => p === 'anthropic' || p === 'openai';

export function ModelPicker({
  provider,
  model,
  onChange,
  apiKey,
  hasSavedKey,
  error,
}: {
  provider: LlmProvider;
  model: string;
  onChange: (model: string) => void;
  /** Key typed in the form (not saved yet); otherwise the saved key is used. */
  apiKey: string;
  hasSavedKey: boolean;
  error?: string;
}) {
  const [models, setModels] = useState<Option[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [other, setOther] = useState(false);

  const load = useCallback(
    async (fromClick: boolean) => {
      const host = LLM_HOSTS[provider];
      // A click may ask for host access (must start inside the gesture); automatic loads only use granted access.
      const granted = host
        ? fromClick
          ? await ensureOrigins([host])
          : await chrome.permissions.contains({ origins: [host] })
        : true;
      if (!granted) {
        if (fromClick) setMsg({ kind: 'err', text: 'Access to the AI provider was not allowed.' });
        return;
      }
      setLoading(true);
      setMsg(null);
      try {
        const r = await send('LLM_MODELS', { provider, apiKey: apiKey || undefined });
        setModels(r.models);
        setMsg(
          r.models.length
            ? { kind: 'ok', text: `${r.models.length} models available to your key.` }
            : { kind: 'err', text: 'No models came back for this key.' },
        );
      } catch (e) {
        setMsg({ kind: 'err', text: errorMessage(e) });
      } finally {
        setLoading(false);
      }
    },
    [provider, apiKey],
  );

  // New provider: start over; with a saved key and access already granted, load the list straight away.
  useEffect(() => {
    setModels(null);
    setMsg(null);
    setOther(false);
    if (canList(provider) && hasSavedKey) void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the provider or saved key changes
  }, [provider, hasSavedKey]);

  if (!canList(provider)) return <TextField label="Model" value={model} onChange={onChange} error={error} />;

  const list = models ?? SUGGESTED[provider] ?? [];
  const known = list.some((m) => m.id === model);
  const options = [
    ...(model && !known && !other ? [{ value: model, label: model }] : []),
    ...list.map((m) => ({ value: m.id, label: m.label })),
    { value: OTHER, label: 'Other model ID…' },
  ];

  return (
    <div className="space-y-2 min-[360px]:col-span-2">
      <SelectField
        label="Model"
        value={other ? OTHER : model}
        options={options}
        error={error}
        onChange={(v) => {
          if (v === OTHER) setOther(true);
          else {
            setOther(false);
            onChange(v);
          }
        }}
      />
      {other && (
        <TextField
          label="Model ID"
          placeholder={provider === 'anthropic' ? 'e.g. claude-sonnet-5-6' : 'e.g. gpt-4o'}
          value={model}
          onChange={onChange}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => void load(true)}
          disabled={loading || (!apiKey && !hasSavedKey)}
          title={!apiKey && !hasSavedKey ? 'Enter the API key first' : undefined}
        >
          {loading ? <Spinner className="h-3.5 w-3.5" /> : <Icon name="refresh" className="h-3.5 w-3.5" />}
          {models ? 'Refresh models' : 'Load available models'}
        </button>
        <span role="status" className={`text-xs ${msg?.kind === 'err' ? 'text-danger' : 'text-fg-muted'}`}>
          {msg?.text ?? (!apiKey && !hasSavedKey ? 'Enter the API key to see the models it can use.' : '')}
        </span>
      </div>
    </div>
  );
}
