// Review & create: FR-17, FR-20..24, FR-27. Every field editable; nothing reaches Jira without review (G3).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { BridgeError, errorMessage, send, startSubmit } from '../bridge';
import { useSessionProfile } from '../hooks/useProfile';
import { Section, SelectField, TextArea, TextField } from '../components/Fields';
import { Banner } from '../components/Banner';
import { Icon, Spinner, type IconName } from '../components/Icon';
import { formatBytes, formatDuration } from '../recording/format';
import ListEditor from '../components/ListEditor';
import AssigneePicker from '../components/AssigneePicker';
import StoryPicker from '../components/StoryPicker';
import { flatten } from '../annotate/flatten';
import { PRIORITIES } from '@/shared/constants';
import { BugDraftSchema } from '@/shared/schemas';
import type {
  JiraIssue,
  Attachment,
  BugDraft,
  FieldMeta,
  JiraIssueType,
  JiraLinkType,
  JiraProject,
  SubmitResult,
  SubmitStepName,
} from '@/shared/types';
import { countEditedFields, dataUrlToBase64 } from '@/shared/util';
import { matchOption, optionNames } from '@/shared/jiraOptions';
import { flattenAll, screenshotFileName } from '../shots';
import { LogsAttachment } from '../logs/LogsAttachment';
import { buildLogsHtml } from '../logs/attach';
import { textToBase64 } from '../logs/logsHtml';
import { extraFormFields } from '@/background/jira/fields';
import { videoSize } from '../recording/videoSize';

const STEP_LABEL: Record<SubmitStepName, string> = {
  validate: 'Validate',
  create: 'Create issue',
  attach: 'Upload attachments',
  link: 'Link stories',
};
const STATUS_TEXT = {
  pending: 'Waiting',
  running: 'In progress',
  ok: 'Done',
  failed: 'Failed',
  skipped: 'Skipped',
} as const;
const STATUS_ICON: Record<string, IconName> = { ok: 'check', failed: 'error', skipped: 'x', pending: 'info' };
const FIELD_LABEL: Record<string, string> = {
  summary: 'Summary',
  issueDescription: 'Issue description',
  priority: 'Priority',
  stepsToReproduce: 'Steps to reproduce',
  expectedResult: 'Expected result',
  actualResult: 'Actual result',
  environment: 'Environment',
  project: 'Project',
  issuetype: 'Issue type',
};

function withoutFieldErrors(r: SubmitResult, keys: string[]): SubmitResult {
  if (!r.fieldErrors) return r;
  const fieldErrors = Object.fromEntries(Object.entries(r.fieldErrors).filter(([k]) => !keys.includes(k)));
  return { ...r, fieldErrors };
}

/** Stories selected for linking (migrates the single `story` from older drafts). */
function storiesOf(j: { story?: JiraIssue | null; stories?: JiraIssue[] }): JiraIssue[] {
  return j.stories ?? (j.story ? [j.story] : []);
}

export default function Review() {
  const { session, patchSession, recent, refreshRecent, setUnlockOpen, settings } = useStore();
  const profile = useSessionProfile();
  const [projects, setProjects] = useState<JiraProject[]>([]);
  const [types, setTypes] = useState<JiraIssueType[]>([]);
  const [linkTypes, setLinkTypes] = useState<JiraLinkType[]>([]);
  const [meta, setMeta] = useState<FieldMeta[]>([]);
  /** `project|issueType` the loaded `meta` belongs to — options are only trusted for the board they came from. */
  const [metaFor, setMetaFor] = useState('');
  const [jiraErr, setJiraErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const [tester, setTester] = useState('');
  const summaryRef = useRef<HTMLDivElement>(null);

  const d = session?.draft;
  const j = session?.jira ?? { customFields: {} };
  const projectKey = j.projectKey ?? '';
  const issueTypeId = j.issueTypeId ?? '';

  const jiraFail = (e: unknown) => {
    if (e instanceof BridgeError && e.error.kind === 'LockedError') setUnlockOpen(true);
    setJiraErr(errorMessage(e));
  };

  // Load projects + link types + current user.
  useEffect(() => {
    if (!settings?.jira.siteUrl) return;
    send('JIRA_GET_PROJECTS', {}).then(setProjects).catch(jiraFail);
    send('JIRA_GET_LINK_TYPES', {})
      .then(setLinkTypes)
      .catch(() => undefined);
    send('JIRA_MYSELF', {})
      .then((u) => setTester(u.displayName))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.jira.siteUrl]);

  // Defaults from profile (FR-20, FR-23).
  useEffect(() => {
    if (!session) return;
    const patch: Partial<typeof j> = {};
    if (!j.projectKey && profile.jiraDefaults.projectKey) patch.projectKey = profile.jiraDefaults.projectKey;
    if (!j.linkTypeName) patch.linkTypeName = profile.jiraDefaults.linkTypeName || 'Relates';
    if (!j.linkDirection) patch.linkDirection = profile.jiraDefaults.linkDirection;
    if (Object.keys(patch).length) patchSession((s) => ({ jira: { ...s.jira, ...patch } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  useEffect(() => {
    if (!projectKey) return;
    setTypes([]);
    send('JIRA_GET_ISSUE_TYPES', { projectKey })
      .then((t) => {
        setTypes(t);
        if (!t.some((x) => x.id === issueTypeId)) {
          const def =
            t.find((x) => x.id === profile.jiraDefaults.issueTypeId) ??
            t.find((x) => x.name === 'Bug') ??
            t[0];
          if (def) patchSession((s) => ({ jira: { ...s.jira, issueTypeId: def.id } }));
        }
      })
      .catch(jiraFail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey]);

  useEffect(() => {
    setMeta([]);
    setMetaFor('');
    if (!projectKey || !issueTypeId) return;
    const forKey = `${projectKey}|${issueTypeId}`;
    let live = true;
    send('JIRA_GET_CREATEMETA', { projectKey, issueTypeId })
      .then((m) => {
        if (!live) return;
        setMeta(m);
        setMetaFor(forKey);
      })
      .catch(jiraFail);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey, issueTypeId]);

  const extras = useMemo(() => extraFormFields(meta, profile), [meta, profile]);
  const metaById = useMemo(() => new Map(meta.map((m) => [m.fieldId, m])), [meta]);
  const metaReady = !!projectKey && !!issueTypeId && metaFor === `${projectKey}|${issueTypeId}`;
  const priorityOptions = useMemo(() => optionNames(metaById.get('priority')), [metaById]);

  // Once the board's options are known, move the AI's generic suggestion onto one of them.
  const draftPriority = session?.draft?.priority ?? '';
  useEffect(() => {
    if (!metaReady || !session?.draft) return;
    const patch: Partial<BugDraft> = {};
    if (priorityOptions.length && !priorityOptions.includes(draftPriority)) {
      const m = matchOption(draftPriority, priorityOptions, PRIORITIES);
      if (m) patch.priority = m;
    }
    if (Object.keys(patch).length) {
      patchSession((s) => ({
        draft: { ...s.draft!, ...patch },
        submitResult: s.submitResult && withoutFieldErrors(s.submitResult, Object.keys(patch)),
      }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaReady, priorityOptions, draftPriority]);

  if (!session || !d) return null;
  const result = session.submitResult;
  const errors = { ...localErrors, ...(result?.fieldErrors ?? {}) };
  const setD = (patch: Partial<BugDraft>) => patchSession((s) => ({ draft: { ...s.draft!, ...patch } }));
  const setJ = (patch: Partial<typeof j>) => patchSession((s) => ({ jira: { ...s.jira, ...patch } }));
  const createdKey = result?.issueKey;
  const shotCount = session.screenshots?.length ?? 0;
  const boardPlaceholder = !projectKey || !issueTypeId ? 'Choose a project first' : 'Loading options…';
  const aiHint = (f: 'priority') => {
    const ai = session.aiDraft?.[f];
    return ai && ai !== d[f] && d[f] ? `AI suggested “${ai}”` : undefined;
  };
  const clearFieldError = (keys: string[]) => {
    setLocalErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !keys.includes(k))));
    patchSession((s) => ({ submitResult: s.submitResult && withoutFieldErrors(s.submitResult, keys) }));
  };

  function validateLocal(): boolean {
    const r = BugDraftSchema.safeParse({
      ...d,
      stepsToReproduce: d!.stepsToReproduce.filter((s) => s.trim()),
    });
    const errs: Record<string, string> = {};
    const friendly: Record<string, string> = {
      summary: 'Summary must be 10–180 characters',
      stepsToReproduce: 'Add at least one step',
      expectedResult: 'Required',
      actualResult: 'Required',
    };
    if (!r.success)
      for (const i of r.error.issues) errs[String(i.path[0])] = friendly[String(i.path[0])] ?? i.message;
    if (!projectKey) errs.project = 'Choose a project';
    else if (!metaReady) errs.priority = "Wait for this board's options to load";
    else if (priorityOptions.length && !priorityOptions.includes(d!.priority))
      errs.priority = 'Choose a priority';
    if (!issueTypeId) errs.issuetype = 'Choose an issue type';
    for (const f of extras) {
      const v = j.customFields[f.fieldId];
      if (v === undefined || v === '' || (Array.isArray(v) && !v.length))
        errs[f.fieldId] = `${f.name} is required`;
    }
    setLocalErrors(errs);
    const ok = Object.keys(errs).length === 0;
    // WCAG 3.3.1: move focus to an error summary that links to each field.
    if (!ok) setTimeout(() => summaryRef.current?.focus(), 0);
    return ok;
  }

  async function submit(onlyStep?: SubmitStepName) {
    if (!session || !d) return;
    if (!createdKey && !validateLocal()) return;
    setBusy(true);
    setJiraErr('');
    try {
      const submissionId = session.submissionId ?? crypto.randomUUID();
      if (!session.submissionId) patchSession({ submissionId });
      const shots = session.screenshots ?? [];
      const flat = await flattenAll(shots, flatten);
      const attachments: Attachment[] = flat.map((png, i) => ({
        fileName: screenshotFileName(shots[i]!.capturedAt, i, shots.length),
        mimeType: 'image/png',
        base64: dataUrlToBase64(png),
      }));
      const rec = session.recording;
      if (rec)
        attachments.push({
          fileName: rec.fileName,
          mimeType: rec.mimeType,
          blobKey: rec.blobKey,
          size: rec.size,
          ...(await videoSize(rec.blobKey).catch(() => undefined)),
        });
      const draft: BugDraft = { ...d, stepsToReproduce: d.stepsToReproduce.filter((s) => s.trim()) };
      // logs.html: console, network and actions timeline (skipped on a retry once it was uploaded).
      if (session.attachLogs !== false) {
        const html = await buildLogsHtml(session, draft, flat).catch(() => '');
        if (html)
          attachments.push({ fileName: 'logs.html', mimeType: 'text/html', base64: textToBase64(html) });
      }
      const r = await startSubmit(
        {
          submissionId,
          projectKey,
          issueTypeId,
          draft,
          profileId: profile.id,
          assignee: j.assignee ?? null,
          stories: storiesOf(j),
          linkTypeName: j.linkTypeName || 'Relates',
          linkDirection: j.linkDirection ?? 'outward',
          customFields: j.customFields,
          attachments,
          pageContext: session.pageContext,
          testerName: tester,
          previous: session.submitResult,
          onlyStep,
        },
        (p) => patchSession({ submitResult: p }),
      );
      patchSession({ submitResult: r });
      const allOk = r.issueKey && (['attach', 'link'] as const).every((s) => r.steps[s].status !== 'failed');
      if (allOk) await finish(r);
    } catch (e) {
      jiraFail(e);
    } finally {
      setBusy(false);
    }
  }

  async function finish(r: SubmitResult) {
    if (!session || !r.issueKey) return;
    await send('METRICS_RECORD', {
      event: {
        ts: new Date().toISOString(),
        durationMs: Date.now() - session.openedAt,
        editedFields: countEditedFields(
          session.aiDraft as Record<string, unknown> | undefined,
          session.draft as Record<string, unknown>,
        ),
        issueKey: r.issueKey,
        aiUsed: !!session.aiDraft,
      },
    }).catch(() => undefined);
    void refreshRecent();
    patchSession({ stage: 'success' });
  }

  const errorEntries = Object.entries(errors);
  const focusField = (key: string) => {
    const el =
      document.querySelector<HTMLElement>(`[data-field="${key}"] :is(input,textarea,select,button)`) ??
      document.querySelector<HTMLElement>('[aria-invalid="true"]');
    el?.focus();
  };
  const busyStep =
    result &&
    (Object.keys(result.steps) as SubmitStepName[]).find((s) => result.steps[s].status === 'running');

  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="btn btn-ghost btn-sm -ml-2"
          disabled={!!createdKey}
          onClick={() => patchSession({ stage: 'capture' })}
        >
          <Icon name="back" /> Screenshot
        </button>
        {session.aiDraft ? (
          <span className="chip">
            <Icon name="sparkles" className="h-3 w-3" />
            AI confidence: <strong className="font-semibold">{d.confidence}</strong>
          </span>
        ) : (
          <span className="chip">Manual entry</span>
        )}
      </div>

      {errorEntries.length > 0 && !createdKey && (
        <div
          ref={summaryRef}
          tabIndex={-1}
          role="alert"
          aria-labelledby="err-summary-title"
          className="banner banner-danger focus:outline-none focus-visible:outline focus-visible:outline-2"
        >
          <Icon name="error" />
          <div className="flex-1">
            <p id="err-summary-title" className="font-semibold">
              Fix {errorEntries.length} {errorEntries.length === 1 ? 'field' : 'fields'} before creating the
              issue
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {errorEntries.map(([k, v]) => (
                <li key={k}>
                  <button
                    type="button"
                    className="text-left underline underline-offset-2"
                    onClick={() => focusField(k)}
                  >
                    {FIELD_LABEL[k] ?? metaById.get(k)?.name ?? k}: {v}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {d.assumptions.length > 0 && (
        <Banner tone="warn" title="Check what the AI assumed">
          <ul className="list-disc space-y-0.5 pl-4">
            {d.assumptions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </Banner>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:items-start">
        <div className="min-w-0 space-y-3">
          <Section title="Bug details">
            <div data-field="summary">
              <TextField
                label="Summary"
                required
                value={d.summary}
                maxLength={180}
                onChange={(v) => setD({ summary: v })}
                error={errors.summary}
                hint={`${d.summary.length} of 180 characters`}
              />
            </div>
            <div data-field="issueDescription">
              <TextArea
                label="Issue description"
                rows={5}
                value={d.issueDescription ?? ''}
                onChange={(v) => setD({ issueDescription: v })}
                error={errors.issueDescription}
                hint="What happens, in which situation, and the impact. It opens the Jira description."
              />
            </div>
          </Section>

          <Section title="Reproduce">
            <ListEditor
              label="Preconditions"
              items={d.preconditions}
              onChange={(v) => setD({ preconditions: v })}
              addLabel="Add precondition"
            />
            <div data-field="stepsToReproduce">
              <ListEditor
                label="Steps to reproduce"
                required
                numbered
                items={d.stepsToReproduce}
                onChange={(v) => setD({ stepsToReproduce: v })}
                error={errors.stepsToReproduce}
                addLabel="Add step"
              />
              <CopyStepsButton steps={d.stepsToReproduce} preconditions={d.preconditions} />
            </div>
            <div data-field="expectedResult">
              <TextArea
                label="Expected result"
                required
                value={d.expectedResult}
                onChange={(v) => setD({ expectedResult: v })}
                error={errors.expectedResult}
              />
            </div>
            <div data-field="actualResult">
              <TextArea
                label="Actual result"
                required
                value={d.actualResult}
                onChange={(v) => setD({ actualResult: v })}
                error={errors.actualResult}
              />
            </div>
          </Section>

          <Section title="Environment & extras">
            <div data-field="environment">
              <TextArea
                label="Environment"
                rows={4}
                value={d.environment}
                onChange={(v) => setD({ environment: v })}
                error={errors.environment}
              />
            </div>
            <ListEditor
              label="Test data"
              items={d.testData}
              onChange={(v) => setD({ testData: v })}
              addLabel="Add test data"
            />
            <TextArea
              label="Additional notes"
              value={d.additionalNotes}
              onChange={(v) => setD({ additionalNotes: v })}
            />
            <TextField
              label="Labels"
              value={d.labels.join(', ')}
              onChange={(v) =>
                setD({
                  labels: v
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              hint={`Comma-separated.${profile.jiraDefaults.labels.length ? ` The profile also adds: ${profile.jiraDefaults.labels.join(', ')}.` : ''}`}
            />
            <div>
              <p className="label">Attachments</p>
              <ul className="space-y-1 text-[13px]">
                <li className="flex items-center gap-2">
                  <Icon name="image" className="h-4 w-4 text-fg-muted" />
                  {shotCount === 0
                    ? 'No screenshot'
                    : shotCount === 1
                      ? 'Annotated screenshot (PNG)'
                      : `${shotCount} annotated screenshots (PNG)`}
                </li>
                {session.recording && (
                  <li className="flex items-center gap-2">
                    <Icon name="video" className="h-4 w-4 text-fg-muted" />
                    Screen recording · {formatDuration(session.recording.durationMs)} ·{' '}
                    {formatBytes(session.recording.size)}
                  </li>
                )}
                {!!session.pageContext?.consoleErrors.length && (
                  <li className="flex items-center gap-2">
                    <Icon name="file" className="h-4 w-4 text-fg-muted" />
                    console.txt
                  </li>
                )}
                {!!session.pageContext?.failedRequests.length && (
                  <li className="flex items-center gap-2">
                    <Icon name="file" className="h-4 w-4 text-fg-muted" />
                    network.txt
                  </li>
                )}
              </ul>
            </div>
            <LogsAttachment session={session} draft={d} />
          </Section>
        </div>
        <div className="min-w-0 space-y-3 md:sticky md:top-28">
          <Section title="Jira" id="jira-h">
            {!settings?.jira.siteUrl && <Banner tone="warn" title="Set up Jira in Settings first." />}
            {jiraErr && <Banner tone="danger" live="assertive" title={jiraErr} />}
            <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
              <div data-field="project">
                <SelectField
                  label="Project"
                  required
                  value={projectKey}
                  placeholder="Select…"
                  options={(projects.some((p) => p.key === projectKey) || !projectKey
                    ? projects
                    : [{ id: '', key: projectKey, name: projectKey }, ...projects]
                  ).map((p) => ({
                    value: p.key,
                    label: `${p.key} — ${p.name}`,
                  }))}
                  onChange={(v) =>
                    setJ({
                      projectKey: v,
                      issueTypeId: '',
                      assignee: undefined,
                      story: undefined,
                      stories: [],
                      customFields: {},
                    })
                  }
                  error={errors.project}
                />
              </div>
              <div data-field="issuetype">
                <SelectField
                  label="Issue type"
                  required
                  value={issueTypeId}
                  placeholder="Select…"
                  options={types.map((t) => ({ value: t.id, label: t.name }))}
                  onChange={(v) => setJ({ issueTypeId: v, customFields: {} })}
                  error={errors.issuetype}
                />
              </div>
              {(!metaReady || priorityOptions.length > 0) && (
                <div data-field="priority">
                  <SelectField
                    label="Priority"
                    value={metaReady && priorityOptions.length ? d.priority : ''}
                    options={(metaReady ? priorityOptions : []).map((v) => ({ value: v, label: v }))}
                    placeholder={
                      !metaReady
                        ? boardPlaceholder
                        : priorityOptions.length
                          ? undefined
                          : 'Not used on this board'
                    }
                    disabled={!metaReady || !priorityOptions.length}
                    onChange={(v) => {
                      setD({ priority: v });
                      clearFieldError(['priority']);
                    }}
                    error={errors.priority}
                    hint={metaReady && priorityOptions.length ? aiHint('priority') : undefined}
                  />
                </div>
              )}
            </div>

            {extras.map((f) => (
              <div key={f.fieldId} data-field={f.fieldId}>
                <CustomField
                  meta={f}
                  value={j.customFields[f.fieldId]}
                  error={errors[f.fieldId]}
                  onChange={(v) => setJ({ customFields: { ...j.customFields, [f.fieldId]: v } })}
                />
              </div>
            ))}

            <AssigneePicker
              projectKey={projectKey}
              value={j.assignee}
              recent={recent.assignees}
              onChange={(u) => setJ({ assignee: u })}
            />
            <StoryPicker
              projectKey={projectKey}
              value={storiesOf(j)}
              recent={recent.stories}
              onChange={(st) => setJ({ stories: st, story: undefined })}
              hint={
                d.suggestedStoryKeywords.length && !storiesOf(j).length
                  ? `You can link several stories. AI keywords: ${d.suggestedStoryKeywords.join(', ')}`
                  : undefined
              }
            />
            <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
              <SelectField
                label="Link type"
                value={j.linkTypeName ?? ''}
                options={(linkTypes.length
                  ? linkTypes
                  : [{ id: '', name: j.linkTypeName || 'Relates', inward: '', outward: '' }]
                ).map((t) => ({ value: t.name, label: t.name }))}
                onChange={(v) => setJ({ linkTypeName: v })}
              />
              <SelectField
                label="Direction"
                value={j.linkDirection ?? 'outward'}
                options={(() => {
                  const lt = linkTypes.find((t) => t.name === j.linkTypeName);
                  return [
                    { value: 'outward' as const, label: `Bug ${lt?.outward ?? 'relates to'} stories` },
                    { value: 'inward' as const, label: `Bug ${lt?.inward ?? 'relates to'} stories` },
                  ];
                })()}
                onChange={(v) => setJ({ linkDirection: v })}
              />
            </div>
          </Section>

          {result && (
            <Section title="Progress">
              <ol className="space-y-2" aria-label="Create progress" aria-live="polite">
                {(Object.keys(STEP_LABEL) as SubmitStepName[]).map((s) => {
                  const st = result.steps[s];
                  const tone =
                    st.status === 'failed'
                      ? 'text-danger'
                      : st.status === 'ok'
                        ? 'text-success'
                        : 'text-fg-muted';
                  return (
                    <li key={s} className="flex items-start justify-between gap-2 text-[13px]">
                      <span className="flex items-start gap-2">
                        <span className={`mt-0.5 ${tone}`}>
                          {st.status === 'running' ? (
                            <Spinner />
                          ) : (
                            <Icon name={STATUS_ICON[st.status] ?? 'info'} />
                          )}
                        </span>
                        <span>
                          <span className="font-medium">{STEP_LABEL[s]}</span>
                          {s === 'create' && result.issueKey ? ` — ${result.issueKey}` : ''}
                          <span className={`ml-1 text-xs ${tone}`}>({STATUS_TEXT[st.status]})</span>
                          {st.message && (
                            <span className="mt-0.5 block text-xs text-fg-muted">{st.message}</span>
                          )}
                        </span>
                      </span>
                      {result.issueKey && (s === 'attach' || s === 'link') && st.status === 'failed' && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busy}
                          onClick={() => void submit(s)}
                        >
                          <Icon name="refresh" /> Retry
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
            </Section>
          )}
        </div>
      </div>

      <div className="action-bar">
        {createdKey ? (
          <button type="button" className="btn btn-primary flex-1" onClick={() => void finish(result!)}>
            Continue with {createdKey}
          </button>
        ) : (
          <button type="submit" className="btn btn-primary flex-1" disabled={busy || !settings?.jira.siteUrl}>
            {busy ? <Spinner /> : <Icon name="jira" />}
            {busy ? (busyStep === 'attach' ? 'Uploading attachments…' : 'Creating…') : 'Create in Jira'}
          </button>
        )}
      </div>
    </form>
  );
}

function CustomField({
  meta,
  value,
  error,
  onChange,
}: {
  meta: FieldMeta;
  value: unknown;
  error?: string;
  onChange: (v: unknown) => void;
}) {
  const label = meta.name;
  if (meta.allowedValues?.length) {
    const multi = meta.schema.type === 'array';
    const opts = meta.allowedValues.map((a) => ({
      value: a.value ?? a.name ?? a.id ?? '',
      label: a.value ?? a.name ?? a.id ?? '',
    }));
    if (multi)
      return (
        <fieldset>
          <legend className="label">
            {label}
            <span className="req">(required)</span>
          </legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {opts.map((o) => {
              const arr = Array.isArray(value) ? (value as string[]) : [];
              return (
                <label key={o.value} className="flex min-h-[24px] items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="check"
                    checked={arr.includes(o.value)}
                    onChange={(e) =>
                      onChange(e.target.checked ? [...arr, o.value] : arr.filter((x) => x !== o.value))
                    }
                  />
                  {o.label}
                </label>
              );
            })}
          </div>
          {error && (
            <p className="err mt-1">
              <Icon name="error" className="mt-px h-3.5 w-3.5" />
              {error}
            </p>
          )}
        </fieldset>
      );
    return (
      <SelectField
        label={label}
        required
        value={String(value ?? '')}
        placeholder="Select…"
        options={opts}
        onChange={onChange}
        error={error}
      />
    );
  }
  if (meta.schema.type === 'date')
    return (
      <TextField
        label={label}
        required
        type="date"
        value={String(value ?? '')}
        onChange={onChange}
        error={error}
      />
    );
  if (meta.schema.type === 'number')
    return (
      <TextField
        label={label}
        required
        type="number"
        inputMode="decimal"
        value={String(value ?? '')}
        onChange={onChange}
        error={error}
      />
    );
  return (
    <TextField
      label={label}
      required
      value={String(value ?? '')}
      onChange={onChange}
      error={error}
      hint={meta.schema.type === 'array' ? 'Comma-separated' : undefined}
    />
  );
}

/** FR-23: copy the steps (with preconditions) as plain text for any tracker. */
function CopyStepsButton({ steps, preconditions }: { steps: string[]; preconditions: string[] }) {
  const [done, setDone] = useState(false);
  const list = steps.filter((x) => x.trim());
  if (!list.length) return null;
  const text = [
    ...(preconditions.filter((x) => x.trim()).length
      ? ['Preconditions:', ...preconditions.filter((x) => x.trim()).map((p) => `- ${p}`), '']
      : []),
    'Steps to reproduce:',
    ...list.map((x, i) => `${i + 1}. ${x}`),
  ].join('\n');
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm mt-1"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        })
      }
    >
      <Icon name={done ? 'check' : 'copy'} /> {done ? 'Copied' : 'Copy steps'}
      <span className="sr-only" role="status">
        {done ? 'Steps copied' : ''}
      </span>
    </button>
  );
}
