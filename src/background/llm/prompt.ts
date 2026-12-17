// Prompt builder (PRD: Prompt template). Pure function — unit tested.
import { LIMITS } from '@/shared/constants';
import type { DraftRequest } from '@/shared/types';
import { stripQueryValues, truncate } from '@/shared/util';
import type { StructuredRequest } from './adapter';
import { BUG_DRAFT_JSON_SCHEMA } from './jsonSchema';

export interface BuiltPrompt {
  system: string;
  user: string;
}

export function buildPrompt(req: DraftRequest): BuiltPrompt {
  const { profile, pageContext: ctx } = req;
  const glossary = profile.glossary.length
    ? profile.glossary.map((g) => `${g.term}: ${g.meaning}`).join('\n')
    : '(none)';
  const modules = profile.modules.length
    ? profile.modules.map((m) => m.name).join(', ')
    : '(none defined — infer a short area name)';

  const system = [
    'You are a senior QA engineer writing a Jira bug report.',
    req.screenshots.length
      ? "Use ONLY what is visible in the screenshot, the page context and the tester's note."
      : 'No screenshot is available: use ONLY the tester\'s note and the page context. Put anything you infer about the UI in "assumptions".',
    'Never invent data values, error codes or IDs that are not visible or provided.',
    'If you must assume something, add it to "assumptions".',
    '"issueDescription" explains the bug in plain language right under the summary, like a good Jira "Issue"',
    'paragraph: start with the situation (mode, page, user state, IDs or data that are visible or given), say what',
    'happens and why it is wrong, then a second paragraph for side effects and impact if any (e.g. "Additionally,',
    'the Checkout button is disabled, preventing the user from checking out"). No numbered steps there.',
    '"additionalNotes" is never empty: add what helps a developer beyond the steps — frequency, scope (other pages,',
    'browsers or users), workaround, related console/network errors, test data used. If unknown, say what was not checked.',
    'Return ONLY a JSON object matching the provided schema. No markdown, no prose.',
    '',
    'APPLICATION CONTEXT:',
    profile.appContext || '(none)',
    '',
    'GLOSSARY:',
    glossary,
    '',
    'APPLICATION AREAS (use one of these names wherever SUMMARY FORMAT has {module}):',
    modules,
    '',
    ...(req.stepTrail
      ? [
          'RECORDED NAVIGATION TRAIL: the user message contains a JSON trail (schemaVersion 1) of what the tester',
          'actually did, captured by the browser. Rules for it:',
          '- Write "stepsToReproduce" from trail.steps, in order, starting at trail.startPage. Do NOT invent steps',
          '  that are not in the trail; you may merge or reword them (use route patterns and visible names).',
          '- Always fill "preconditions": login, user role, data needed (use preconditions.appContext and',
          '  preconditions.notes). If something needed is unknown, add an open question instead of guessing.',
          '- If trail.startsAtEntryPoint is false, trail.reachesBugPage is false or trail.earlierHistoryDropped is',
          '  true, add an open question about the missing part of the path.',
          '- "evidence" items happened after the given step number: mention them in "actualResult" or',
          '  "additionalNotes" with their step number.',
          '- Put every uncertainty in "assumptions", each starting with "Open question: ".',
          '',
        ]
      : []),
    `SUMMARY FORMAT: ${profile.template.summaryFormat}`,
    `DESCRIPTION SECTIONS (order): ${profile.template.sections.join(', ')}`,
    `ADDITIONAL INSTRUCTIONS: ${profile.template.extraInstructions}`,
  ].join('\n');

  const includeLogs = profile.sendLogsToLlm !== false;
  const consoleLines = includeLogs
    ? [...ctx.consoleErrors]
        .reverse()
        .slice(0, LIMITS.promptConsoleMax)
        .map((e) => `- [${e.level}] ${truncate(e.message.replace(/\s+/g, ' '), LIMITS.consoleMessageChars)}`)
    : [];
  const networkLines = includeLogs
    ? [...ctx.failedRequests]
        .reverse()
        .slice(0, LIMITS.promptNetworkMax)
        .map(
          (r) =>
            `- ${r.method} ${stripQueryValues(r.url)} -> ${r.status || 'network error'} (${r.durationMs} ms)`,
        )
    : [];

  let contextBlock = [
    `Page: ${stripQueryValues(ctx.url)} (${ctx.title})`,
    `Environment: ${ctx.environment ?? 'unknown'}, ${ctx.browser} on ${ctx.os}, viewport ${ctx.viewport.width}x${ctx.viewport.height}`,
    'Console errors (most recent first, max 10):',
    includeLogs ? consoleLines.join('\n') || '(none)' : '(not shared)',
    'Failed requests (max 10):',
    includeLogs ? networkLines.join('\n') || '(none)' : '(not shared)',
  ].join('\n');
  contextBlock = truncate(contextBlock, LIMITS.contextBlockChars);

  const user = [
    `Tester note: ${req.testerNote || '(none)'}`,
    req.expected ? `Expected result (from the tester): ${req.expected}` : '',
    req.preconditions ? `Preconditions (from the tester): ${req.preconditions}` : '',
    contextBlock,
    req.stepTrail
      ? `RECORDED NAVIGATION TRAIL (JSON):\n${truncate(JSON.stringify(req.stepTrail, null, 1), 14000)}`
      : '',
    req.extraInstruction ? `Extra instruction: ${req.extraInstruction}` : '',
    req.screenshots.length
      ? `[${req.screenshots.length} screenshot image(s) attached]`
      : '[No screenshot attached]',
  ]
    .filter(Boolean)
    .join('\n');

  return { system, user };
}

export function buildRepairMessage(invalidOutput: string, error: string): string {
  return [
    'Your previous output did not match the required JSON schema.',
    `Validation error: ${truncate(error, 1500)}`,
    'Previous output:',
    truncate(invalidOutput, 4000),
    'Return ONLY the corrected JSON object. No markdown, no prose.',
  ].join('\n');
}

export function bugStructuredRequest(req: DraftRequest): StructuredRequest {
  const p = buildPrompt(req);
  return {
    system: p.system,
    user: p.user,
    images: req.screenshots,
    schema: BUG_DRAFT_JSON_SCHEMA as unknown as Record<string, unknown>,
    schemaName: 'bug_draft',
    description: 'Submit the structured Jira bug draft.',
  };
}
