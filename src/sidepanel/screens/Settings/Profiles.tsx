// FR-29: application profiles CRUD with URL patterns, context, glossary, template and Jira defaults.
import { useState } from 'react';
import { useStore } from '../../store';
import { BridgeError, errorMessage, send } from '../../bridge';
import { SelectField, TextArea, TextField } from '../../components/Fields';
import { DEFAULT_PROFILE_ID, defaultProfile } from '@/shared/defaults';
import type { AppProfile } from '@/shared/types';
import { StatusText } from './General';
import * as T from './profileText';
import { ProfileAiDraft } from './ProfileAiDraft';
import { Banner } from '../../components/Banner';
import { Checkbox, Section } from '../../components/Fields';
import { Icon } from '../../components/Icon';
import { mergeProfileDraft, type ProfileDraft } from '@/shared/profileDraft';

function toTxt(profile: AppProfile) {
  return {
    patterns: T.toLines(profile.urlPatterns),
    glossary: T.glossaryToText(profile.glossary),
    modules: T.modulesToText(profile.modules),
    envs: T.envsToText(profile.environments),
    sections: T.toLines(profile.template.sections),
    labels: profile.jiraDefaults.labels.join(', '),
    fieldMap: T.mapToText(profile.jiraDefaults.fieldMap),
    fixed: JSON.stringify(profile.jiraDefaults.fixedFields, null, 2),
  };
}

export default function Profiles() {
  const { profiles, refreshProfiles, tabUrl } = useStore();
  const [editing, setEditing] = useState<AppProfile | null>(null);

  if (editing)
    return (
      <ProfileEditor
        profile={editing}
        onDone={() => {
          setEditing(null);
          void refreshProfiles();
        }}
      />
    );

  return (
    <div className="space-y-3">
      <p className="text-sm text-fg-muted">
        A profile tells the AI about an application and sets Jira defaults. It is picked automatically by URL.
      </p>
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {profiles.map((p) => (
          <li key={p.id} className="card flex items-center justify-between gap-2 !p-3">
            <div className="min-w-0">
              <p className="truncate font-semibold">{p.name}</p>
              <p className="truncate text-xs text-fg-muted">
                {p.id === DEFAULT_PROFILE_ID
                  ? 'Used when no profile matches'
                  : p.urlPatterns.join(', ') || 'No URL patterns'}
              </p>
            </div>
            <button className="btn btn-secondary btn-sm" onClick={() => setEditing(structuredClone(p))}>
              Edit
            </button>
          </li>
        ))}
      </ul>
      <button
        className="btn btn-primary"
        onClick={() => {
          let pattern = '';
          try {
            const u = new URL(tabUrl);
            if (/^https?:$/.test(u.protocol)) pattern = `${u.protocol}//${u.host}/*`;
          } catch {
            /* ignore */
          }
          setEditing({
            ...defaultProfile(),
            id: crypto.randomUUID(),
            name: 'New profile',
            urlPatterns: pattern ? [pattern] : [],
          });
        }}
      >
        <Icon name="plus" /> New profile (from current site)
      </button>
    </div>
  );
}

function ProfileEditor({ profile, onDone }: { profile: AppProfile; onDone: () => void }) {
  const [p, setP] = useState(profile);
  // Text buffers so users can type freely; parsed on save.
  const [txt, setTxt] = useState(() => toTxt(profile));
  const [aiResult, setAiResult] = useState<{
    changed: string[];
    assumptions: string[];
    questions: string[];
    before: AppProfile;
  } | null>(null);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const isDefault = p.id === DEFAULT_PROFILE_ID;
  const setJD = (patch: Partial<AppProfile['jiraDefaults']>) =>
    setP((x) => ({ ...x, jiraDefaults: { ...x.jiraDefaults, ...patch } }));
  const setTpl = (patch: Partial<AppProfile['template']>) =>
    setP((x) => ({ ...x, template: { ...x.template, ...patch } }));

  function build(): AppProfile {
    let fixed: Record<string, unknown> = {};
    try {
      fixed = txt.fixed.trim() ? (JSON.parse(txt.fixed) as Record<string, unknown>) : {};
    } catch {
      throw new Error('Fixed fields must be a JSON object, e.g. {"customfield_10050": "SIT"}');
    }
    return {
      ...p,
      urlPatterns: isDefault ? [] : T.fromLines(txt.patterns),
      glossary: T.textToGlossary(txt.glossary),
      modules: T.textToModules(txt.modules),
      environments: T.textToEnvs(txt.envs),
      template: { ...p.template, sections: T.fromLines(txt.sections) },
      jiraDefaults: {
        ...p.jiraDefaults,
        labels: txt.labels
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        fieldMap: T.textToMap(txt.fieldMap),
        fixedFields: fixed,
      },
    };
  }

  async function save() {
    setErrors({});
    let next: AppProfile;
    try {
      next = build();
    } catch (e) {
      return setStatus({ kind: 'err', text: errorMessage(e) });
    }
    // Ask for page access for the profile's URLs inside the click gesture, so console/network buffering works.
    const grant = next.urlPatterns.length
      ? chrome.permissions.request({ origins: next.urlPatterns }).catch(() => false)
      : Promise.resolve(true);
    try {
      await send('PROFILES_SAVE', { profile: next });
      const ok = await grant;
      await send('CONTENT_SCRIPTS_SYNC', {});
      setStatus(
        ok
          ? { kind: 'ok', text: 'Saved.' }
          : {
              kind: 'info',
              text: 'Saved. Page access not granted — console/network evidence will be unavailable.',
            },
      );
      setTimeout(onDone, 600);
    } catch (e) {
      if (e instanceof BridgeError && e.error.fieldErrors) setErrors(e.error.fieldErrors);
      setStatus({ kind: 'err', text: errorMessage(e) });
    }
  }

  /** Current editor state as a profile (falls back to the last valid state if fixed-fields JSON is broken). */
  function current(): AppProfile {
    try {
      return build();
    } catch {
      return p;
    }
  }

  function applyDraft(d: ProfileDraft) {
    const before = current();
    const r = mergeProfileDraft(before, d, isDefault);
    setP(r.profile);
    setTxt((t) => ({ ...toTxt(r.profile), fieldMap: t.fieldMap, fixed: t.fixed }));
    setAiResult({ changed: r.changed, assumptions: r.assumptions, questions: r.questions, before });
    setStatus(null);
    setTimeout(() => document.getElementById('ai-result')?.focus(), 0);
  }

  function undoDraft() {
    if (!aiResult) return;
    setP(aiResult.before);
    setTxt((t) => ({ ...toTxt(aiResult.before), fieldMap: t.fieldMap, fixed: t.fixed }));
    setAiResult(null);
  }

  async function remove() {
    if (!confirm(`Delete profile “${p.name}”?`)) return;
    try {
      await send('PROFILES_DELETE', { id: p.id });
      onDone();
    } catch (e) {
      setStatus({ kind: 'err', text: errorMessage(e) });
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button className="btn btn-ghost btn-sm -ml-2" onClick={onDone}>
          <Icon name="back" /> All profiles
        </button>
        <span className="chip">{isDefault ? 'Default profile' : p.name || 'New profile'}</span>
      </div>

      <ProfileAiDraft
        getCurrent={current}
        projectKey={p.jiraDefaults.projectKey}
        onDraft={applyDraft}
        defaultOpen={
          !profile.appContext ||
          profile.appContext === 'A web application under test.' ||
          /^new profile$/i.test(profile.name)
        }
      />

      {aiResult && (
        <div id="ai-result" tabIndex={-1} className="focus:outline-none">
          <Banner
            tone="success"
            live="polite"
            title="AI drafted this profile — review it before saving"
            actions={
              <button type="button" className="btn btn-secondary btn-sm" onClick={undoDraft}>
                <Icon name="undo" /> Undo AI changes
              </button>
            }
          >
            <p>Filled: {aiResult.changed.join(', ')}.</p>
            {aiResult.assumptions.length > 0 && (
              <details className="mt-1">
                <summary className="cursor-pointer font-medium">
                  What the AI assumed ({aiResult.assumptions.length})
                </summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {aiResult.assumptions.map((a, i) => (
                    <li key={i}>{a}</li>
                  ))}
                </ul>
              </details>
            )}
            {aiResult.questions.length > 0 && (
              <details className="mt-1" open>
                <summary className="cursor-pointer font-medium">
                  Please fill in ({aiResult.questions.length})
                </summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {aiResult.questions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </details>
            )}
          </Banner>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Section title="Application" className="lg:col-span-2">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <TextField
              label="Name"
              required
              value={p.name}
              onChange={(v) => setP({ ...p, name: v })}
              error={errors.name}
              placeholder="e.g. NE JP B2B Storefront - SIT"
            />
            {!isDefault && (
              <TextArea
                label="URL match patterns (one per line)"
                rows={2}
                value={txt.patterns}
                onChange={(v) => setTxt({ ...txt, patterns: v })}
                error={errors.urlPatterns}
                hint="Chrome match patterns, e.g. https://*.example.co.jp/*"
              />
            )}
          </div>
          <TextArea
            label="Application context"
            rows={6}
            value={p.appContext}
            onChange={(v) => setP({ ...p, appContext: v })}
            hint="What the app is, key flows, user roles."
          />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <TextArea
              label="Glossary (term: meaning, one per line)"
              rows={5}
              value={txt.glossary}
              onChange={(v) => setTxt({ ...txt, glossary: v })}
            />
            <TextArea
              label="Modules (name | Jira component | URL hint)"
              rows={5}
              value={txt.modules}
              onChange={(v) => setTxt({ ...txt, modules: v })}
              hint="e.g. Mini cart | Mini cart | /cart"
            />
          </div>
          <TextArea
            label="Environments (name | URL pattern)"
            rows={3}
            value={txt.envs}
            onChange={(v) => setTxt({ ...txt, envs: v })}
            hint="e.g. SIT | https://sit.example.co.jp/*"
          />
          <Checkbox
            label="Send console errors and failed requests to the AI"
            checked={p.sendLogsToLlm}
            onChange={(v) => setP({ ...p, sendLogsToLlm: v })}
          />
        </Section>

        <Section title="Bug template">
          <TextField
            label="Summary format"
            value={p.template.summaryFormat}
            onChange={(v) => setTpl({ summaryFormat: v })}
          />
          <TextArea
            label="Description sections (order, one per line)"
            rows={5}
            value={txt.sections}
            onChange={(v) => setTxt({ ...txt, sections: v })}
          />
          <TextArea
            label="Extra instructions (tone, language)"
            rows={2}
            value={p.template.extraInstructions}
            onChange={(v) => setTpl({ extraInstructions: v })}
            hint="e.g. Write in Japanese."
          />
        </Section>

        <Section title="Jira defaults">
          <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
            <TextField
              label="Project key"
              value={p.jiraDefaults.projectKey}
              onChange={(v) => setJD({ projectKey: v.trim().toUpperCase() })}
            />
            <TextField
              label="Issue type id"
              value={p.jiraDefaults.issueTypeId}
              onChange={(v) => setJD({ issueTypeId: v.trim() })}
              hint="Blank = Bug"
            />
            <TextField
              label="Link type"
              value={p.jiraDefaults.linkTypeName}
              onChange={(v) => setJD({ linkTypeName: v })}
            />
            <SelectField
              label="Link direction"
              value={p.jiraDefaults.linkDirection}
              options={[
                { value: 'outward', label: 'Outward (bug → story)' },
                { value: 'inward', label: 'Inward (story → bug)' },
              ]}
              onChange={(v) => setJD({ linkDirection: v })}
            />
          </div>
          <TextField
            label="Labels (comma-separated)"
            value={txt.labels}
            onChange={(v) => setTxt({ ...txt, labels: v })}
          />
          <TextArea
            label="Field map (draft field = Jira field id)"
            rows={3}
            value={txt.fieldMap}
            onChange={(v) => setTxt({ ...txt, fieldMap: v })}
            hint="e.g. environment=customfield_10060 · testData=customfield_10061"
          />
          <TextArea
            label="Fixed custom field values (JSON)"
            rows={3}
            value={txt.fixed}
            onChange={(v) => setTxt({ ...txt, fixed: v })}
          />
        </Section>
      </div>

      <div className="action-bar flex-wrap">
        <button className="btn btn-primary" onClick={() => void save()}>
          <Icon name="check" /> Save profile
        </button>
        {!isDefault && (
          <button className="btn btn-danger" onClick={() => void remove()}>
            <Icon name="trash" /> Delete
          </button>
        )}
        <StatusText s={status} />
      </div>
    </div>
  );
}
