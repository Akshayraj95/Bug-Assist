// Issues: the bugs filed with R.Bug Assist (found by their label in Jira). Open one to read it and its comments,
// add a comment with evidence (a capture of the current tab or files), and move it to any status (evidence optional).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { errorMessage, send } from '../bridge';
import { Banner } from '../components/Banner';
import { Icon, Spinner } from '../components/Icon';
import { Segmented } from '../components/Segmented';
import { SelectButton } from '../components/Fields';
import { ago } from '../steps/StepsCard';
import { formatBytes } from '../recording/format';
import { dataUrlToBase64 } from '@/shared/util';
import type { Attachment, IssueDetail, IssueRow, IssueTransition } from '@/shared/types';

type Scope = 'mine' | 'all';
type StatusFilter = 'open' | 'all';

function since(iso: string): string {
  if (!iso) return '';
  const ms = Date.now() - Date.parse(iso);
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return days < 30 ? `${days}d ago` : new Date(iso).toLocaleDateString();
  return `${ago(ms)} ago`;
}

const dot = (category: string) =>
  category === 'done' ? 'bg-success' : category === 'indeterminate' ? 'bg-[#3B82F6]' : 'bg-line-strong';

/**
 * Status button with a menu of the statuses this bug can move to (its Jira workflow transitions). Any status —
 * Done included — is applied straight away; evidence is optional and can be added from the comment box.
 */
function StatusMenu({
  issueKey,
  status,
  category,
  onChanged,
}: {
  issueKey: string;
  status: string;
  category: string;
  onChanged: (status: string, category: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<IssueTransition[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const menuId = `status-menu-${issueKey}`;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  async function toggle() {
    const next = !open;
    setOpen(next);
    setErr('');
    if (next && items === null) {
      try {
        // Leave out the status the bug is already in.
        setItems((await send('ISSUE_TRANSITIONS', { key: issueKey })).filter((t) => t.to !== status));
      } catch (e) {
        setErr(errorMessage(e));
        setItems([]);
      }
    }
    if (next) setTimeout(() => ref.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus(), 50);
  }

  async function choose(t: IssueTransition) {
    setBusy(true);
    setErr('');
    try {
      const r = await send('ISSUE_TRANSITION', { key: issueKey, transitionId: t.id });
      setOpen(false);
      setItems(null); // the next statuses depend on the new one
      onChanged(r.status, r.statusCategory);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setOpen(false);
      ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const all = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? [])];
      const i = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
      e.preventDefault();
    }
  };

  return (
    <div ref={ref} className="relative shrink-0" onKeyDown={onKey}>
      <button
        type="button"
        className={`chip gap-1.5 hover:border-line-strong ${category === 'done' ? 'border-success-line bg-success-soft text-success' : category === 'indeterminate' ? 'border-info-line bg-info-soft text-info' : 'text-fg'}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Status: ${status || 'Unknown'}. Change status of ${issueKey}`}
        onClick={() => void toggle()}
        disabled={busy}
      >
        {busy ? (
          <Spinner className="h-3 w-3" />
        ) : (
          <span className={`h-2 w-2 rounded-full ${dot(category)}`} aria-hidden />
        )}
        {status || 'Unknown'}
        <Icon name="down" className="h-3 w-3" />
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={`Move ${issueKey} to`}
          className="absolute right-0 z-30 mt-1 w-56 overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-pop"
        >
          <p className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
            Move to
          </p>
          {items === null ? (
            <p className="flex items-center gap-2 px-3 py-2 text-[13px] text-fg-muted">
              <Spinner /> Loading…
            </p>
          ) : items.length === 0 ? (
            <p className="px-3 py-2 text-[13px] text-fg-muted">{err || 'No other status is available.'}</p>
          ) : (
            items.map((t) => (
              <button
                key={t.id}
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-ink hover:text-on-ink focus:bg-ink focus:text-on-ink focus:outline-none"
                onClick={() => void choose(t)}
              >
                <span className={`h-2 w-2 shrink-0 rounded-full ${dot(t.toCategory)}`} aria-hidden />
                <span className="min-w-0 flex-1 truncate">{t.to}</span>
                {t.name !== t.to && <span className="truncate text-xs opacity-70">{t.name}</span>}
              </button>
            ))
          )}
          {err && items !== null && items.length > 0 && (
            <p className="px-3 py-1.5 text-xs text-danger">{err}</p>
          )}
        </div>
      )}
    </div>
  );
}

export default function Issues() {
  const { settings, secrets, openSettings } = useStore();
  const [selected, setSelected] = useState<{ key: string; moveTo?: string } | null>(null);
  const connected =
    settings?.jira.authMode === 'oauth'
      ? !!settings.jira.cloudId && !!secrets?.hasJiraOAuth
      : !!settings?.jira.siteUrl && !!secrets?.hasJiraToken;

  if (!connected)
    return (
      <Banner
        tone="info"
        title="Connect Jira to see your bugs"
        actions={
          <button className="btn btn-secondary btn-sm" onClick={() => openSettings('general')}>
            Open Connectors
          </button>
        }
      >
        The Issues tab lists the bugs filed with R.Bug Assist, with their comments.
      </Banner>
    );
  return selected ? (
    <IssueView
      key={selected.key}
      issueKey={selected.key}
      moveTo={selected.moveTo}
      onBack={() => setSelected(null)}
    />
  ) : (
    <IssueList onOpen={(key, moveTo) => setSelected({ key, moveTo })} />
  );
}

function IssueList({ onOpen }: { onOpen: (key: string, moveTo?: string) => void }) {
  const [scope, setScope] = useState<Scope>('mine');
  const [status, setStatus] = useState<StatusFilter>('open');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<IssueRow[] | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      setRows((await send('ISSUES_LIST', { scope, status, ...(query ? { query } : {}) })).issues);
    } catch (e) {
      setErr(errorMessage(e));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [scope, status, query]);

  useEffect(() => {
    void load();
  }, [load]);
  // Search after a short pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 400);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <section className="card space-y-3 p-3" aria-labelledby="issues-h">
      <h2 id="issues-h" className="sr-only">
        Bugs filed with R.Bug Assist
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          size="sm"
          label="Whose bugs"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'mine', label: 'Mine' },
            { value: 'all', label: 'Team' },
          ]}
        />
        <Segmented
          size="sm"
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'all', label: 'All' },
          ]}
        />
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm ml-auto"
          onClick={() => void load()}
          aria-label="Refresh"
          title="Refresh"
          disabled={loading}
        >
          {loading ? <Spinner /> : <Icon name="refresh" />}
        </button>
      </div>
      <label className="search">
        <Icon name="search" className="h-4 w-4 text-fg-muted" />
        <span className="sr-only">Search bugs</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by key or text…"
        />
      </label>
      {err && <Banner tone="danger" title={err} />}
      {rows === null ? (
        <p className="py-6 text-center text-[13px] text-fg-muted" role="status">
          Loading bugs…
        </p>
      ) : rows.length === 0 && !err ? (
        <p className="py-6 text-center text-[13px] text-fg-muted">
          {query
            ? 'No bugs match.'
            : status === 'open'
              ? `No open bugs${scope === 'mine' ? ' filed by you' : ''} yet.`
              : 'No bugs filed with R.Bug Assist yet.'}
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line" aria-label="Bugs">
          {rows.map((r) => (
            <li key={r.key} className="relative first:rounded-t-lg last:rounded-b-lg">
              <div className="absolute right-3 top-2">
                <StatusMenu
                  issueKey={r.key}
                  status={r.status}
                  category={r.statusCategory}
                  onChanged={(st, cat) =>
                    setRows((all) =>
                      (all ?? [])
                        .map((x) => (x.key === r.key ? { ...x, status: st, statusCategory: cat } : x))
                        .filter((x) => status === 'all' || x.statusCategory !== 'done'),
                    )
                  }
                />
              </div>
              <button
                type="button"
                className="flex w-full flex-col gap-1 rounded-[inherit] px-3 py-2.5 text-left hover:bg-surface-2"
                onClick={() => onOpen(r.key)}
              >
                <span className="flex w-full items-center gap-2 pr-32">
                  <span className="font-mono text-xs font-semibold">{r.key}</span>
                </span>
                <span className="line-clamp-2 text-[13px] font-medium">{r.summary}</span>
                <span className="text-xs text-fg-muted">
                  {[r.priority, r.assignee ? `→ ${r.assignee}` : 'Unassigned', since(r.created)]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface Evidence {
  id: string;
  fileName: string;
  mimeType: string;
  dataUrl: string;
  size: number;
}

const readFile = (f: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(f);
  });

function IssueView({ issueKey, moveTo, onBack }: { issueKey: string; moveTo?: string; onBack: () => void }) {
  const { tabId, windowId } = useStore();
  const [issue, setIssue] = useState<IssueDetail | null>(null);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [transitionId, setTransitionId] = useState(moveTo ?? '');
  const [busy, setBusy] = useState<'' | 'post' | 'capture'>('');
  const [result, setResult] = useState<{ tone: 'success' | 'warn' | 'danger'; text: string } | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setErr('');
    try {
      setIssue(await send('ISSUE_GET', { key: issueKey }));
    } catch (e) {
      setErr(errorMessage(e));
    }
  }, [issueKey]);
  useEffect(() => {
    void load();
  }, [load]);

  const target = useMemo(() => issue?.transitions.find((t) => t.id === transitionId), [issue, transitionId]);
  // A preselected status that isn't available (any more) falls back to "keep the status".
  useEffect(() => {
    if (issue && transitionId && !issue.transitions.some((t) => t.id === transitionId)) setTransitionId('');
  }, [issue, transitionId]);

  async function capture() {
    if (tabId === null) return;
    setBusy('capture');
    setResult(null);
    try {
      const r = await send('CAPTURE_TAB', { tabId, ...(windowId !== null ? { windowId } : {}) });
      const size = Math.round((dataUrlToBase64(r.pngDataUrl).length * 3) / 4);
      setEvidence((e) => [
        ...e,
        {
          id: crypto.randomUUID(),
          fileName: 'screenshot.png',
          mimeType: 'image/png',
          dataUrl: r.pngDataUrl,
          size,
        },
      ]);
    } catch (e) {
      setResult({ tone: 'danger', text: errorMessage(e) });
    } finally {
      setBusy('');
    }
  }

  async function addFiles(list: FileList | null) {
    if (!list) return;
    const next: Evidence[] = [];
    for (const f of [...list].slice(0, 10 - evidence.length)) {
      if (f.size > 10 * 1024 * 1024) {
        setResult({ tone: 'warn', text: `${f.name} is larger than 10 MB and was skipped.` });
        continue;
      }
      next.push({
        id: crypto.randomUUID(),
        fileName: f.name,
        mimeType: f.type || 'application/octet-stream',
        dataUrl: await readFile(f),
        size: f.size,
      });
    }
    setEvidence((e) => [...e, ...next]);
    if (next.length) setResult(null);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function submit() {
    if (!issue) return;
    if (!target && !text.trim() && !evidence.length) {
      setResult({ tone: 'warn', text: 'Write a comment, add evidence or choose a status first.' });
      return;
    }
    setBusy('post');
    setResult(null);
    try {
      if (target && !text.trim() && !evidence.length) {
        // Status change only.
        const r = await send('ISSUE_TRANSITION', { key: issue.key, transitionId: target.id });
        setResult({ tone: 'success', text: `${issue.key} moved to ${r.status}.` });
      } else {
        const files: Attachment[] = evidence.map((e) => ({
          fileName: e.fileName,
          mimeType: e.mimeType,
          base64: dataUrlToBase64(e.dataUrl),
        }));
        const r = await send('ISSUE_COMMENT', {
          key: issue.key,
          text,
          files,
          ...(target ? { transitionId: target.id } : {}),
        });
        if (r.commented) {
          setText('');
          setEvidence([]);
        }
        const done = target
          ? r.transitioned
            ? `Comment added and ${issue.key} moved to ${r.transitioned}.`
            : `Comment added, but ${issue.key} wasn't moved.`
          : 'Comment added.';
        setResult({
          tone: r.errors.length ? (r.commented ? 'warn' : 'danger') : 'success',
          text: r.errors.length ? `${r.commented ? done + ' ' : ''}${r.errors.join(' ')}` : done,
        });
      }
      setTransitionId('');
      await load();
    } catch (e) {
      setResult({ tone: 'danger', text: errorMessage(e) });
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="space-y-3">
      <button type="button" className="btn btn-ghost btn-sm -ml-1" onClick={onBack}>
        <Icon name="back" /> All bugs
      </button>
      {err && <Banner tone="danger" title={err} />}
      {!issue ? (
        !err && (
          <p className="text-[13px] text-fg-muted" role="status">
            Loading {issueKey}…
          </p>
        )
      ) : (
        <>
          <section className="card space-y-3" aria-labelledby="issue-h">
            <div className="flex items-center gap-2">
              <a href={issue.url} target="_blank" rel="noreferrer" className="font-mono text-sm font-bold">
                {issue.key} <Icon name="external" className="inline h-3.5 w-3.5" />
                <span className="sr-only">(opens in Jira)</span>
              </a>
              <span className="ml-auto" />
              <StatusMenu
                key={`${issue.status}-${issue.updated ?? ''}`}
                issueKey={issue.key}
                status={issue.status}
                category={issue.statusCategory}
                onChanged={(st) => {
                  setResult({ tone: 'success', text: `${issue.key} moved to ${st}.` });
                  void load();
                }}
              />
            </div>
            <h2 id="issue-h" className="text-[15px] font-semibold leading-snug">
              {issue.summary}
            </h2>
            <dl className="grid grid-cols-[88px_1fr] gap-x-3 gap-y-1 text-[13px]">
              {(
                [
                  ['Type', issue.issueType],
                  ['Priority', issue.priority],
                  ['Assignee', issue.assignee ?? 'Unassigned'],
                  ['Reporter', issue.reporter],
                  ['Created', issue.created ? new Date(issue.created).toLocaleString() : ''],
                ] as [string, string | undefined][]
              )
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-fg-muted">{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
            </dl>
            {issue.description && (
              <details className="group rounded-lg border border-line">
                <summary className="flex cursor-pointer items-center justify-between px-3 py-2 text-[13px] font-medium">
                  Description
                  <Icon name="down" className="h-4 w-4 transition-transform group-open:rotate-180" />
                </summary>
                <p className="whitespace-pre-wrap break-words border-t border-line px-3 py-2 text-[13px]">
                  {issue.description}
                </p>
              </details>
            )}
            {!!issue.attachments.length && (
              <div>
                <p className="label">Attachments ({issue.attachments.length})</p>
                <ul className="space-y-1 text-[13px]">
                  {issue.attachments.map((a) => (
                    <li key={a.id} className="flex items-center gap-2">
                      <Icon
                        name={
                          a.mimeType.startsWith('image/')
                            ? 'image'
                            : a.mimeType.startsWith('video/')
                              ? 'video'
                              : 'file'
                        }
                        className="h-4 w-4 shrink-0 text-fg-muted"
                      />
                      <span className="min-w-0 truncate">{a.filename}</span>
                      <span className="shrink-0 text-xs text-fg-muted">{formatBytes(a.size)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section className="card space-y-3" aria-labelledby="comments-h">
            <h3 id="comments-h" className="section-title">
              Comments ({issue.comments.length})
            </h3>
            {issue.comments.length ? (
              <ol className="space-y-3">
                {issue.comments.map((c) => (
                  <li key={c.id} className="rounded-lg border border-line px-3 py-2.5">
                    <p className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-fg">{c.author}</span>
                      <span className="text-fg-muted">{since(c.created)}</span>
                    </p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-[13px]">{c.text || '—'}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-[13px] text-fg-muted">No comments yet.</p>
            )}

            <div className="space-y-2 border-t border-line pt-3">
              <label className="label" htmlFor="comment-text">
                Add a comment
              </label>
              <textarea
                ref={textRef}
                id="comment-text"
                className="input min-h-[84px]"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={'What did you check? e.g. "Retested on SIT build 1.4.2 — fixed."'}
              />
              <div>
                <p className="label mb-1">Evidence</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void capture()}
                    disabled={!!busy}
                  >
                    {busy === 'capture' ? <Spinner /> : <Icon name="camera" />} Capture this tab
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => fileRef.current?.click()}
                    disabled={!!busy || evidence.length >= 10}
                  >
                    <Icon name="plus" /> Add files
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    className="sr-only"
                    tabIndex={-1}
                    aria-label="Evidence files"
                    onChange={(e) => void addFiles(e.target.files)}
                  />
                </div>
                {!!evidence.length && (
                  <ul className="mt-2 grid grid-cols-2 gap-2" aria-label="Evidence to attach">
                    {evidence.map((e) => (
                      <li
                        key={e.id}
                        className="relative overflow-hidden rounded-lg border border-line bg-surface-2"
                      >
                        {e.mimeType.startsWith('image/') ? (
                          <img
                            src={e.dataUrl}
                            alt={e.fileName}
                            className="h-20 w-full object-cover object-top"
                          />
                        ) : (
                          <div className="flex h-20 items-center justify-center">
                            <Icon
                              name={e.mimeType.startsWith('video/') ? 'video' : 'file'}
                              className="h-6 w-6 text-fg-muted"
                            />
                          </div>
                        )}
                        <p className="truncate px-2 py-1 text-[11px]">
                          {e.fileName} · {formatBytes(e.size)}
                        </p>
                        <button
                          type="button"
                          className="btn btn-secondary btn-icon btn-sm absolute right-1 top-1 h-7 min-h-0 w-7"
                          onClick={() => setEvidence((x) => x.filter((y) => y.id !== e.id))}
                          aria-label={`Remove ${e.fileName}`}
                        >
                          <Icon name="x" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="hint mt-1">
                  Screenshots and videos appear inside the comment in Jira; other files are attached and
                  linked.
                </p>
              </div>
              {result && <Banner tone={result.tone} live="polite" title={result.text} />}
              <div className="grid grid-cols-1 gap-2 pt-1 min-[380px]:grid-cols-[1fr_auto] min-[380px]:items-end">
                <label className="block">
                  <span className="label">Status after posting</span>
                  <select
                    className="input"
                    value={transitionId}
                    onChange={(e) => {
                      setTransitionId(e.target.value);
                      setResult(null);
                    }}
                  >
                    <SelectButton />
                    <option value="">Keep “{issue.status}”</option>
                    {issue.transitions
                      .filter((t) => t.to !== issue.status)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          Move to {t.to}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void submit()}
                  disabled={!!busy}
                >
                  {busy === 'post' ? <Spinner /> : <Icon name={target ? 'check' : 'text'} />}
                  {target
                    ? text.trim() || evidence.length
                      ? `Post & move to ${target.to}`
                      : `Move to ${target.to}`
                    : 'Post comment'}
                </button>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
