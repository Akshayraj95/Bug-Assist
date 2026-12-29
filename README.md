# R.Bug Assist (Chrome extension, Manifest V3)

<img src="docs/brand/bug-assist-icon.svg" width="72" alt="R.Bug Assist logo: a green ticket with a bug on it">

**R.Bug Assist** (formerly “Bug Assist”) — the bug becomes a ticket.

Turns a defect seen in the browser into a complete Jira bug in under 60 seconds: screenshot with
annotations and blur, AI-drafted report in your team's template, assignee, and a link to the parent story.

This is the **Phase 1 MVP** from [`docs/PRD.md`](docs/PRD.md) (milestones M1–M7), plus screen recording and a WCAG 2.2 AA UI refresh (v0.2.0).

## Install (no build needed)

1. Open `chrome://extensions`, switch on **Developer mode**.
2. Click **Load unpacked** and choose the `dist` folder in this project.
3. Pin the extension. Click its icon (or press **Alt+Shift+B**) on any page to open the side panel.

## First-time setup (Settings → Connectors)

Settings → **Connectors** lists everything R.Bug Assist connects to; **General** holds steps & logs and the default
profile.

1. **Jira Cloud** — two ways to connect:
   - **Sign in with Atlassian (OAuth)**: enter your team's sign-in service address (set up once by a Jira admin —
     see [server/oauth-token-service](server/oauth-token-service/README.md)), click *Sign in with Atlassian*, allow
     access, and pick the Jira site if you have several. No API token; access refreshes automatically.
   - **API token**: site URL (`https://<org>.atlassian.net`), your Atlassian email, and an API token from
     <https://id.atlassian.com/manage-profile/security/api-tokens>.
2. **AI provider**: choose OpenAI or Anthropic, paste your API key, then pick the model from the *Model* dropdown
   (*Load available models* lists the models your key can use; defaults: `gpt-4o`, `claude-sonnet-5-6`).
   Untick *AI drafting enabled* to use the extension in manual mode only.
3. Choose a **passphrase** (8+ characters). Keys are encrypted with AES-GCM using a PBKDF2-derived key (310,000 iterations).
4. Click **Save settings**. Chrome asks for access to your Jira site and the AI host — click **Allow**.
5. Use **Test connection** for both.

After a browser restart you'll see *Unlock* — enter the passphrase.

## Application profiles (Settings → Profiles)

A profile tells the AI about the app under test and sets Jira defaults. Click **New profile (from current site)** while on the app.

**Fastest way — Draft this profile with AI:** describe the app in a few sentences (what it does, who uses it, main
areas, environment URLs, domain terms, language for bug reports), optionally include the current page and screenshot,
and click **Draft profile**. Review the filled form (the summary lists what the AI assumed and what you should add),
then **Save profile**. **Undo AI changes** puts the form back. Set the Jira project key first to have modules matched
to your Jira components.

You can also fill the fields by hand:

| Field | Example |
| --- | --- |
| URL match patterns | `https://*.example.co.jp/*` |
| Application context | What the app is, key flows, user roles |
| Glossary | `PLP: Product listing page` |
| Modules | `Mini cart \| Mini cart \| /cart` (name \| Jira component \| URL hint) — the AI starts the summary with the area name (`[Mini cart] …`), which sets that Jira component |
| Environments | `SIT \| https://sit.example.co.jp/*` |
| Field map | `environment=customfield_10060` (find ids in Jira → Settings → Issues → Custom fields) |
| Fixed custom fields | `{"customfield_10050": "Web"}` |

Saving a profile asks for access to its URLs. Granting it turns on console-error and failed-request
buffering from page load (evidence is attached as `console.txt` / `network.txt`). Without it, capture still works.

## If capture says it was blocked

A screenshot is **optional**. If capture isn't possible, describe the bug in *What went wrong?* and use
**Draft bug with AI** (the AI drafts from your note) or **Fill manually**.


- **On `chrome://` pages, the New Tab page or the Chrome Web Store** Chrome never allows capture — open the app you are testing.
- **"Chrome has not given the extension access to this tab"** — Chrome only grants access to the tab where you clicked the
  toolbar icon (or pressed Alt+Shift+B). If you switched tabs or reloaded with the panel open, click the icon again on the
  page, then **Capture**. Or click **Allow capture on all sites** once (optional `<all_urls>` permission).
- **Policy blocked** — your organisation's Chrome policy blocks extensions on that domain; ask IT to allow it.

## Step recording (how you got to the bug)

R.Bug Assist keeps a short trail of what you did on allowed sites, so the AI writes steps that start from a real
entry page ("Open /home → Click Order History → Click View details") instead of guessing.

- **Always on:** the last 10 minutes (up to 400 events) of clicks, typing, dropdowns, checkboxes, Enter/Escape,
  form submits, page loads, reloads, back/forward and single-page-app route changes. Failed requests and console
  errors show under the step they followed.
- **Start recording steps** (Steps card) gives a clean trail from that point that is never trimmed; the toolbar
  icon shows **STEP** while it runs. Drafting or *Fill manually* stops it.
- **Review before drafting:** choose the first step (*Start here*), untick noise (*Include*), and watch the
  warnings ("These steps don't reach this page", "Older history was dropped"). *Copy report data* copies the
  structured trail (schemaVersion 1).
- **Allowed sites:** the URL patterns in your profiles (with page access), plus sites turned on with
  *Turn on for …* in the Steps card. Settings → General → Steps and logs turns it off or removes sites.
- **Privacy:** passwords, card numbers, CVV, one-time codes, PINs and tokens are stored only as `[redacted]`;
  email, phone, address, name and date-of-birth fields as `[masked: kind]`; emails and 9+ digit numbers are
  scrubbed from all text; sensitive URL parameters become `REDACTED`. The trail lives in session storage that
  only the extension can read, is deleted when the tab closes, and leaves the browser only when you draft or
  copy a report. Iframes, rich-text editors and canvas apps are not recorded.
- **Without an AI service**, *Copy AI prompt* shows the full prompt (with the trail) to paste anywhere.

**For app teams (optional, improves the steps):** add `data-testid` and `aria-label`s to key controls, and
expose context for preconditions:

```js
window.bugAssistContext = { role: 'customer', plan: 'pro', appVersion: '4.2.1', flags: ['newCheckout'] };
```

Only strings, numbers, booleans and simple lists/objects are read; emails and long numbers are masked.

## Activity logs (the Logs tab)

Switch from *Report* to *Logs* under the header to see what happened in the tab, live: console output, network
requests (method, status, time, type, size) and your actions (clicks, typing, dropdowns, keys, navigation). Filter
by type, errors or failed requests, search, click a line for details, and Pause, Copy or Clear. Logs are recorded on
the same allowed sites as step recording and are masked in the page (tokens, passwords, emails, long numbers,
sensitive URL parameters); request/response bodies, headers and cookies are never read.

Every Jira bug also gets **logs.html** (switch under *Log attachments* on Review, or Download): one page with the
report, screenshots or recording, and a merged timeline. With a recording, clicking a line jumps the video there.

## Issues tab (bugs filed with R.Bug Assist)

Switch to *Issues* (between Report and Logs) under the header to see the bugs filed with R.Bug Assist — yours or the whole team's, open or
all, with search. Every bug R.Bug Assist creates carries the label `rbug-assist` (older ones `ai-drafted`), which is
how they're found. Open a bug to read it, its attachments and comments; add a comment with evidence (*Capture this
tab* or *Add files* — screenshots and videos appear inside the comment in Jira); and change the status to any status
the bug's Jira workflow allows — from the status menu on the list or the bug page, or with *Status after posting*
under the comment box. Moving to a Done-category status needs at least one piece of evidence (the resolution, such
as Fixed, is filled when the workflow asks for one).

## Screen recording

In the **Screen recording** card, optionally tick *Narrate with microphone* and/or *Include tab or system audio*, then
**Start recording**. A small recorder window opens with Chrome's picker — choose a tab, a window or your entire screen;
the recorder window then minimises.

With **Hide this panel while recording** (on by default), recording a window or the screen closes the side panel so
it isn't in the video (tab recordings never include it). To stop: click **Stop sharing** in Chrome's bar, press
**Alt+Shift+S**, or click the extension icon — reopening the panel pauses the recording and offers *Resume and hide
panel* or *Stop and save*. Keep the minimised recorder window open; closing it discards the recording.

- There is no length limit; very long recordings may exceed your Jira site's attachment size limit.
- **Use this frame as screenshot** turns the paused video frame into the screenshot (handy where tab capture is blocked).
- The recording is attached to the Jira issue (MP4 when Chrome supports it, otherwise WebM). It is **not** sent to the AI.
- First time with narration: Chrome can't show a microphone prompt inside a side panel, so the panel offers
  **Allow microphone**, which opens a small page in a tab to grant it once.

## Annotating

Tools: **Move**, Blur, Arrow, Box, Draw, Text. Drag any annotation with Move (or drag labels with Text). Keyboard:
choose it in *Selected annotation*, focus the image and use the arrow keys (Shift = bigger steps), Delete to remove,
Ctrl+Z / Ctrl+Y to undo/redo. *Remove* deletes the screenshot; **Start over** (header) discards the whole draft.

## Filing a bug

Screenshots and the screen recording appear in the Jira description right under **Actual Result** (they are also
attached to the issue). logs.html, console.txt and network.txt are attached.

1. Open the panel on the page → it captures automatically and selects the matching profile.
2. Annotate: **Blur** (irreversible pixelation), arrow, rectangle, freehand, text. Ctrl+Z / Ctrl+Y inside the canvas.
3. Type a one-line note, check the *Data sent to…* disclosure, click **Draft bug** (or **Fill manually**).
4. Review every field; the yellow box lists what the AI assumed.
5. Pick project/issue type (defaults from the profile), any required custom fields, assignee, story and link type.
6. **Create in Jira** → issue, attachments and link are created; if a later step fails you get a Retry for that step
   only — the issue is never created twice.

Closing the panel loses nothing: the draft is kept per tab in `chrome.storage.session` until the browser closes.

## Develop

```bash
pnpm install       # or: npm install (package-lock.json is included; use npm 11+)
pnpm dev            # Vite + CRXJS with HMR; load the generated dist folder as unpacked
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm test:coverage  # ≥ 80 % lines on src/shared + src/background (currently ~89 %)
pnpm test:e2e       # builds dist-e2e (pre-granted hosts) and runs Playwright: flows, recording, axe-core a11y scans
```

E2E needs a Chromium that can load extensions (`pnpm exec playwright install chromium`); on Linux CI run under `xvfb-run`.

### Layout

```
src/background   service worker — the only code that touches the network or secrets
  llm/           adapter interface, OpenAI + Anthropic (+ Azure preview), prompt builder, draft/repair
  jira/          client (Basic auth, 429 backoff), typed API, ADF builder, JQL, field mapping, submit orchestration
  storage/       settings, profiles, encrypted secrets, cache, metrics, debug log
src/content      main-world hooks (console/fetch/XHR) + isolated ring buffer
src/sidepanel    React UI (Capture, Review, Success, Settings)
src/shared       types, Zod schemas, typed message contract, pure utils
tests/unit       Vitest + MSW contract tests     tests/e2e  Playwright happy + failure paths
```

## Requirement coverage (Phase 1)

| Milestone | IDs | Where |
| --- | --- | --- |
| M1 Scaffold | FR-1 | `manifest.config.ts`, `src/background/index.ts`, `src/shared/messages.ts` |
| M2 Settings | FR-28, SEC-1, SEC-2 | `screens/Settings/General.tsx`, `storage/secrets.ts`, `storage/crypto.ts` |
| M3 Capture | FR-2, 3, 6, 9–11, 19 | `background/capture.ts`, `components/Annotator.tsx`, `annotate/*`, `store.ts` |
| M4 Profiles | FR-29 | `storage/profiles.ts`, `screens/Settings/Profiles.tsx` |
| M5 AI draft | FR-12–14, 16, 17 | `llm/*`, `screens/Capture.tsx`, `screens/Review.tsx` |
| M6 Jira | FR-20–24, 27 | `jira/*`, `components/AssigneePicker.tsx`, `StoryPicker.tsx` |
| M7 Hardening | NFR-1–7, SEC-3–6 | runtime permissions, CSP, a11y labels/focus, E2E suite |

Also included early because they were cheap: console/network buffering (FR-4/5 plumbing), local metrics and debug log (SEC-8, NFR-8).

## Deviations and notes (please review)

- **Passphrase lifetime (SEC-1).** MV3 stops the service worker after ~30 s idle, which would wipe a key held only in
  SW memory. The derived AES key (never the passphrase) is mirrored to `chrome.storage.session` (in-memory, trusted
  contexts only, cleared on browser restart), so the re-prompt happens after a browser restart as the PRD intends.
- **Permission requests** are made from the side panel (Save / Test buttons), because `chrome.permissions.request`
  needs a user gesture and cannot run in the service worker. Network calls still happen only in the service worker.
- **Link direction.** "Outward" means the bug carries the link type's outward phrase (e.g. *blocks*) toward the story:
  `outwardIssue = bug`, `inwardIssue = story`. Verify once in your sandbox with a directional type.
- **OpenAI**: uses `max_completion_tokens`; temperature is omitted for reasoning models (`o*`, `gpt-5*`).
- **Story picker** falls back to "open stories, recently updated" when `sprint in openSprints()` is unsupported.
- **Azure OpenAI** adapter is wired (shown as *preview*) but not part of the Phase 1 test checklist; Gemini is Phase 2.
- **Jira XSRF.** All requests send `X-Atlassian-Token: no-check`. If your site still returns *XSRF check failed* on
  POST, tell us — the fix is a `declarativeNetRequest` rule to drop the `Origin` header (needs one more permission).
- **Screen recording** was added beyond the PRD's Phase 1 (the PRD lists it as Phase 3). It adds the `desktopCapture`
  permission and a dev-only dependency, `@axe-core/playwright`, for automated accessibility checks.
- **Toolchain security (0.6.4):** Vite 7.3, Vitest 4.1, @crxjs/vite-plugin 2.7 (Rollup 2.80), PostCSS 8.5.33 and
  typescript-eslint 8.74 clear every `npm audit` / `pnpm audit` advisory (all were in build/test tooling, none in the
  shipped extension).
- **Zod 4** instead of 3: `pnpm audit` flagged a high-severity advisory in Zod < 4.6.6 (SEC-9 requires a clean audit).
- The side panel opens **per tab** (0.13): it is enabled for the tab whose icon was clicked and `?tabId=` on its URL
  binds it to that tab. Each tab keeps its own bug in progress. The E2E suite opens the panel as a page with `?tabId=`.
- Open questions in the PRD (Cloud vs DC, public LLM allowed, mandatory custom fields, link type, language) are
  handled by the PRD's stated assumptions and per-profile settings.

## Manual release checklist

See [`docs/MANUAL_TEST_CHECKLIST.md`](docs/MANUAL_TEST_CHECKLIST.md).

## Brand

- **Name:** R.Bug Assist
- **Logo:** `docs/brand/bug-assist-icon.svg` — a green ticket with the bug on it (the bug becomes a Jira ticket), on a
  near-black tile. PNG sizes 16/32/48/128 are in `public/icons/` (regenerate them from the SVG if it changes).
- **Colours:** green `#A6E06A → #5DA923` (ticket), tile `#2A2D2B → #121313`.
