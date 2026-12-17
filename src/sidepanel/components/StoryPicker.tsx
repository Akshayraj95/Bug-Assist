// FR-22 (extended): link the bug to one or more stories. Empty query = stories in open sprints;
// a key (e.g. NEJP-12) or words search. Selected stories show as removable chips.
import { useCallback, useId } from 'react';
import type { JiraIssue } from '@/shared/types';
import { send } from '../bridge';
import Combobox from './Combobox';
import { Icon } from './Icon';

export default function StoryPicker({
  projectKey,
  value,
  recent,
  onChange,
  hint,
}: {
  projectKey: string;
  value: JiraIssue[];
  recent: JiraIssue[];
  onChange: (s: JiraIssue[]) => void;
  hint?: string;
}) {
  const listId = useId();
  const selected = new Set(value.map((s) => s.key));
  const search = useCallback(
    async (q: string) => {
      if (!projectKey) return [];
      const r = await send('JIRA_SEARCH_STORIES', { projectKey, query: q || undefined });
      return r.filter((s) => !selected.has(s.key));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectKey, value],
  );
  return (
    <div className="space-y-1.5">
      <Combobox<JiraIssue>
        label="Link to stories"
        value={null}
        getKey={(s) => s.key}
        getLabel={(s) => `${s.key} — ${s.summary}`}
        renderItem={(s) => (
          <span>
            <span className="font-mono text-xs font-semibold">{s.key}</span> {s.summary}
            {s.status && <span className="ml-1 text-xs text-fg-muted">· {s.status}</span>}
          </span>
        )}
        search={search}
        onSelect={(s) => {
          if (s && !selected.has(s.key)) onChange([...value, s]);
        }}
        initialItems={recent.filter((s) => !selected.has(s.key))}
        placeholder={value.length ? 'Add another story…' : 'Open-sprint stories, or type a key / words…'}
        disabled={!projectKey}
        hint={hint ?? 'You can link several stories.'}
      />
      {value.length > 0 && (
        <ul
          id={listId}
          className="flex flex-wrap gap-1.5"
          aria-label={`${value.length} linked ${value.length === 1 ? 'story' : 'stories'}`}
        >
          {value.map((s) => (
            <li key={s.key} className="chip max-w-full !py-0.5 !pr-0.5">
              <span className="truncate" title={`${s.key} — ${s.summary}`}>
                <span className="font-mono font-semibold">{s.key}</span>
                <span className="hidden min-[400px]:inline"> — {s.summary}</span>
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-icon !min-h-[24px] !w-6 rounded-full"
                aria-label={`Remove ${s.key}`}
                onClick={() => onChange(value.filter((x) => x.key !== s.key))}
              >
                <Icon name="x" className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
