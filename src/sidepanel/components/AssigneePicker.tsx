// FR-21: assignee type-ahead over assignable users; last 5 remembered; Unassigned option.
import { useCallback } from 'react';
import type { JiraUser } from '@/shared/types';
import { send } from '../bridge';
import Combobox from './Combobox';

export default function AssigneePicker({
  projectKey,
  value,
  recent,
  onChange,
}: {
  projectKey: string;
  value: JiraUser | null | undefined;
  recent: JiraUser[];
  onChange: (u: JiraUser | null) => void;
}) {
  const search = useCallback(
    async (q: string) => (projectKey ? send('JIRA_SEARCH_USERS', { projectKey, query: q }) : []),
    [projectKey],
  );
  return (
    <Combobox<JiraUser>
      label="Assignee"
      value={value ?? null}
      getKey={(u) => u.accountId}
      getLabel={(u) => u.displayName}
      search={search}
      onSelect={onChange}
      initialItems={recent}
      extraOptions={[{ label: 'Unassigned', onSelect: () => onChange(null) }]}
      placeholder={value === null ? 'Unassigned — type a name to search' : 'Type a name…'}
      disabled={!projectKey}
    />
  );
}
