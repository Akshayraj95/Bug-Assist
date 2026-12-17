# PRD: AI Bug Reporter Chrome Extension

Oct 29, 2026 · @Roshni George

## Overview

AI Bug Reporter is a Chrome extension (Manifest V3) that turns a defect seen in the browser into a complete Jira bug in under 60 seconds: screenshot, AI-drafted report in the team's template, assignee, and a link to the parent story.

**Problem.** QA engineers draft bugs with ChatGPT or Claude, then copy the result into Jira by hand. Each bug needs five context switches: take a screenshot, paste it into the chat, re-explain the application, generate the text, then copy fields into Jira one by one and re-attach the screenshot. A typical bug takes 5–10 minutes, and technical evidence (URL, console errors, environment) is often missing.

**Solution.** A side panel next to the application under test that:

- captures the visible page and its technical context automatically
- lets the tester annotate and redact the screenshot
- sends screenshot, context and a one-line note to a configurable LLM, which returns a structured bug draft
- shows the draft as editable fields for review
- creates the issue in Jira, attaches evidence, sets the assignee and links the story

**How to use this PRD with an AI coding agent.** Give the agent this whole document. Ask it to build Phase 1 only (see Delivery plan), one milestone at a time, and to stop after each milestone for review. Requirement IDs (FR-x) are the contract: every commit and test should reference the IDs it implements. Where this PRD says "must", the agent must not substitute an alternative without asking.

## Goals, non-goals and success metrics

The extension succeeds if filing a bug drops from 5–10 minutes to under 60 seconds without lowering report quality.

**Goals**

- G1: One-click capture of screenshot plus technical context from the current tab.
- G2: AI-drafted bug in a configurable template, grounded in per-application context.
- G3: Human review before anything reaches Jira.
- G4: Create the Jira issue with attachment, assignee and story link in one action.
- G5: Bring-your-own LLM: OpenAI, Anthropic, Azure OpenAI, Google Gemini.

**Non-goals (Phase 1)**

- Jira Server/Data Center support (Cloud first; DC in Phase 2 if needed).
- Video or screen recording.
- Editing or transitioning existing Jira issues.
- Firefox, Safari or Edge-specific builds (Edge works as Chromium but is not tested).
- Automatic bug filing without human review.

**Success metrics**

| Metric | Target | How measured |
| --- | --- | --- |
| Median time from panel open to issue created | < 60 s | Local timing event per bug |
| Drafts submitted with no field edits | ≥ 50% | Diff between AI draft and submitted payload |
| Bugs with screenshot + URL + environment attached | 100% | Payload check |
| Duplicate bugs filed (flagged by triage) | −30% vs baseline | Jira duplicate-link count |
| Failed Jira creates (non-validation errors) | < 1% | Error log |

## Users and workflow

The primary user is a QA engineer filing bugs during manual or exploratory testing; a QA lead configures shared application profiles and templates.

| Persona | Needs |
| --- | --- |
| QA engineer | File complete bugs fast without leaving the app under test |
| QA lead / admin | Standardise templates, severity rules and Jira field mapping across the team; export/import profiles |
| Developer (consumer of bugs) | Clear repro steps, expected vs actual, evidence, environment |

**Happy path (Phase 1)**

1. Tester sees a defect and clicks the extension icon or presses `Alt+Shift+B`. The side panel opens.
2. The extension captures the visible tab and collects page context. The matching application profile is selected from the URL.
3. Tester annotates the screenshot (arrow, box, text, blur) and types a short note, e.g. "mini cart qty not updating after add to cart on PLP".
4. Tester clicks **Draft bug**. The LLM returns a structured draft in under 15 seconds.
5. The Review screen shows each field editable. In parallel the extension runs a duplicate search and shows up to 3 similar open bugs.
6. Tester picks the assignee (type-ahead), searches and selects the story to link, and chooses the link type.
7. Tester clicks **Create in Jira**. The extension creates the issue, uploads attachments and creates the link.
8. A success card shows the issue key as a link, with **Copy key** and **File another bug** buttons.

**Alternate paths**

- Duplicate found: tester clicks **Add comment to existing** instead; the screenshot and draft go into a comment on that issue.
- LLM fails or times out: tester can retry, switch provider, or fill the form manually (the form is usable without AI).
- Jira validation error: the failing field is highlighted with Jira's message; nothing is lost.
- No profile matches the URL: the default profile is used and a banner offers to create one.

## Functional requirements

Thirty requirements across six areas; P1 items make up the Phase 1 MVP and each has a testable acceptance criterion.

**Capture and evidence**

| ID | Requirement | Priority | Acceptance criteria |
| --- | --- | --- | --- |
| FR-1 | Open side panel via toolbar icon and keyboard shortcut `Alt+Shift+B` | P1 | Panel opens on the active tab in < 500 ms |
| FR-2 | Capture visible tab as PNG using `chrome.tabs.captureVisibleTab` | P1 | Image matches the visible viewport at device pixel ratio |
| FR-3 | Collect page context: URL, page title, user agent, browser + version, OS, viewport, device pixel ratio, timestamp (ISO 8601 with timezone) | P1 | All fields present in the draft's Environment section |
| FR-4 | Buffer last 50 `console.error`/`console.warn` entries and unhandled rejections from page load | P2 | Errors raised in the page appear in the panel's Evidence tab |
| FR-5 | Buffer last 20 failed network requests (status ≥ 400 or network error): method, URL, status, duration | P2 | Failed XHR/fetch calls are listed; request bodies are never captured |
| FR-6 | Re-capture button replaces the current screenshot | P1 | New capture replaces the old one and resets annotations |
| FR-7 | Allow multiple screenshots per bug (max 5) | P2 | Thumbnails shown; each uploaded as a separate attachment |
| FR-8 | Full-page capture by scroll-and-stitch | P3 | Pages up to 15,000 px tall stitch without visible seams |

**Annotation**

| ID | Requirement | Priority | Acceptance criteria |
| --- | --- | --- | --- |
| FR-9 | Tools: arrow, rectangle, freehand, text label, blur/pixelate region | P1 | Each tool works with mouse; output flattened into the PNG |
| FR-10 | Undo/redo (20 steps) and clear all | P1 | Ctrl+Z / Ctrl+Y work inside the canvas |
| FR-11 | Blur is irreversible in the exported image | P1 | Blurred region pixels cannot be recovered from the uploaded PNG |

**AI drafting**

| ID | Requirement | Priority | Acceptance criteria |
| --- | --- | --- | --- |
| FR-12 | Send annotated screenshot, page context, profile context, template and tester note to the selected LLM | P1 | Request contains all five inputs; image sent as base64 |
| FR-13 | LLM returns JSON matching the `BugDraft` schema; validate with Zod; one automatic repair retry on failure | P1 | Invalid JSON never reaches the UI; second failure shows an error with Retry |
| FR-14 | Show progress and allow cancel during drafting | P1 | Cancel aborts the HTTP request via `AbortController` |
| FR-15 | Regenerate with an extra instruction (e.g. "make steps more detailed") | P2 | New draft replaces fields not manually edited |
| FR-16 | Manual mode: the review form works with no LLM configured | P1 | Bug can be created with AI disabled |

**Review and edit**

| ID | Requirement | Priority | Acceptance criteria |
| --- | --- | --- | --- |
| FR-17 | Render every draft field as an editable control (text, textarea, list editor for steps, dropdowns for severity/priority/component) | P1 | All fields editable; steps reorderable |
| FR-18 | Preview of final Jira description | P2 | Preview matches how Jira renders it |
| FR-19 | Autosave draft to `chrome.storage.session` so closing the panel loses nothing | P1 | Reopening the panel in the same tab restores the draft |

**Jira**

| ID | Requirement | Priority | Acceptance criteria |
| --- | --- | --- | --- |
| FR-20 | Select Jira project and issue type (default from profile) | P1 | Lists only projects the user can create issues in |
| FR-21 | Assignee picker with type-ahead over assignable users for the project; remember last 5 used | P1 | Results appear within 400 ms debounce; Unassigned option available |
| FR-22 | Story picker: default list = stories in open sprints of the project; free-text and key search | P1 | Typing `NEJP-12` or words returns matching stories |
| FR-23 | Link type selector (default from profile, e.g. "Relates") | P1 | Link created with the chosen type and direction |
| FR-24 | Create issue, upload attachments, create link; show issue key and URL on success | P1 | All three succeed or the user sees exactly which step failed with a retry for that step only |
| FR-25 | Duplicate check: JQL text search on summary against unresolved bugs in the project; show top 3 | P2 | Results shown before Create is enabled; does not block creation |
| FR-26 | Add as comment to an existing issue instead of creating | P2 | Comment contains description and attachments |
| FR-27 | Map template fields to Jira system and custom fields per project via createmeta | P1 | Required custom fields are shown and enforced before Create |

**Configuration**

| ID | Requirement | Priority | Acceptance criteria |
| --- | --- | --- | --- |
| FR-28 | Settings: LLM provider, model, API key / endpoint, temperature; Jira site URL, email, API token; Test connection buttons | P1 | Test connection reports success or the exact error |
| FR-29 | Application profiles: CRUD, URL match patterns, context text, glossary, template, severity rules, defaults | P1 | Profile auto-selects on matching URL |
| FR-30 | Export / import profiles as JSON (secrets excluded) | P2 | Round-trip import reproduces the profile exactly |

## System architecture

The extension has three parts with strict roles: the content script observes the page, the side panel is the UI, and the service worker is the only part that touches the network or secrets.

&#91;embedded content: extension architecture · 3 extension parts, 2 external services\]

The content script sends page context to the service worker; the side panel and service worker talk through typed messages; only the service worker calls the LLM and Jira.

**Component responsibilities**

| Component | Runs in | Responsibilities | Must not |
| --- | --- | --- | --- |
| Main-world script (`content/main-world.ts`) | Page's JS context, `document_start` | Wrap `console.error/warn`, `window.onerror`, `unhandledrejection`, `fetch`, `XMLHttpRequest`; post sanitized events via `window.postMessage` | Read request/response bodies, form values, storage, cookies |
| Isolated content script (`content/index.ts`) | Extension isolated world | Ring-buffer events (50 console, 20 network); answer `GET_PAGE_CONTEXT` | Make network calls |
| Side panel (`sidepanel/`) | Extension page | All UI screens; holds UI state; sends commands to service worker | Call external URLs; hold decrypted secrets |
| Service worker (`background/`) | Extension background | Capture, downscale, LLM calls, Jira calls, storage, crypto, permission requests | Keep state only in memory (it can be stopped any time) |

**Message contract** (`shared/messages.ts`, discriminated union on `type`)

| Message | From → to | Payload → response |
| --- | --- | --- |
| `CAPTURE_TAB` | Panel → SW | `{ tabId }` → `{ pngDataUrl, pageContext }` |
| `GET_PAGE_CONTEXT` | SW → content | `{}` → `PageContext` |
| `DRAFT_BUG` | Panel → SW | `DraftRequest` → `BugDraft` or `LlmError` |
| `CANCEL_DRAFT` | Panel → SW | `{ requestId }` → `{ cancelled }` |
| `JIRA_SEARCH_USERS` | Panel → SW | `{ projectKey, query }` → `User[]` |
| `JIRA_SEARCH_STORIES` | Panel → SW | `{ projectKey, query? }` → `Issue[]` |
| `JIRA_FIND_DUPLICATES` | Panel → SW | `{ projectKey, summary }` → `Issue[]` |
| `JIRA_GET_CREATEMETA` | Panel → SW | `{ projectKey, issueTypeId }` → `FieldMeta[]` |
| `JIRA_SUBMIT` | Panel → SW | `{ draft, assignee, story, linkType, attachments }` → `SubmitResult` with per-step status |
| `SETTINGS_*`, `PROFILES_*`, `UNLOCK_SECRETS` | Panel → SW | CRUD, test connection, passphrase unlock |

Long-running calls (`DRAFT_BUG`, `JIRA_SUBMIT`) use a `chrome.runtime.connect` port so progress events can stream to the panel.

**Manifest (essentials)**

```json
{
  "manifest_version": 3,
  "name": "AI Bug Reporter",
  "minimum_chrome_version": "116",
  "action": { "default_title": "Report a bug" },
  "side_panel": { "default_path": "src/sidepanel/index.html" },
  "background": { "service_worker": "src/background/index.ts", "type": "module" },
  "permissions": ["sidePanel", "activeTab", "storage", "scripting"],
  "optional_host_permissions": ["https://*/*"],
  "commands": {
    "_execute_action": { "suggested_key": { "default": "Alt+Shift+B" } }
  },
  "content_security_policy": {
    "extension_pages": "script-src 'self'; object-src 'none'"
  }
}
```

**Permission model**

- `activeTab` grants capture on the tab where the user clicked the icon or used the shortcut. The service worker calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on install.
- Host access is requested at runtime with `chrome.permissions.request` for exactly three kinds of origin: the Jira site, the selected LLM host, and each profile's URL patterns.
- After a profile's URL permission is granted, the service worker registers the content scripts for those patterns with `chrome.scripting.registerContentScripts` (main-world script at `document_start`), so console and network buffering starts at page load.
- Without host permission for a page, capture still works; console and network evidence is shown as unavailable.

## Data model and schemas

Four persisted entities (Settings, Secrets, AppProfile, RecentUsage) and one transient entity (BugDraft); all types live in `src/shared/types.ts` and are mirrored as Zod schemas in `src/shared/schemas.ts`.

**Storage rules**

| Data | Store | Why |
| --- | --- | --- |
| Settings (non-secret), profiles, recent assignees/stories | `chrome.storage.local` | Persists across sessions, device-local |
| API keys and tokens | `chrome.storage.local`, encrypted with AES-GCM; key derived from a user passphrase via PBKDF2 (310,000 iterations) | Never readable in plain text from disk |
| In-progress draft and screenshots | `chrome.storage.session` | Cleared when the browser closes |
| Anything | Never `chrome.storage.sync` | Secrets and screenshots must not leave the device |

**Types**

```typescript
type LlmProvider = 'openai' | 'anthropic' | 'azure-openai' | 'gemini';

interface Settings {
  llm: {
    provider: LlmProvider;
    model: string;            // e.g. 'gpt-4o', 'claude-sonnet-4-5'
    endpoint?: string;        // required for azure-openai
    azureDeployment?: string;
    apiVersion?: string;
    temperature: number;      // default 0.2
    timeoutMs: number;        // default 45000
  };
  jira: {
    siteUrl: string;          // https://<org>.atlassian.net
    email: string;
    authMode: 'api-token' | 'oauth';
  };
  aiEnabled: boolean;
  defaultProfileId: string;
}

interface Secrets {           // stored encrypted
  llmApiKey?: string;
  jiraApiToken?: string;
  jiraOAuth?: { accessToken: string; refreshToken: string; expiresAt: number; cloudId: string };
}

interface AppProfile {
  id: string;
  name: string;               // e.g. 'NE JP B2B Storefront - SIT'
  urlPatterns: string[];      // match patterns, e.g. 'https://*.example.co.jp/*'
  appContext: string;         // free text: what the app is, key flows, user roles
  glossary: { term: string; meaning: string }[];
  modules: { name: string; jiraComponent?: string; urlHint?: string }[];
  environments: { name: string; urlPattern: string }[];   // SIT, UAT, PROD
  severityRules: string;      // free text rules given to the LLM
  template: BugTemplate;
  jiraDefaults: {
    projectKey: string;
    issueTypeId: string;
    linkTypeName: string;     // 'Relates'
    linkDirection: 'outward' | 'inward';
    labels: string[];
    fieldMap: Record<string, string>; // draft field -> Jira field id, e.g. severity -> customfield_10045
    fixedFields: Record<string, unknown>; // always-set custom field values
  };
}

interface BugTemplate {
  summaryFormat: string;      // e.g. '[{module}] {short description}'
  sections: string[];         // order of description sections
  extraInstructions: string;  // tone, language, e.g. 'Write in English'
}

interface PageContext {
  url: string; title: string; userAgent: string; browser: string; os: string;
  viewport: { width: number; height: number; dpr: number };
  capturedAt: string;         // ISO 8601
  environment?: string;       // resolved from profile.environments
  consoleErrors: { level: 'error' | 'warn'; message: string; source?: string; ts: string }[];
  failedRequests: { method: string; url: string; status: number; durationMs: number; ts: string }[];
}
```

**BugDraft (the LLM output contract)**

```typescript
const BugDraftSchema = z.object({
  summary: z.string().min(10).max(180),
  module: z.string(),
  severity: z.enum(['Blocker', 'Critical', 'Major', 'Minor', 'Trivial']),
  priority: z.enum(['Highest', 'High', 'Medium', 'Low', 'Lowest']),
  preconditions: z.array(z.string()).default([]),
  stepsToReproduce: z.array(z.string()).min(1),
  expectedResult: z.string().min(1),
  actualResult: z.string().min(1),
  environment: z.string(),
  testData: z.array(z.string()).default([]),
  additionalNotes: z.string().default(''),
  labels: z.array(z.string()).default([]),
  suggestedStoryKeywords: z.array(z.string()).max(5).default([]),
  confidence: z.enum(['high', 'medium', 'low']),
  assumptions: z.array(z.string()).default([]),   // what the model guessed, shown to the tester
});
```

`assumptions` is shown above the form in the Review screen so the tester sees what the model inferred rather than observed.

## LLM integration

All providers sit behind one interface, so the UI never knows which model is used; Phase 1 ships OpenAI and Anthropic adapters, Phase 2 adds Azure OpenAI and Gemini.

**Provider interface**

```typescript
interface DraftRequest {
  screenshots: { mimeType: 'image/png'; base64: string }[];
  pageContext: PageContext;
  profile: AppProfile;
  testerNote: string;
  extraInstruction?: string;   // FR-15 regenerate
}

interface LlmAdapter {
  id: LlmProvider;
  testConnection(settings: Settings, secrets: Secrets): Promise<{ ok: boolean; error?: string }>;
  draftBug(req: DraftRequest, signal: AbortSignal): Promise<unknown>; // raw parsed JSON; validated by caller
}
```

**Adapter notes** (the agent must confirm each against the provider's current API docs before coding):

| Provider | Call | Image input | JSON enforcement |
| --- | --- | --- | --- |
| OpenAI | `POST https://api.openai.com/v1/chat/completions`, `Authorization: Bearer` | `image_url` with a `data:image/png;base64,` URL | `response_format` with JSON schema |
| Anthropic | `POST https://api.anthropic.com/v1/messages`, headers `x-api-key`, `anthropic-version`, `anthropic-dangerous-direct-browser-access: true` | `image` block with base64 source | Tool-use with an input schema, or strict JSON-only system prompt |
| Azure OpenAI | `POST {endpoint}/openai/deployments/{deployment}/chat/completions?api-version=…`, header `api-key` | Same as OpenAI | Same as OpenAI |
| Gemini | `POST …/models/{model}:generateContent`, API key header | `inline_data` part | `responseMimeType: application/json` + response schema |

**Prompt template** (stored in `src/background/llm/prompt.ts`; placeholders filled at runtime)

```text
SYSTEM:
You are a senior QA engineer writing a Jira bug report.
Use ONLY what is visible in the screenshot, the page context and the tester's note.
Never invent data values, error codes or IDs that are not visible or provided.
If you must assume something, add it to "assumptions".
Return ONLY a JSON object matching the provided schema. No markdown, no prose.

APPLICATION CONTEXT:
{profile.appContext}

GLOSSARY:
{profile.glossary as "term: meaning" lines}

MODULES (use one of these names for "module"):
{profile.modules names}

SEVERITY RULES:
{profile.severityRules}

SUMMARY FORMAT: {profile.template.summaryFormat}
ADDITIONAL INSTRUCTIONS: {profile.template.extraInstructions}

USER:
Tester note: {testerNote}
Page: {url} ({title})
Environment: {environment}, {browser} on {os}, viewport {w}x{h}
Console errors (most recent first, max 10):
{consoleErrors}
Failed requests (max 10):
{failedRequests}
[screenshot image(s)]
```

**Rules**

- Temperature default 0.2; max output tokens 1,500.
- Truncate each console message to 300 characters and the whole context block to 6,000 characters.
- Strip query-string values from URLs before sending (keep parameter names) to reduce PII leakage.
- Validation: parse JSON (strip code fences first) → Zod. On failure, send one repair request containing the Zod error and the invalid output. Second failure → error state with Retry and Fill manually.
- Timeout 45 s via `AbortController`; Cancel uses the same controller.
- Log only metadata (provider, model, latency, token counts, success). Never log prompts, images or keys.

## Jira integration

Phase 1 targets Jira Cloud REST API v3 with email + API token (Basic auth); all calls go through `src/background/jira/client.ts` in the service worker.

**Authentication**

- Phase 1: `Authorization: Basic base64(email:apiToken)`, base URL = `Settings.jira.siteUrl`.
- Phase 2: OAuth 2.0 (3LO) via `chrome.identity.launchWebAuthFlow`. The token exchange needs a client secret, so it must run on the team proxy (see Security), never in the extension. OAuth calls use `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3/…`.

**Endpoints**

| Purpose | Method and path | Notes |
| --- | --- | --- |
| Test connection / current user | `GET /rest/api/3/myself` | Also gives the tester's `accountId` |
| Projects user can create in | `GET /rest/api/3/project/search?action=create` | Paginate |
| Issue types for project | `GET /rest/api/3/issue/createmeta/{projectKey}/issuetypes` |  |
| Fields for project + issue type | `GET /rest/api/3/issue/createmeta/{projectKey}/issuetypes/{issueTypeId}` | Drives required-field checks and the field-map UI (FR-27); cache 24 h |
| Assignee search | `GET /rest/api/3/user/assignable/search?project={key}&query={q}&maxResults=20` | Use `accountId`, never name/email |
| Story search | `GET /rest/api/3/search/jql?jql=…&fields=summary,status,sprint&maxResults=20` | Verify the current search endpoint; the older `/rest/api/3/search` is being retired |
| Story key lookup | `GET /rest/api/3/issue/{key}?fields=summary,issuetype` | When the query looks like a key (`/^[A-Z][A-Z0-9]+-\d+$/`) |
| Link types | `GET /rest/api/3/issueLinkType` | Populate link type dropdown |
| Create issue | `POST /rest/api/3/issue` | Body below |
| Upload attachments | `POST /rest/api/3/issue/{key}/attachments` | `multipart/form-data`, field name `file`, header `X-Atlassian-Token: no-check` |
| Create link | `POST /rest/api/3/issueLink` | `{ type: { name }, inwardIssue: { key }, outwardIssue: { key } }` |
| Add comment (FR-26) | `POST /rest/api/3/issue/{key}/comment` | Body in ADF |

**JQL**

```text
Story default list:
project = {KEY} AND issuetype = Story AND sprint in openSprints() ORDER BY updated DESC

Story text search:
project = {KEY} AND issuetype = Story AND text ~ "{escaped query}" ORDER BY updated DESC

Duplicate check (FR-25):
project = {KEY} AND issuetype = Bug AND statusCategory != Done AND summary ~ "{top keywords}" ORDER BY created DESC
```

Escape `"` and `\` in user text, and strip JQL reserved characters (`+ - & | ! ( ) { } [ ] ^ ~ * ? :`) from text-search terms.

**Create payload**

```json
{
  "fields": {
    "project": { "key": "NEJP" },
    "issuetype": { "id": "10004" },
    "summary": "[Mini cart] Quantity not updated after Add to Cart on PLP",
    "description": { "type": "doc", "version": 1, "content": [] },
    "assignee": { "accountId": "5b10ac8d82e05b22cc7d4ef5" },
    "priority": { "name": "High" },
    "labels": ["ai-drafted", "sit"],
    "components": [{ "name": "Mini cart" }],
    "customfield_10045": { "value": "Major" }
  }
}
```

Custom field ids and value shapes come from `profile.jiraDefaults.fieldMap` and createmeta; the agent must never hard-code them.

**Description (ADF)**

Build ADF directly from `BugDraft` in `src/background/jira/adf.ts` (no markdown parser needed). Each section = `heading` (level 3) followed by `paragraph`, `orderedList` (steps) or `bulletList` (preconditions, test data). Add an Evidence section listing attachment file names, console errors as a `codeBlock`, and failed requests as a `table`. Footer paragraph: "Drafted with AI Bug Reporter; reviewed by {tester}".

**Submit orchestration (FR-24)**

1. Validate required fields locally against createmeta.
2. `POST /issue` → key. On 400, map `errors` to form fields and stop.
3. Upload each attachment (annotated PNGs, `console.txt`, `network.txt` when non-empty). Retry each up to 2 times.
4. If a story was chosen, create the link.
5. Report per-step status. A failed step 3 or 4 shows "Issue {key} created; attachment/link failed" with a retry button for that step only. Never create the issue twice.

**Resilience**: on HTTP 429 honour `Retry-After` (max 3 retries with backoff); on 401 prompt to re-enter the token; cache projects, issue types, link types and createmeta for 24 h with a manual refresh.

## Security, privacy and non-functional requirements

Screenshots of client systems are the main risk, so nothing leaves the browser except to the configured LLM and Jira, and the tester always sees and approves what is sent.

**Security requirements**

| ID | Requirement |
| --- | --- |
| SEC-1 | Secrets encrypted at rest (AES-GCM, PBKDF2-derived key). Passphrase held only in service-worker memory; re-prompted after browser restart. |
| SEC-2 | No secrets in source code, logs, error messages or exported profiles. |
| SEC-3 | Content Security Policy for extension pages: `script-src 'self'; object-src 'none'`. No remote code, no `eval`. |
| SEC-4 | Least-privilege permissions; `host_permissions` limited to Jira site and selected LLM hosts, requested at runtime with `chrome.permissions.request` when settings change. |
| SEC-5 | Content script never reads form field values, cookies, `localStorage` or request/response bodies. |
| SEC-6 | Before drafting, the panel shows a "Data sent to {provider}" disclosure listing screenshot(s), URL and context fields. A per-profile toggle can disable sending console and network logs. |
| SEC-7 | Blur tool prominently placed; optional auto-blur of elements matching CSS selectors set in the profile (e.g. `.customer-name`, `input[type=email]`) — P2. |
| SEC-8 | No telemetry leaves the device in Phase 1. Metrics are stored locally and viewable in Settings. |
| SEC-9 | Dependencies pinned; `npm audit` clean of high/critical issues before each release. |

**Team proxy (Phase 2, optional)**

A small backend (Azure Function or similar) holds the LLM key and the Jira OAuth client secret, enforces an approved model list, and records usage. The extension then calls only `https://<proxy>/draft` and `https://<proxy>/jira/*` and stores no long-lived secrets. Required when client data agreements forbid individual API keys or public LLM endpoints.

**Non-functional requirements**

| ID | Area | Requirement |
| --- | --- | --- |
| NFR-1 | Performance | Panel open < 500 ms; capture < 1 s; draft p90 < 15 s (model-dependent); Jira create + attach + link p90 < 5 s |
| NFR-2 | Size | Screenshot downscaled so the longest side ≤ 2,000 px before sending to the LLM; full-resolution PNG attached to Jira (max 10 MB) |
| NFR-3 | Reliability | No data loss on panel close, service-worker restart or network error (draft in session storage) |
| NFR-4 | Compatibility | Chrome ≥ 116 (side panel API); Windows and macOS |
| NFR-5 | Accessibility | Keyboard-operable panel; visible focus; WCAG 2.1 AA contrast; labels on all controls |
| NFR-6 | Localisation | UI in English; LLM output language set per profile (e.g. English or Japanese) |
| NFR-7 | Maintainability | TypeScript `strict`; ESLint clean; ≥ 80% unit-test line coverage on `src/shared` and `src/background` |
| NFR-8 | Observability | Local debug log (ring buffer, 500 entries, no PII) viewable and exportable from Settings |

## Tech stack, repo structure and conventions

The stack is TypeScript, React and Vite with the CRXJS plugin; the agent should use these exact choices unless a version conflict forces a change, and must say so if it does.

| Concern | Choice |
| --- | --- |
| Language | TypeScript 5, `strict: true` |
| UI | React 18, Tailwind CSS, Radix UI primitives (combobox, dialog, tabs) |
| Build | Vite + `@crxjs/vite-plugin` (Manifest V3, HMR in dev) |
| Annotation canvas | Konva (`react-konva`) |
| Validation | Zod |
| State | Zustand in the panel; `chrome.storage` as source of truth |
| HTTP | Native `fetch`; no Jira or LLM SDKs |
| Unit tests | Vitest + Testing Library; MSW for HTTP mocks |
| E2E tests | Playwright with a persistent Chromium context loading the unpacked extension |
| Lint/format | ESLint (typescript-eslint), Prettier |
| Package manager | pnpm |

**Repository structure**

```text
ai-bug-reporter/
├─ manifest.config.ts            # CRXJS manifest definition
├─ src/
│  ├─ background/                # service worker
│  │  ├─ index.ts                # message router
│  │  ├─ capture.ts              # captureVisibleTab, downscale
│  │  ├─ llm/
│  │  │  ├─ adapter.ts           # LlmAdapter interface + registry
│  │  │  ├─ openai.ts  anthropic.ts  azure-openai.ts  gemini.ts
│  │  │  ├─ prompt.ts            # prompt builder
│  │  │  └─ draft.ts             # call, parse, validate, repair
│  │  ├─ jira/
│  │  │  ├─ client.ts            # auth, fetch wrapper, retries
│  │  │  ├─ api.ts               # typed endpoint functions
│  │  │  ├─ adf.ts               # BugDraft -> ADF
│  │  │  ├─ jql.ts               # query builders + escaping
│  │  │  └─ submit.ts            # create -> attach -> link orchestration
│  │  └─ storage/
│  │     ├─ settings.ts  profiles.ts  secrets.ts (crypto)  session.ts
│  ├─ content/
│  │  ├─ index.ts                # isolated world: page context, relay
│  │  └─ main-world.ts           # console + fetch/XHR hooks (injected)
│  ├─ sidepanel/
│  │  ├─ main.tsx  App.tsx
│  │  ├─ screens/  Capture.tsx  Draft.tsx  Review.tsx  Success.tsx  Settings/
│  │  ├─ components/ Annotator.tsx  AssigneePicker.tsx  StoryPicker.tsx  DuplicateList.tsx
│  │  └─ store.ts
│  └─ shared/
│     ├─ types.ts  schemas.ts  messages.ts  constants.ts
├─ tests/
│  ├─ unit/                      # mirrors src/
│  ├─ fixtures/                  # sample createmeta, LLM outputs (valid + invalid)
│  └─ e2e/                       # Playwright specs against a local demo page + mocked APIs
└─ docs/  PRD.md  CHANGELOG.md
```

**Conventions for the agent**

- All network calls happen in `src/background`; the side panel and content script never call external URLs.
- Messages between contexts are typed in `src/shared/messages.ts` as a discriminated union; no untyped `chrome.runtime.sendMessage`.
- Every module exports pure functions where possible; side effects are isolated in `client.ts`, adapters and storage.
- Errors are typed (`JiraError`, `LlmError`, `ValidationError`) and carry a user-facing message plus a debug detail.
- Each PR or commit references the FR/NFR/SEC IDs it implements and includes tests for them.
- Do not add dependencies beyond the table above without asking.

## Delivery plan

Phase 1 (MVP) is seven milestones the agent builds in order, stopping for review after each; Phases 2 and 3 follow once the MVP is in daily use.

**Phase 1 milestones**

1. **M1 Scaffold.** Vite + CRXJS project, manifest, side panel opens, typed message router, lint/test setup, CI running `pnpm lint && pnpm test && pnpm build`. Covers FR-1.
2. **M2 Settings and storage.** Settings screen, encrypted secrets, Test connection for Jira (`/myself`) and one LLM. Covers FR-28, SEC-1, SEC-2.
3. **M3 Capture and annotate.** Capture, page context, annotator with blur, undo/redo, session autosave. Covers FR-2, FR-3, FR-6, FR-9 to FR-11, FR-19.
4. **M4 Profiles.** Profile CRUD, URL matching, default profile, environment resolution. Covers FR-29.
5. **M5 AI draft.** OpenAI and Anthropic adapters, prompt builder, Zod validation + repair, cancel, review form, manual mode. Covers FR-12 to FR-14, FR-16, FR-17.
6. **M6 Jira create.** Project/issue type selection, createmeta field mapping, assignee picker, story picker, link type, ADF builder, submit orchestration with per-step retry, success screen. Covers FR-20 to FR-24, FR-27.
7. **M7 Hardening.** Error states, accessibility pass, permission requests at runtime, E2E suite green, README with setup steps. Covers NFR-1 to NFR-7, SEC-3 to SEC-6.

**Phase 2:** console and network capture (FR-4, FR-5), multiple screenshots (FR-7), regenerate (FR-15), description preview (FR-18), duplicate check and comment-on-existing (FR-25, FR-26), profile export/import (FR-30), Azure OpenAI and Gemini adapters, OAuth + team proxy, auto-blur selectors (SEC-7).

**Phase 3:** full-page capture (FR-8), short screen recording, export repro steps as a Playwright test skeleton, Jira Data Center support, local usage dashboard.

**Testing strategy**

| Layer | What | Tooling |
| --- | --- | --- |
| Unit | Prompt builder, Zod schemas, ADF builder, JQL escaping, field mapping, crypto round-trip, submit orchestration state machine | Vitest |
| Contract | Each LLM adapter and Jira endpoint against recorded fixtures (valid, invalid JSON, 400, 401, 429, timeout) | Vitest + MSW |
| Component | Pickers (debounce, keyboard nav), review form validation, annotator tools | Testing Library |
| E2E | Full happy path on a local demo page with mocked LLM and Jira; failure paths for LLM error, Jira 400, attachment failure | Playwright with the unpacked extension loaded |
| Manual | Real Jira sandbox project and real LLM key before each release | Checklist in `docs/` |

**Definition of done (per milestone)**

- [ ] All FR/NFR/SEC IDs in scope implemented and referenced in commits
- [ ] Unit and E2E tests for those IDs pass in CI
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm build` pass with zero warnings
- [ ] No secrets, prompts or screenshots in logs
- [ ] README and CHANGELOG updated
- [ ] Demo: short written walkthrough of what now works and what is stubbed

## Open questions, assumptions and risks

Three decisions must be confirmed before M2 starts; until then the agent builds on the assumptions below.

**Open questions**

- [ ] Is the target Jira Cloud or Data Center? (Assumed: Cloud.)
- [ ] May client screenshots be sent to a public LLM endpoint, or only to an approved one such as Azure OpenAI in the client tenant? (Assumed: decide per profile; Azure adapter moves to Phase 1 if required.)
- [ ] Individual use or team rollout? This decides whether the team proxy is needed before wider use. (Assumed: individual first.)
- [ ] Which custom fields are mandatory in the bug issue type (Severity, Environment, Found in sprint, etc.)?
- [ ] Default link type and direction for bug → story (e.g. "Relates" or "is caused by")?
- [ ] Should drafts be written in English, Japanese, or both?

**Risks**

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Client data (names, prices, accounts) sent to an external LLM | Contract or compliance breach | Disclosure before send (SEC-6), blur tool, per-profile provider restriction, Azure OpenAI option, team proxy |
| LLM invents details not visible in the screenshot | Misleading bugs | "Use only what is visible" prompt rule, `assumptions` field shown to tester, mandatory review |
| Jira custom field shapes differ per project | Create fails with 400 | Createmeta-driven mapping (FR-27), field-level error display |
| Jira search API changes (old search endpoint retirement) | Story picker breaks | Isolate search in `api.ts`; contract tests against current docs |
| MV3 service worker is stopped mid-request | Lost draft or duplicate issue | Session-storage draft, idempotent submit state machine that records the created key before attachments |
| API keys stored in the browser | Key theft if machine compromised | Encryption at rest, passphrase, OAuth + proxy in Phase 2 |
| Corporate policy blocks unpacked or unlisted extensions | Cannot install | Distribute via Chrome Web Store (unlisted) or Google Workspace / Intune force-install policy |
