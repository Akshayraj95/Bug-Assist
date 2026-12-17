// JQL builders + escaping (PRD: JQL). Pure — unit tested.
const RESERVED = /[+\-&|!(){}[\]^~*?:]/g;

/** Escape for use inside a JQL double-quoted string. */
export function escapeJqlString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Strip JQL/Lucene reserved characters from free-text search terms, then escape. */
export function sanitizeTextTerm(s: string): string {
  return escapeJqlString(s.replace(RESERVED, ' ').replace(/\s+/g, ' ').trim());
}

export function projectClause(key: string): string {
  if (!/^[A-Z][A-Z0-9_]*$/i.test(key)) throw new Error(`Invalid project key: ${key}`);
  return `project = "${escapeJqlString(key)}"`;
}

export function storyDefaultJql(key: string): string {
  return `${projectClause(key)} AND issuetype = Story AND sprint in openSprints() ORDER BY updated DESC`;
}

export function storyRecentJql(key: string): string {
  return `${projectClause(key)} AND issuetype = Story AND statusCategory != Done ORDER BY updated DESC`;
}

export function storyTextJql(key: string, query: string): string {
  return `${projectClause(key)} AND issuetype = Story AND text ~ "${sanitizeTextTerm(query)}" ORDER BY updated DESC`;
}

const STOP = new Set(
  'a an the and or of to in on at for with is are was were be not after before when from by it this that'.split(
    ' ',
  ),
);

export function topKeywords(summary: string, n = 5): string[] {
  const words = summary
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(RESERVED, ' ')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !STOP.has(w));
  return [...new Set(words)].slice(0, n);
}

export function duplicateJql(key: string, summary: string): string | null {
  const kw = topKeywords(summary);
  if (!kw.length) return null;
  return `${projectClause(key)} AND issuetype = Bug AND statusCategory != Done AND summary ~ "${sanitizeTextTerm(kw.join(' '))}" ORDER BY created DESC`;
}
