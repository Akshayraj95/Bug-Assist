// FR-28 settings, SEC-1 passphrase, SEC-4 runtime host permissions.
import { useEffect, useState } from 'react';
import { useStore } from '../../store';
import { BridgeError, ensureOrigins, errorMessage, originsForSettings, send } from '../../bridge';
import { SelectField, TextField } from '../../components/Fields';
import { Icon } from '../../components/Icon';
import { DEFAULT_MODELS, isModernClaude } from '@/shared/constants';
import { defaultSettings } from '@/shared/defaults';
import type { LlmProvider, Settings } from '@/shared/types';
import { JiraConnector } from './JiraConnector';
import { ModelPicker } from './ModelPicker';

export type Status = { kind: 'ok' | 'err' | 'info'; text: string } | null;

/** `connectors`: Jira, AI provider and key encryption. `general`: steps & logs and the default profile. */
export default function General({ part = 'connectors' }: { part?: 'connectors' | 'general' }) {
  const { settings, secrets, profiles, refreshSettings, refreshSecrets } = useStore();
  const [s, setS] = useState<Settings>(settings ?? defaultSettings());
  const [llmKey, setLlmKey] = useState('');
  const [jiraToken, setJiraToken] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Status>(null);
  const [jiraTest, setJiraTest] = useState<Status>(null);
  const [llmTest, setLlmTest] = useState<Status>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (settings) setS(settings);
  }, [settings]);

  const setLlm = (p: Partial<Settings['llm']>) => setS((x) => ({ ...x, llm: { ...x.llm, ...p } }));
  const setJira = (p: Partial<Settings['jira']>) => setS((x) => ({ ...x, jira: { ...x.jira, ...p } }));
  const firstTime = !secrets?.exists;
  const locked = secrets?.exists && !secrets.unlocked;

  function fail(e: unknown, set: (s: Status) => void) {
    if (e instanceof BridgeError && e.error.fieldErrors) setErrors(e.error.fieldErrors);
    set({ kind: 'err', text: errorMessage(e) });
  }

  async function save() {
    // Permission request must start inside the click gesture (SEC-4).
    const granted = ensureOrigins(originsForSettings(s));
    setBusy(true);
    setErrors({});
    setStatus(null);
    try {
      if (!(await granted)) {
        setStatus({
          kind: 'err',
          text: 'Host access was not granted, so Jira/AI calls will fail. Save again and click Allow.',
        });
        return;
      }
      if (firstTime && (llmKey || jiraToken)) {
        if (pass.length < 8) throw new Error('Choose a passphrase of at least 8 characters.');
        if (pass !== pass2) throw new Error('Passphrases do not match.');
      }
      await send('SETTINGS_SAVE', { settings: s });
      if (llmKey || jiraToken) {
        await send('SECRETS_SAVE', {
          passphrase: firstTime || locked ? pass : undefined,
          llmApiKey: llmKey || undefined,
          jiraApiToken: jiraToken || undefined,
        });
        setLlmKey('');
        setJiraToken('');
        setPass('');
        setPass2('');
      }
      await Promise.all([refreshSettings(), refreshSecrets()]);
      setStatus({ kind: 'ok', text: 'Saved.' });
    } catch (e) {
      fail(e, setStatus);
    } finally {
      setBusy(false);
    }
  }

  async function testJira() {
    const granted = ensureOrigins(originsForSettings({ ...s, aiEnabled: false }));
    setJiraTest({ kind: 'info', text: 'Testing…' });
    try {
      if (!(await granted))
        return setJiraTest({ kind: 'err', text: 'Host access to the Jira site was not granted.' });
      const r = await send('SETTINGS_TEST_JIRA', { settings: s, apiToken: jiraToken || undefined });
      setJiraTest(
        r.ok
          ? { kind: 'ok', text: `Connected as ${r.displayName ?? 'you'}.` }
          : { kind: 'err', text: r.error ?? 'Failed' },
      );
    } catch (e) {
      fail(e, setJiraTest);
    }
  }

  async function testLlm() {
    const granted = ensureOrigins(originsForSettings({ ...s, jira: { ...s.jira, siteUrl: '' } }));
    setLlmTest({ kind: 'info', text: 'Testing…' });
    try {
      if (!(await granted))
        return setLlmTest({ kind: 'err', text: 'Host access to the AI provider was not granted.' });
      const r = await send('SETTINGS_TEST_LLM', { settings: s, apiKey: llmKey || undefined });
      setLlmTest(r.ok ? { kind: 'ok', text: 'Connected.' } : { kind: 'err', text: r.error ?? 'Failed' });
    } catch (e) {
      fail(e, setLlmTest);
    }
  }

  const providers: { value: LlmProvider; label: string; disabled?: boolean }[] = [
    { value: 'openai', label: 'OpenAI' },
    { value: 'anthropic', label: 'Anthropic' },
    { value: 'azure-openai', label: 'Azure OpenAI (preview)' },
    { value: 'gemini', label: 'Google Gemini (Phase 2)', disabled: true },
  ];

  const connectors = part === 'connectors';
  return (
    <div className="space-y-4">
      {connectors && (
        <>
          <div className="px-1">
            <h2 className="text-[15px] font-semibold">Connectors</h2>
            <p className="hint">Where R.Bug Assist files bugs and which AI drafts them.</p>
          </div>
          <JiraConnector
            s={s}
            setJira={setJira}
            errors={errors}
            jiraToken={jiraToken}
            setJiraToken={setJiraToken}
            testJira={testJira}
            jiraTest={jiraTest}
          />
        </>
      )}
      {connectors && (
        <section className="card space-y-3" aria-labelledby="ai-h">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand text-on-brand">
              <Icon name="sparkles" className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 id="ai-h" className="section-title">
                AI provider
              </h3>
              <p className="hint">Drafts the bug from your screenshot, steps and note.</p>
            </div>
            <label className="flex min-h-[24px] items-center gap-2 text-[13px] font-medium">
              <input
                className="check"
                type="checkbox"
                checked={s.aiEnabled}
                onChange={(e) => setS({ ...s, aiEnabled: e.target.checked })}
              />{' '}
              AI drafting enabled
            </label>
          </div>
          {s.aiEnabled && (
            <>
              <div
                className={
                  s.llm.provider === 'azure-openai' ? 'grid grid-cols-1 gap-3 min-[360px]:grid-cols-2' : undefined
                }
              >
                <SelectField
                  label="Provider"
                  value={s.llm.provider}
                  options={providers}
                  onChange={(v) => setLlm({ provider: v, model: DEFAULT_MODELS[v] ?? s.llm.model })}
                />
                {s.llm.provider === 'azure-openai' && (
                  <ModelPicker
                    provider={s.llm.provider}
                    model={s.llm.model}
                    onChange={(v) => setLlm({ model: v })}
                    apiKey={llmKey}
                    hasSavedKey={!!secrets?.hasLlmKey && !locked}
                    error={errors['llm.model']}
                  />
                )}
              </div>
              {s.llm.provider !== 'azure-openai' && (
                <ModelPicker
                  provider={s.llm.provider}
                  model={s.llm.model}
                  onChange={(v) => setLlm({ model: v })}
                  apiKey={llmKey}
                  hasSavedKey={!!secrets?.hasLlmKey && !locked}
                  error={errors['llm.model']}
                />
              )}
              {s.llm.provider === 'azure-openai' && (
                <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
                  <TextField
                    label="Endpoint"
                    placeholder="https://<resource>.openai.azure.com"
                    value={s.llm.endpoint ?? ''}
                    onChange={(v) => setLlm({ endpoint: v })}
                    error={errors['llm.endpoint']}
                  />
                  <TextField
                    label="Deployment"
                    value={s.llm.azureDeployment ?? ''}
                    onChange={(v) => setLlm({ azureDeployment: v })}
                  />
                  <TextField
                    label="API version"
                    placeholder="2024-10-21"
                    value={s.llm.apiVersion ?? ''}
                    onChange={(v) => setLlm({ apiVersion: v })}
                  />
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
                <TextField
                  label="Temperature"
                  type="number"
                  value={String(s.llm.temperature)}
                  onChange={(v) => setLlm({ temperature: Number(v) })}
                  error={errors['llm.temperature']}
                  hint={
                    s.llm.provider === 'anthropic' && isModernClaude(s.llm.model)
                      ? 'Not used by this Claude model.'
                      : undefined
                  }
                />
                <TextField
                  label="Timeout (s)"
                  type="number"
                  value={String(s.llm.timeoutMs / 1000)}
                  onChange={(v) => setLlm({ timeoutMs: Math.round(Number(v) * 1000) })}
                  error={errors['llm.timeoutMs']}
                />
              </div>
              <TextField
                label="API key"
                type="password"
                autoComplete="new-password"
                value={llmKey}
                placeholder={secrets?.hasLlmKey ? '•••••• saved (leave blank to keep)' : 'Paste your API key'}
                onChange={setLlmKey}
              />
              <div className="flex items-center gap-2">
                <button type="button" className="btn btn-secondary" onClick={() => void testLlm()}>
                  Test connection
                </button>
                <StatusText s={llmTest} />
              </div>
            </>
          )}
        </section>
      )}

      {connectors && (
        <section className="card space-y-3" aria-labelledby="sec-h">
          <h3 id="sec-h" className="section-title">
            Key encryption
          </h3>
          <p className="hint">
            Keys are encrypted on this device with AES-GCM using a key derived from your passphrase (PBKDF2,
            310,000 iterations). You will be asked for the passphrase again after the browser restarts.
          </p>
          {(firstTime || locked) && (llmKey || jiraToken) && (
            <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
              <TextField
                label={firstTime ? 'New passphrase (min 8)' : 'Passphrase'}
                type="password"
                autoComplete="new-password"
                value={pass}
                onChange={setPass}
              />
              {firstTime && (
                <TextField
                  label="Repeat passphrase"
                  type="password"
                  autoComplete="new-password"
                  value={pass2}
                  onChange={setPass2}
                />
              )}
            </div>
          )}
          {secrets?.exists && (
            <div className="flex gap-2">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void send('SECRETS_LOCK', {}).then(() => refreshSecrets())}
                disabled={!secrets.unlocked}
              >
                Lock now
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  if (confirm('Delete all saved API keys? You will need to enter them again.'))
                    void send('SECRETS_RESET', {}).then(() => refreshSecrets());
                }}
              >
                Forget keys
              </button>
            </div>
          )}
        </section>
      )}

      {!connectors && (
        <section className="card space-y-3" aria-labelledby="steps-h">
          <div className="flex items-center justify-between gap-2">
            <h2 id="steps-h" className="section-title">
              Steps and logs
            </h2>
            <label className="flex min-h-[24px] items-center gap-2 text-[13px] font-medium">
              <input
                className="check"
                type="checkbox"
                checked={s.stepCapture.enabled}
                onChange={(e) => setS({ ...s, stepCapture: { ...s.stepCapture, enabled: e.target.checked } })}
              />{' '}
              Record steps and logs
            </label>
          </div>
          <p className="hint">
            Keeps the last 10 minutes of clicks, typing, page changes, console output and network requests on
            allowed sites, so the AI can write real steps to reproduce and the Logs tab shows what happened.
            Request and response bodies are never read. Passwords, card numbers and one-time codes are never
            recorded; emails, phone numbers, names and addresses are masked. Nothing leaves your browser until
            you draft or copy a report, and the history is deleted when the tab closes.
          </p>
          <div>
            <p className="label">Allowed sites</p>
            <p className="hint mb-1.5">
              Sites in your profiles&apos; URL patterns (with page access), plus sites turned on from the
              Steps card or the Logs tab.
            </p>
            {s.stepCapture.extraSites.length ? (
              <ul className="space-y-1">
                {s.stepCapture.extraSites.map((site) => (
                  <li
                    key={site}
                    className="flex items-center justify-between gap-2 rounded-lg border border-line px-2.5 py-1.5"
                  >
                    <span className="break-all font-mono text-xs">{site}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Remove ${site}`}
                      onClick={() =>
                        setS({
                          ...s,
                          stepCapture: {
                            ...s.stepCapture,
                            extraSites: s.stepCapture.extraSites.filter((x) => x !== site),
                          },
                        })
                      }
                    >
                      <Icon name="x" /> Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-fg-muted">No extra sites yet.</p>
            )}
          </div>
        </section>
      )}

      {!connectors && (
        <section className="card space-y-3">
          <SelectField
            label="Default profile"
            value={s.defaultProfileId}
            options={profiles.map((p) => ({ value: p.id, label: p.name }))}
            onChange={(v) => setS({ ...s, defaultProfileId: v })}
          />
        </section>
      )}

      <div className="action-bar">
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Save settings'}
        </button>
        <StatusText s={status} />
      </div>
    </div>
  );
}

export function StatusText({ s }: { s: Status }) {
  if (!s) return null;
  return (
    <span
      role={s.kind === 'err' ? 'alert' : 'status'}
      className={`flex items-center gap-1 text-xs font-medium ${s.kind === 'ok' ? 'text-success' : s.kind === 'err' ? 'text-danger' : 'text-fg-muted'}`}
    >
      <Icon
        name={s.kind === 'ok' ? 'check' : s.kind === 'err' ? 'error' : 'info'}
        className="h-3.5 w-3.5 shrink-0"
      />
      {s.text}
    </span>
  );
}
