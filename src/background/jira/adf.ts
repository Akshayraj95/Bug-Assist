// BugDraft -> Atlassian Document Format (PRD: Description (ADF)). Pure — unit tested.
import type { BugDraft, PageContext } from '@/shared/types';
import { stripQueryValues } from '@/shared/util';

type Node = Record<string, unknown>;

const text = (t: string, marks?: Node[]): Node =>
  marks ? { type: 'text', text: t, marks } : { type: 'text', text: t };
const para = (t: string): Node =>
  t ? { type: 'paragraph', content: [text(t)] } : { type: 'paragraph', content: [] };
const heading = (t: string): Node => ({ type: 'heading', attrs: { level: 3 }, content: [text(t)] });
const listItem = (t: string): Node => ({ type: 'listItem', content: [para(t || ' ')] });
const ordered = (items: string[]): Node => ({
  type: 'orderedList',
  attrs: { order: 1 },
  content: items.map(listItem),
});
const bullets = (items: string[]): Node => ({ type: 'bulletList', content: items.map(listItem) });
const multiline = (t: string): Node[] =>
  t.split(/\n{2,}/).map((p) => ({
    type: 'paragraph',
    content: p
      .split('\n')
      .flatMap((line, i) => (i ? [{ type: 'hardBreak' }, text(line)] : line ? [text(line)] : [])),
  }));
const cell = (t: string, header = false): Node => ({
  type: header ? 'tableHeader' : 'tableCell',
  content: [para(t)],
});

export interface AdfOptions {
  sections: string[];
  attachmentNames: string[];
  pageContext?: PageContext;
  testerName?: string;
}

const issueNodes = (name: string, d: BugDraft): Node[] | null =>
  d.issueDescription?.trim() ? [heading(name), ...multiline(d.issueDescription.trim())] : null;
const isIssueSection = (name: string) => /^(issue|description|problem)/i.test(name.trim());

/** Which draft field a template section shows (null for sections the draft doesn't fill). */
export function sectionKind(name: string): string | null {
  const n = name.toLowerCase().trim();
  if (isIssueSection(n)) return 'issue';
  if (n.startsWith('precondition')) return 'preconditions';
  if (n.startsWith('step')) return 'steps';
  if (n.startsWith('expected')) return 'expected';
  if (n.startsWith('actual')) return 'actual';
  if (n.startsWith('environment')) return 'environment';
  if (n.startsWith('test data')) return 'testData';
  if (n.startsWith('additional') || n.startsWith('notes')) return 'notes';
  return null;
}

/** Sections every bug carries, in this order, even when a profile's template leaves some out. */
const CORE_SECTIONS: [string, string][] = [
  ['preconditions', 'Preconditions'],
  ['steps', 'Steps to Reproduce'],
  ['expected', 'Expected Result'],
  ['actual', 'Actual Result'],
  ['environment', 'Environment'],
  ['testData', 'Test Data'],
  ['notes', 'Additional Notes'],
];

export function sectionNodes(name: string, d: BugDraft): Node[] | null {
  const n = name.toLowerCase();
  if (isIssueSection(n)) return issueNodes(name, d);
  if (n.startsWith('precondition'))
    return d.preconditions.length ? [heading(name), bullets(d.preconditions)] : null;
  if (n.startsWith('step')) return [heading(name), ordered(d.stepsToReproduce.filter((s) => s.trim()))];
  if (n.startsWith('expected')) return [heading(name), ...multiline(d.expectedResult)];
  if (n.startsWith('actual')) return [heading(name), ...multiline(d.actualResult)];
  if (n.startsWith('environment')) return d.environment ? [heading(name), ...multiline(d.environment)] : null;
  if (n.startsWith('test data')) return d.testData.length ? [heading(name), bullets(d.testData)] : null;
  if (n.startsWith('additional') || n.startsWith('notes'))
    return d.additionalNotes ? [heading(name), ...multiline(d.additionalNotes)] : null;
  return null;
}

export function draftToAdf(d: BugDraft, opts: AdfOptions): { type: 'doc'; version: 1; content: Node[] } {
  const content: Node[] = [];
  // The issue description opens the Jira description unless the template places it itself.
  if (!opts.sections.some(isIssueSection)) content.push(...(issueNodes('Issue', d) ?? []));
  for (const s of opts.sections) {
    const nodes = sectionNodes(s, d);
    if (nodes) content.push(...nodes);
  }
  // Nothing the tester reviewed is dropped: filled sections missing from the template follow in the usual order.
  const covered = new Set(opts.sections.map(sectionKind));
  for (const [kind, name] of CORE_SECTIONS) {
    if (covered.has(kind)) continue;
    const nodes = sectionNodes(name, d);
    if (nodes) content.push(...nodes);
  }
  const ctx = opts.pageContext;
  const hasEvidence = opts.attachmentNames.length || ctx?.consoleErrors.length || ctx?.failedRequests.length;
  if (hasEvidence) {
    content.push(heading('Evidence'));
    if (opts.attachmentNames.length)
      content.push(bullets(opts.attachmentNames.map((n) => `Attachment: ${n}`)));
    if (ctx?.consoleErrors.length) {
      content.push(para('Console errors:'));
      content.push({
        type: 'codeBlock',
        attrs: { language: 'text' },
        content: [
          text(ctx.consoleErrors.map((e) => `[${e.ts}] ${e.level.toUpperCase()} ${e.message}`).join('\n')),
        ],
      });
    }
    if (ctx?.failedRequests.length) {
      content.push(para('Failed requests:'));
      content.push({
        type: 'table',
        attrs: { isNumberColumnEnabled: false, layout: 'default' },
        content: [
          {
            type: 'tableRow',
            content: ['Method', 'URL', 'Status', 'Duration (ms)'].map((h) => cell(h, true)),
          },
          ...ctx.failedRequests.map((r) => ({
            type: 'tableRow',
            content: [
              r.method,
              stripQueryValues(r.url),
              String(r.status || 'network error'),
              String(r.durationMs),
            ].map((v) => cell(v)),
          })),
        ],
      });
    }
  }
  content.push({ type: 'rule' });
  content.push({
    type: 'paragraph',
    content: [
      text(`Drafted with R.Bug Assist; reviewed by ${opts.testerName || 'tester'}`, [{ type: 'em' }]),
    ],
  });
  return { type: 'doc', version: 1, content };
}

/** Plain text → ADF doc (for textarea custom fields in API v3). */
export function textToAdf(t: string): { type: 'doc'; version: 1; content: Node[] } {
  return { type: 'doc', version: 1, content: multiline(t || ' ') };
}

export function consoleText(ctx: PageContext): string {
  return ctx.consoleErrors
    .map((e) => `[${e.ts}] ${e.level.toUpperCase()} ${e.message}${e.source ? ` (${e.source})` : ''}`)
    .join('\n');
}
export function networkText(ctx: PageContext): string {
  return ctx.failedRequests
    .map(
      (r) =>
        `[${r.ts}] ${r.method} ${stripQueryValues(r.url)} -> ${r.status || 'network error'} ${r.durationMs}ms`,
    )
    .join('\n');
}
