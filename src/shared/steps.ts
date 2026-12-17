// Navigation step recording (Feature: "Navigation Step Recording for Bug Reports").
// Raw events come from the content script (already masked, see src/content/privacy.ts); this module turns them into
// readable steps (FR-14..19) and the AI payload (schemaVersion 1, FR-21). Pure — unit tested.

export const STEP_LIMITS = {
  /** FR-1: keep the last 10 minutes or 400 events, whichever is smaller (outside a recording). */
  windowMs: 10 * 60 * 1000,
  maxEvents: 400,
  /** Safety cap while recording (events after the start are never time-trimmed — FR-10). */
  maxRecordingEvents: 3000,
} as const;

export const STEPS_KEY_PREFIX = 'steps:';
export const stepsKey = (tabId: number) => `${STEPS_KEY_PREFIX}${tabId}`;

export interface StepTarget {
  role: string;
  name: string;
  /** Where it sits: `navigation "Account"`, `dialog "Edit address"`, `item "Order #4821"`… */
  context?: string;
  testId?: string;
  selector: string;
  /** What an unnamed control looks like, from its class names (e.g. "user dropdown", "close icon"). */
  hint?: string;
}

interface Base {
  ts: number;
  /** Page URL when the event happened (masked). */
  url: string;
}
export type StepEvent = Base &
  (
    | {
        type: 'pageload';
        navType: 'navigate' | 'reload' | 'back_forward' | 'prerender';
        referrer?: string;
        title?: string;
      }
    | { type: 'route'; kind: 'push' | 'replace' | 'pop' | 'hash'; to: string; title?: string }
    | { type: 'click'; target: StepTarget; pageTitle?: string }
    | { type: 'input'; target: StepTarget; value: string }
    | { type: 'key'; key: 'Enter' | 'Escape'; target?: StepTarget }
    | { type: 'submit'; target?: StepTarget }
    | { type: 'network'; method: string; requestUrl: string; status: number; error?: string }
    | { type: 'console'; level: string; message: string }
    | { type: 'marker'; label: 'recording-start' | 'recording-stop' }
  );

/** Per-tab buffer kept by the service worker in chrome.storage.session (NFR-6). */
export interface StepBuffer {
  events: StepEvent[];
  /** Recording started at (FR-10); undefined when only the always-on buffer runs. */
  recordingSince?: number;
  paused?: boolean;
  /** Older events were trimmed (FR-19 warning). */
  dropped?: boolean;
  updatedAt: number;
}

export interface Evidence {
  kind: 'network' | 'console';
  text: string;
  ts: number;
}

export type StepKind = 'open' | 'reload' | 'back' | 'click' | 'input' | 'key' | 'submit';

export interface Step {
  id: string;
  kind: StepKind;
  /** Route pattern of the page the step happens on, e.g. /account/orders/:id. */
  page: string;
  pageTitle?: string;
  action: string;
  /** Where the step led (route pattern), when it caused a navigation. */
  leadsTo?: string;
  ts: number;
  evidence: Evidence[];
  /** Internal: selector for merging typing / double clicks. */
  key?: string;
}

export interface Trail {
  steps: Step[];
  /** Index of the first step after "Start recording", if any. */
  recordingStart?: number;
  /** Older history was trimmed. */
  dropped: boolean;
  /** Errors that happened before the first step. */
  leadingEvidence: Evidence[];
}

export interface StepSelection {
  startId?: string;
  excluded: string[];
}

// ---------- URLs and routes ----------

const ID_SEGMENT =
  /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{12,})$/i;

/** Path (+ hash route) of a URL, without query. Hash routes like #/orders/4 are kept. */
export function routeOf(url: string): string {
  try {
    const u = new URL(url);
    const hash = u.hash.startsWith('#/') || u.hash.startsWith('#!/') ? u.hash : '';
    return (u.pathname || '/') + hash;
  } catch {
    return url.split('?')[0] || '/';
  }
}

/** FR-15: replace record ids with :id — /account/orders/4821 → /account/orders/:id. */
export function routePattern(urlOrPath: string): string {
  const route = /^[a-z][a-z0-9+.-]*:\/\//i.test(urlOrPath) ? routeOf(urlOrPath) : urlOrPath.split('?')[0]!;
  return route
    .split('/')
    .map((seg) => (seg && (ID_SEGMENT.test(seg) || seg.startsWith('[masked')) ? ':id' : seg))
    .join('/');
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split('?')[0] ?? url;
  }
}

/** Same scrub as the content script (emails, 9+ digit numbers) for text the panel adds itself. */
export function scrubText(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[masked: email]')
    .replace(/(?<![\dA-Za-z])(?:\d[ -]?){8,}\d(?![\dA-Za-z])/g, '[masked: number]');
}

// ---------- wording ----------
// Steps read like instructions a person would follow: Click the “Login” button · Choose “Logout” from the menu ·
// Type “Admin” in the “Username” field · Enter the password in the “Password” field (hidden) · Open the Login page.

const ROLE_WORD: Record<string, string> = {
  link: 'link',
  button: 'button',
  menuitem: 'menu item',
  menuitemcheckbox: 'menu item',
  menuitemradio: 'menu item',
  tab: 'tab',
  option: 'option',
  checkbox: 'checkbox',
  radio: 'option',
  img: 'image',
  switch: 'switch',
  row: 'row',
  cell: 'cell',
  listitem: 'item',
  treeitem: 'item',
  heading: 'heading',
  textbox: 'field',
  combobox: 'dropdown',
  searchbox: 'search field',
};

/** Curly quotes, so names read as names: “Order History”. */
export const quote = (s: string) => `“${s.replace(/[“”"]/g, "'")}”`;

/** Shorter selector for unnamed elements: the last two parts (span > i). */
function shortSelector(sel: string): string {
  const parts = sel.split(' > ');
  return parts.slice(-2).join(' > ');
}

/** `menu "Account"` → { kind: 'menu', name: 'Account' }; `a dialog` → { kind: 'dialog' }. */
function parseContext(ctx?: string): { kind: string; name?: string } | undefined {
  if (!ctx) return undefined;
  const m = /^(dialog|menu|navigation|item)\s+"(.*)"$/.exec(ctx);
  if (m) return { kind: m[1]!, name: m[2] };
  const k = /(dialog|menu|navigation)/.exec(ctx)?.[1];
  return k ? { kind: k } : undefined;
}

function contextSuffix(t: StepTarget, skipMenu = false): string {
  const c = parseContext(t.context);
  if (!c) return '';
  if (c.kind === 'item') return c.name ? ` for ${quote(c.name)}` : '';
  if (c.kind === 'menu' && skipMenu) return '';
  const word = c.kind === 'navigation' ? 'navigation' : c.kind;
  return c.name ? ` in the ${quote(c.name)} ${word}` : ` in the ${word}`;
}

/** “the “Login” button”, “the user dropdown”, “an unlabelled icon (span > i)”. */
function targetLabel(t: StepTarget): string {
  const word = ROLE_WORD[t.role];
  if (t.name) {
    if (word) return `the ${quote(t.name)} ${word}`;
    return t.hint ? `${quote(t.name)} (${t.hint})` : quote(t.name);
  }
  if (t.hint) return `the ${t.hint}`;
  if (t.testId) return `the ${word ?? 'element'} [${t.testId}]`;
  return `an unlabelled ${word ?? 'element'} (${shortSelector(t.selector)})`;
}

function clickText(t: StepTarget): string {
  const menuish = t.role === 'menuitem' || t.role === 'menuitemradio' || t.role === 'menuitemcheckbox';
  if ((menuish || t.role === 'option') && t.name) {
    const c = parseContext(t.context);
    const from =
      c?.kind === 'menu'
        ? c.name
          ? ` from the ${quote(c.name)} menu`
          : ' from the menu'
        : menuish
          ? ' from the menu'
          : '';
    return `Choose ${quote(t.name)}${from}${contextSuffix(t, true)}`;
  }
  if (t.role === 'tab' && t.name) return `Open the ${quote(t.name)} tab${contextSuffix(t)}`;
  return `Click ${targetLabel(t)}${contextSuffix(t)}`;
}

function fieldLabel(t?: StepTarget): string {
  if (!t) return 'the field';
  const word = t.role === 'combobox' ? 'dropdown' : t.role === 'searchbox' ? 'search field' : 'field';
  if (t.name) return `the ${quote(t.name)} ${word}`;
  if (t.hint) return `the ${t.hint} ${word}`;
  return `the ${word} (${t.testId ?? shortSelector(t.selector)})`;
}

const MASK_WORD: Record<string, string> = {
  email: 'an email address',
  phone: 'a phone number',
  address: 'an address',
  'date of birth': 'a date of birth',
  name: 'a name',
  number: 'a number',
};

function inputText(t: StepTarget, value: string): string {
  if (t.role === 'checkbox' || t.role === 'switch')
    return `${value === 'unchecked' ? 'Uncheck' : 'Check'} ${targetLabel(t)}${contextSuffix(t)}`;
  if (t.role === 'radio') return `Select the ${quote(t.name || shortSelector(t.selector))} option`;
  if (t.role === 'combobox')
    return `Select ${value.startsWith('[') ? value : quote(value)} in ${fieldLabel(t)}`;
  if (!value) return `Clear ${fieldLabel(t)}`;
  if (value === '[redacted]')
    return /pass(word|code)?|pwd/i.test(`${t.name} ${t.selector}`)
      ? `Enter the password in ${fieldLabel(t)} (hidden)`
      : `Enter a value in ${fieldLabel(t)} (hidden)`;
  const masked = /^\[masked: (.+)\]$/.exec(value);
  if (masked) return `Enter ${MASK_WORD[masked[1]!] ?? 'a value'} in ${fieldLabel(t)} (masked)`;
  return `Type ${quote(value)} in ${fieldLabel(t)}`;
}

const GENERIC_SEGMENT = /^(index(\.\w+)?|default(\.\w+)?|web|app|apps|en|en-us|v\d+|:id|#!?)$/i;

/** Human page name from a route pattern: /web/index.php/auth/login → “Login”, /orders/:id → “Order details”. */
export function pageName(pattern: string): string {
  const segs = pattern
    .replace(/^#!?/, '')
    .split(/[/#]+/)
    .map((x) => x.replace(/\.(php|html?|aspx?|jsp)$/i, ''))
    .filter(Boolean);
  const meaningful = segs.filter((x) => !GENERIC_SEGMENT.test(x) && !x.startsWith('['));
  if (!meaningful.length) return 'Home';
  const last = meaningful[meaningful.length - 1]!;
  const titled = (w: string) => {
    const words = w
      .replace(/[-_]+/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .trim();
    if (words.length <= 3) return words.toUpperCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
  if (segs[segs.length - 1] === ':id') {
    const singular = last.replace(/ies$/i, 'y').replace(/s$/i, '');
    return `${titled(singular)} details`;
  }
  return titled(last);
}

/** “the Login page” for sentences. */
export const pageRef = (pattern: string) => `the ${pageName(pattern)} page`;

const targetKey = (t?: StepTarget) => (t ? t.testId || t.selector : '');

// ---------- building ----------

/** FR-14: turn raw events into readable steps, linking navigations and errors to the action before them. */
export function buildTrail(events: StepEvent[], dropped = false): Trail {
  const sorted = [...events].sort((a, b) => a.ts - b.ts);
  const steps: Step[] = [];
  const leadingEvidence: Evidence[] = [];
  let page = '';
  let pageTitle: string | undefined;
  let recordingStart: number | undefined;
  let seq = 0;

  const last = () => steps[steps.length - 1];
  const lastAction = () => {
    const s = last();
    return s && (s.kind === 'click' || s.kind === 'key' || s.kind === 'submit' || s.kind === 'input')
      ? s
      : undefined;
  };
  const add = (s: Omit<Step, 'id' | 'evidence'>) => {
    const step: Step = { ...s, id: `${s.ts}-${seq++}`, evidence: [] };
    steps.push(step);
    return step;
  };

  for (const e of sorted) {
    switch (e.type) {
      case 'pageload': {
        const p = routePattern(e.url);
        const prev = lastAction();
        if (e.navType === 'reload') {
          add({ kind: 'reload', page: p, pageTitle: e.title, action: `Reload ${pageRef(p)}`, ts: e.ts });
        } else if (e.navType === 'back_forward') {
          add({
            kind: 'back',
            page: page || p,
            action: `Go back to ${pageRef(p)} (${p})`,
            leadsTo: p,
            ts: e.ts,
          });
        } else if (prev && e.ts - prev.ts < 5000) {
          prev.leadsTo = p; // the click/Enter/submit opened this page (or a redirect after it)
        } else {
          add({ kind: 'open', page: p, pageTitle: e.title, action: `Open ${pageRef(p)} (${p})`, ts: e.ts });
        }
        page = p;
        pageTitle = e.title;
        break;
      }
      case 'route': {
        const p = routePattern(e.to);
        if (p === page) break; // query-only change (FR-14)
        const prev = last();
        if (e.kind === 'pop' && !(prev && e.ts - prev.ts < 1500 && prev.kind === 'click')) {
          add({ kind: 'back', page, action: `Go back to ${pageRef(p)} (${p})`, leadsTo: p, ts: e.ts });
        } else if (prev && e.ts - prev.ts < 5000) {
          prev.leadsTo = p; // SPA navigation caused by the last action, or a redirect after it
        }
        page = p;
        pageTitle = e.title ?? pageTitle;
        break;
      }
      case 'click': {
        if (e.target.role === 'textbox' || e.target.role === 'searchbox') break; // focusing a field is noise
        const prev = last();
        const k = targetKey(e.target);
        if (prev?.kind === 'click' && prev.key === k && e.ts - prev.ts < 600) break; // double click
        if (!page) page = routePattern(e.url);
        add({
          kind: 'click',
          page,
          pageTitle: e.pageTitle ?? pageTitle,
          action: clickText(e.target),
          ts: e.ts,
          key: k,
        });
        break;
      }
      case 'input': {
        const k = targetKey(e.target);
        const prev = last();
        if (!page) page = routePattern(e.url);
        if (prev?.kind === 'input' && prev.key === k) {
          prev.action = inputText(e.target, e.value); // merge typing into the final value
          prev.ts = e.ts;
          break;
        }
        add({ kind: 'input', page, pageTitle, action: inputText(e.target, e.value), ts: e.ts, key: k });
        break;
      }
      case 'key': {
        if (!page) page = routePattern(e.url);
        add({
          kind: 'key',
          page,
          pageTitle,
          action:
            e.key === 'Escape'
              ? 'Press Escape'
              : e.target && (e.target.role === 'textbox' || e.target.role === 'searchbox')
                ? `Press Enter in ${fieldLabel(e.target)}`
                : 'Press Enter',
          ts: e.ts,
          key: targetKey(e.target),
        });
        break;
      }
      case 'submit': {
        const prev = last();
        if (prev && (prev.kind === 'click' || prev.kind === 'key') && e.ts - prev.ts < 1500) break;
        if (!page) page = routePattern(e.url);
        add({
          kind: 'submit',
          page,
          pageTitle,
          action: e.target?.name ? `Submit the ${quote(e.target.name)} form` : 'Submit the form',
          ts: e.ts,
        });
        break;
      }
      case 'network':
      case 'console': {
        const ev: Evidence =
          e.type === 'network'
            ? {
                kind: 'network',
                text: e.status
                  ? `${e.method} ${pathOf(e.requestUrl)} returned ${e.status}`
                  : `${e.method} ${pathOf(e.requestUrl)} failed (${e.error || 'network error'})`,
                ts: e.ts,
              }
            : { kind: 'console', text: `Console ${e.level}: ${e.message.slice(0, 200)}`, ts: e.ts };
        const s = last();
        if (s) {
          if (!s.evidence.some((x) => x.text === ev.text)) s.evidence.push(ev);
        } else leadingEvidence.push(ev);
        break;
      }
      case 'marker':
        if (e.label === 'recording-start') recordingStart = steps.length;
        break;
    }
  }
  for (const s of steps) delete s.key;
  return { steps, recordingStart, dropped, leadingEvidence };
}

/** FR-18: the recording start, else the most recent fresh page open, else the first step. */
export function defaultStartIndex(t: Trail): number {
  if (t.recordingStart !== undefined && t.recordingStart < t.steps.length) return t.recordingStart;
  for (let i = t.steps.length - 1; i >= 0; i--) if (t.steps[i]!.kind === 'open') return i;
  return 0;
}

export function startIndex(t: Trail, sel?: StepSelection): number {
  const i = sel?.startId ? t.steps.findIndex((s) => s.id === sel.startId) : -1;
  return i >= 0 ? i : defaultStartIndex(t);
}

/** FR-17: steps from the chosen start, minus excluded ones. */
export function selectedSteps(t: Trail, sel?: StepSelection): Step[] {
  const excluded = new Set(sel?.excluded ?? []);
  return t.steps.slice(startIndex(t, sel)).filter((s) => !excluded.has(s.id));
}

/** FR-19: does the last selected step end on (or lead to) the reported page? */
export function reachesPage(steps: Step[], bugPattern: string): boolean {
  const lastStep = steps[steps.length - 1];
  if (!lastStep) return false;
  return (lastStep.leadsTo ?? lastStep.page) === bugPattern;
}

export interface TrailWarnings {
  notReaching: boolean;
  dropped: boolean;
}

export function trailWarnings(t: Trail, sel: StepSelection | undefined, bugPattern: string): TrailWarnings {
  const steps = selectedSteps(t, sel);
  return {
    notReaching: steps.length > 0 && !reachesPage(steps, bugPattern),
    dropped: t.dropped && startIndex(t, sel) === 0,
  };
}

// ---------- AI payload (schemaVersion 1) ----------

export interface StepPayload {
  schemaVersion: 1;
  report: { summary: string; expected: string; actual: string };
  bugPage: { route: string; pattern: string; title: string };
  preconditions: { appContext?: Record<string, unknown>; notes: string };
  environment: { viewport: string; language: string; userAgent: string };
  trail: {
    startPage: string;
    startsAtEntryPoint: boolean;
    earlierHistoryDropped: boolean;
    reachesBugPage: boolean;
    steps: { n: number; page: string; action: string; leadsTo?: string }[];
  };
  evidence: { afterStep: number; kind: 'network' | 'console'; text: string }[];
}

export interface PayloadInput {
  trail: Trail;
  selection?: StepSelection;
  bugUrl: string;
  bugTitle: string;
  summary: string;
  expected: string;
  actual: string;
  preconditionNotes: string;
  appContext?: Record<string, unknown>;
  viewport: { width: number; height: number };
  language: string;
  userAgent: string;
}

export function buildStepPayload(i: PayloadInput): StepPayload {
  const steps = selectedSteps(i.trail, i.selection);
  const pattern = routePattern(scrubText(routeOf(i.bugUrl)));
  const evidence: StepPayload['evidence'] = [];
  steps.forEach((s, idx) =>
    s.evidence.forEach((e) => evidence.push({ afterStep: idx + 1, kind: e.kind, text: e.text })),
  );
  return {
    schemaVersion: 1,
    report: { summary: i.summary, expected: i.expected, actual: i.actual },
    bugPage: { route: scrubText(routeOf(i.bugUrl)), pattern, title: scrubText(i.bugTitle) },
    preconditions: { ...(i.appContext ? { appContext: i.appContext } : {}), notes: i.preconditionNotes },
    environment: {
      viewport: `${i.viewport.width}x${i.viewport.height}`,
      language: i.language,
      userAgent: i.userAgent,
    },
    trail: {
      startPage: steps[0]?.page ?? pattern,
      startsAtEntryPoint: steps[0]?.kind === 'open',
      earlierHistoryDropped: trailWarnings(i.trail, i.selection, pattern).dropped,
      reachesBugPage: reachesPage(steps, pattern),
      steps: steps.map((s, idx) => ({
        n: idx + 1,
        page: s.page,
        action: s.action,
        ...(s.leadsTo && s.leadsTo !== s.page ? { leadsTo: s.leadsTo } : {}),
      })),
    },
    evidence,
  };
}

/** Steps as plain text for "Fill manually" and the copy action. */
export function stepLines(steps: Step[]): string[] {
  return steps.map((s) =>
    s.leadsTo && s.leadsTo !== s.page && s.kind !== 'back'
      ? `${s.action} — this opens ${pageRef(s.leadsTo)} (${s.leadsTo})`
      : s.action,
  );
}

/** FR-1 / FR-10: append events and trim the buffer. Pure; the service worker stores the result. */
export function appendEvents(buf: StepBuffer | undefined, incoming: StepEvent[], now: number): StepBuffer {
  const b: StepBuffer = buf ?? { events: [], updatedAt: now };
  let events = [...b.events, ...incoming];
  let dropped = !!b.dropped;
  const before = events.length;
  if (b.recordingSince !== undefined) {
    // Never time-trim after the recording start; trim only what came before it, then a hard safety cap.
    events = events.filter((e) => e.ts >= b.recordingSince! || e.ts >= now - STEP_LIMITS.windowMs);
    if (events.length > STEP_LIMITS.maxRecordingEvents)
      events = events.slice(events.length - STEP_LIMITS.maxRecordingEvents);
  } else {
    events = events.filter((e) => e.ts >= now - STEP_LIMITS.windowMs);
    if (events.length > STEP_LIMITS.maxEvents) events = events.slice(events.length - STEP_LIMITS.maxEvents);
  }
  if (events.length < before) dropped = true;
  return { ...b, events, dropped, updatedAt: now };
}

// Shared with the Logs tab's action list.
export { clickText as describeClick, inputText as describeInput, fieldLabel as describeField };
