# Changelog

## 0.13.2 — Model dropdown

- **Settings → Connectors → AI provider**: *Model* is now a dropdown of the models your API key can use, loaded
  from the provider (Anthropic and OpenAI `GET /v1/models`; OpenAI's list is narrowed to chat/reasoning models).
  With a saved key it loads by itself; with a new key, click *Load available models*. *Other model ID…* still lets
  you type any model. Azure OpenAI keeps the free-text field (it uses deployment names).

## 0.13.1 — Newer Claude models

- Anthropic retired `claude-sonnet-4-5` on 30 Nov 2026 (HTTP 404 "model … was not found"). The default is now
  **`claude-sonnet-5-6`**, and saved settings still on a retired model move to it automatically.
- Requests to newer Claude models (generation 5+, Opus 4.7/4.8) follow their API rules: no `temperature`, no forced
  tool use (`tool_choice: auto` with an instruction to use the tool), a larger output budget because thinking counts
  toward it, and `effort: low` to keep drafts quick. Thinking blocks in the reply are skipped. Older models keep the
  previous request shape. The Temperature field notes when the chosen Claude model doesn't use it.

## 0.13.0 — Panel per tab, one-click Jira sign-in

- **Side panel per tab**: clicking the R.Bug Assist icon (or Alt+Shift+B) opens the panel only on that tab. Other
  tabs no longer show it, and it comes back when you return to the tab. Each tab keeps its own bug in progress
  (screenshots, recording, note); closing the tab discards it. A bug in progress from 0.12 moves to the tab it was
  on. After a recording, the panel reopens on the tab the recording was started from.
- **Sign in with Atlassian** uses the team's sign-in service by default — no address to enter. *Use a different
  sign-in service* shows the field for anyone who needs another one; an address saved earlier is kept.
- **Token service on Cloudflare Workers** (`server/oauth-token-service/worker.mjs`): the same endpoints as the Node
  service, without cold starts. The sign-in hand-off is sealed (AES-256-GCM) into the redirect instead of held in
  memory, so nothing is stored. See the service's README for deploying with `wrangler`.

## 0.12.3 — Media in Jira, Copy link

- **Screenshots and the recording in Jira** are embedded with their real size (width *and* height, at most 1000px
  wide, fitted to the column). Before, only a width was sent, so Jira guessed the height: screenshots came out small
  and the video player overlapped the screenshot above it. The recording's frame size is read from the video file;
  image sizes from the image itself (also for evidence in comments). Unknown size → Jira's default preview.
- **Copy link** (was *Copy key*) on the *Bug created* screen copies the Jira link to the bug.

## 0.12.2 — Fixes

- **Logs → Network** now lists only the app's API calls (fetch/XHR). Page resources (document, scripts, styles,
  images) are no longer captured; the Network filters are *All* and *Failed*.
- **Diagnostics** tab removed from Settings.
- **Text on screenshots**: pick *Text*, click the image where the text should go, type in the box that appears
  there and press Enter (Esc cancels). The separate *Label* field is gone.
- **Issues list**: the open status menu now sits above the other rows' status chips, and the bug's current status is
  no longer offered as a move.
- **Evidence is optional**: any status, Done included, can be set straight from the status menu or with *Move to …*;
  evidence can still be added with a comment.
- **Bigger media in Jira**: screenshots and the recording under *Actual Result* (and evidence in comments) are shown
  at full width (`width=1000`) instead of small thumbnails.

## 0.12.1 — Change status to any Jira status

- **Status menu** on every bug in the Issues list and on the bug page: click the status (e.g. *To Do ▾*) to see the
  statuses that bug can move to in its Jira workflow (In Progress, In Review, Blocked, Done…) and move it in one
  click. Moving to a Done-category status opens the bug with that status chosen, ready for evidence.
- **Comment box**: *Status after posting* lists every available status (or keep the current one). The button reads
  *Post comment*, *Move to …* (status only) or *Post & move to …*. Done-category statuses still need evidence;
  the resolution (Fixed/Done) is filled when Jira asks; statuses that need other fields send you to Jira.
- Header order is now **Report · Issues · Logs**.

## 0.12.0 — Issues tab

- **Issues** next to Report and Logs: the bugs filed with R.Bug Assist, *Mine / Team* and *Open / All*, search by key
  or text, status chips, priority, assignee and age. Every new bug is labelled `rbug-assist` so it can be found
  (bugs from earlier versions are found by `ai-drafted`).
- **Bug details**: summary, type, priority, assignee, reporter, created, description, attachments and all comments.
- **Comment with evidence**: write a comment and add evidence — *Capture this tab* or *Add files* (up to 10, 10 MB
  each). Files are uploaded with unique names and screenshots/videos are shown inside the comment in Jira; other
  files are attached and linked.
- **Close with evidence**: adds the comment with its evidence, then moves the bug to a Done-category status (choose
  which when the workflow offers several), filling the resolution (Fixed/Done) when Jira asks for it. Needs at least
  one piece of evidence; if the comment fails the bug isn't closed, and statuses that need other fields send you to
  Jira.

## 0.11.0 — Media under Actual Result, Jira OAuth, Connectors

- **Screenshots and the recording are shown under Actual Result** in the Jira description, in order, not only as
  attachments. After the files upload, the description is saved again with the media embedded right after the
  Actual Result section (Jira's REST v2 wiki markup — the v3 format can't reference uploaded attachments). If that
  step fails the bug and its attachments are kept and the Done screen says so. logs.html / .txt files stay
  attachments.
- **Jira OAuth — "Sign in with Atlassian".** No API token needed: sign in in Atlassian's window, allow access, pick
  the site. Tokens are stored encrypted with your passphrase and refreshed automatically (and once more if Jira
  answers 401). Requests go to api.atlassian.com for the chosen site. API tokens keep working.
- **OAuth token service** (`server/oauth-token-service`): a dependency-free Node service (Dockerfile included) that
  keeps the Atlassian app's client secret off testers' machines. It only exchanges and refreshes tokens; tokens are
  handed to the extension that started the sign-in (SHA-256 challenge, one-time, 2-minute hand-off) and never travel
  in a URL. Setup guide in its README.
- **Settings → Connectors**: a page for all connectors — Jira (Sign in with Atlassian / API token, status, test,
  disconnect), AI provider and key encryption. Steps & logs and the default profile moved to **General**.
- New permission: `identity` (opens Atlassian's sign-in window).

## 0.10.1 — Readable steps and action logs

- Steps read like instructions: *Click the “Login” button*, *Choose “Logout” from the menu*, *Type “Admin” in the
  “Username” field*, *Enter the password in the “Password” field (hidden)*, *Open the Dashboard page
  (/web/index.php/dashboard/index)*, *Click the “View details” button for “Order #4821”*. Curly quotes throughout;
  masked values say what they are ("Enter an email address … (masked)").
- Icons inside a control are recorded as that control: clicking the caret in a user menu is *Click “Paul Collings”
  (user dropdown)* instead of *Click the element (ul > li > span > i)*. Unnamed controls are described from their
  class names (user dropdown, close icon…); a selector is shown only as a last resort.
- Pages have names: the Steps card groups steps under **Dashboard page** / **Login page** with the route below, and a
  step that navigates shows a green *→ opens the Login page* chip. Times read "3s ago".
- Logs → Actions: plain sentences in the regular font (past tense: *Clicked …*, *Chose …*), navigation with the route
  on a second line, and no duplicate "Submitted form" right after clicking Login. Same in logs.html.
- Fixed: a link inside a hidden menu in the same list item was used as the item's name ("for “Logout”").

## 0.10.0 — Activity logs

- **Logs tab.** A new *Report | Logs* switch under the header. Logs shows what happened in the tab, live: every
  console message (errors, warnings, info, log), every network request (fetch/XHR plus the page, scripts, styles,
  images and fonts — method, status, time, type, size) and your actions (clicks, typing, dropdowns, keys, submits,
  page loads, back/forward and in-app navigation). Tabs *All / Console / Network / Actions* with counts, filters
  (Errors, Warnings, Fetch/XHR, Doc, Failed, Clicks, Navigation…), search, origin chips, details on click, Pause,
  Copy and Clear. The Logs button shows a red count of errors and failed requests.
- **logs.html attached to every Jira bug** (switch it off, or download it, under *Log attachments* on Review): one
  self-contained page with the report, the screenshots or the recording, and a merged timeline. With a recording,
  markers sit under the video and clicking a line jumps the video to that moment; a recording too large to embed
  can be opened from the attached file. *Copy as Markdown* copies the report. Not added when nothing was recorded.
- **Privacy.** Recorded on the same allowed sites as step recording, and masked in the page before it is stored:
  sensitive URL parameters → REDACTED, tokens / JWTs / Bearer values / password=… → [redacted], emails and long
  numbers masked. Request and response bodies, headers, cookies and storage are never read. Session-only; deleted
  when the tab closes. *Clear history* now clears steps and logs together.
- **New look.** Softer, BugShot-inspired styling in the Reflections colours: segmented tabs with count badges,
  raised rounded cards, rounded buttons and fields, search boxes with an icon, and a switch control. The Capture →
  Review → Done flow is unchanged.
- Settings → General: "Step recording" is now **Steps and logs** ("Record steps and logs").

## 0.9.8

- **Powered by Reflections:** a quiet line with the official Reflections logo at the end of the Capture, Review and
  Done screens (below the action buttons, never pinned over content), and an **About** line at the bottom of
  Settings: "R.Bug Assist 0.9.8 · Powered by Reflections". The logo's lettering is dark in light mode and white in
  dark mode; it links to reflectionsglobal.com in a new tab and reads as "Powered by Reflections" to screen readers.
  Jira bugs and the recorder window are unchanged.

## 0.9.7

- Renamed to **R.Bug Assist**: Chrome's extensions page and toolbar tooltip, the side-panel header, the recorder and
  microphone windows, keyboard-shortcut names, messages, and the "Drafted with R.Bug Assist" line in Jira bugs. The
  logo, settings, profiles and saved keys are unchanged.

## 0.9.6

- Fixed: **Additional Notes** could be missing from the Jira bug. Two causes: the AI often left the field empty
  (an empty section is skipped), and profiles whose template didn't list "Additional Notes" dropped it even when it
  was filled. Now the AI always writes additional notes (frequency, scope, workaround, related errors, test data, or
  what wasn't checked), and any filled section the template leaves out — Additional Notes, Test Data, Environment… —
  is added after the template's own sections, so nothing you reviewed is lost.

## 0.9.5

- New **Issue description** under the Summary on the Review screen: a plain-language explanation of the bug (the
  situation and data involved, what happens and why it's wrong, then side effects and impact), written by the AI and
  editable. In Jira it opens the description under an **Issue** heading, before Preconditions and Steps. A profile
  template that lists an "Issue" or "Description" section places it there instead. *Fill manually* starts it from
  your note.

## 0.9.4

- Fixed screen recording after 0.9.3: when the panel reopened after a recording, it could attach itself to the
  recorder pop-up window (the last focused window) instead of the browser window it belongs to. The recording then
  didn't show, and the next Start recording / Capture used the closed recorder tab. The panel now always uses its own
  window's active tab, and moves on if the tab it was on is closed.

## 0.9.3

- Fixed: switching to another tab made the screenshot (and the rest of the bug) disappear from Bug Assist. The bug
  in progress now belongs to the browser window, like the side panel: switching tabs keeps screenshots, recording,
  note and draft. Capture / Add screenshot and the Steps card use the tab you're on, so screenshots from several
  tabs end up in one bug. A note says when you're on a different page from the last capture. Drafts started in
  older versions are carried over.
- The panel now only follows tab switches in its own window (not in other Chrome windows).

## 0.9.2

- Removed the **Preconditions** field from the Capture screen (the AI still fills Preconditions on the Review screen,
  where you can edit them).
- Dropdowns keep one line: long choices such as a project name or "Bug is blocked by stories" end in "…" instead of
  wrapping and making the field taller; the text is vertically centred and the chevron always sits on the right. The
  full choice shows on hover and in the open list. Keyboard and screen-reader behaviour is unchanged.

## 0.9.1

- Removed **Module** and **Severity** from the bug: they're no longer on the Review screen, asked of the AI, written
  into the Jira description or sent as Jira fields. Severity rules are gone from profiles (and from the AI profile
  draft). Profile modules stay as application areas: the AI starts the summary with one (`[Mini cart] …`) and that
  area's Jira component is still set.
- **Priority** moved to the **Jira** section, next to Project and Issue type. It shows the chosen board's own
  priorities and is hidden when the board's create screen has no Priority field.
- A board that requires its own Severity (or any other) field asks for it in the Jira section like other required
  Jira fields.
- Priority matching prefers whole words ("High" → "P2 - High", not "P1 - Highest").

## 0.9.0 — Navigation step recording

Implements "Feature Requirement: Navigation Step Recording for Bug Reports".

- **Capture (FR-1..7, FR-9):** per-tab trail of page loads (navigation type, referrer), SPA route changes
  (pushState / replaceState / popstate / hashchange), clicks, field changes, dropdowns, checkboxes, Enter/Escape and
  submits, plus failed requests and console errors — the last 10 minutes or 400 events. Elements are described by
  role, visible name, context (navigation, dialog, menu, list item) and a stable selector preferring
  `data-testid`. Optional app context from `window.bugAssistContext`. Batched every 1 s / 25 events; survives
  reloads and service-worker restarts.
- **Recording controls (FR-10..12):** Start/Stop recording (never time-trimmed), STEP badge, Pause capture,
  Clear history. The report flow (Draft with AI / Fill manually) stops a running recording.
- **Steps card (FR-14..19):** typing merged into the final value, double clicks and query-only URL changes dropped,
  navigations attached to the action that caused them, record ids as patterns (/orders/:id); grouped by page with
  time before the report and red error chips; Start here / Include with live numbering; warnings when the steps
  don't reach the page or older history was dropped.
- **Report fields (FR-20):** optional Expected result and Preconditions on the Capture screen (summary/actual come
  from "What went wrong?"); preconditions include the app context.
- **AI (FR-21..23):** structured payload (schemaVersion 1) plus rules: no invented steps, preconditions always
  filled, uncertainties as "Open question: …". *Copy report data*, *Copy steps* on Review, and *Copy AI prompt*
  when AI drafting is off. Fill manually turns the selected steps into Steps to reproduce.
- **Privacy (NFR-1..6, NFR-12):** secrets → [redacted], personal fields → [masked: kind], emails and 9+ digit
  numbers scrubbed everywhere, sensitive URL parameters → REDACTED; masked inside the page before anything is
  stored; session storage only, deleted on tab close.
- **Sites (NFR-7, AC-11):** profile URL patterns with page access plus sites turned on from the Steps card; Settings
  → General → Step recording.
- Adapted to the side panel: the review lives in the panel's Steps card rather than a separate tab, and Alt+Shift+B
  opens it. Not in this release: inferred navigation from past reports (FR-24, "Could").

## 0.8.1

- Fixed the Box tool: dragging up or to the left showed nothing until you let go (Konva doesn't draw a rounded
  rectangle with a negative width/height). The box now shows in every direction while you drag. Corners are square,
  matching the attached PNG exactly.
- Arrows, boxes and drawings are a little thicker on large screenshots (about 1/250 of the image width), so they're
  easier to see in the panel and in Jira.

## 0.8.0

- **Multiple screenshots.** "Add screenshot" captures another view (up to 10). Thumbnails switch between them; each
  has its own annotations and its own Remove. All of them go to the AI draft and are attached to the Jira bug as
  `screenshot-1-of-3-….png`, `screenshot-2-of-3-….png`… A recording frame ("Use a frame") is added as one more
  screenshot. Images are kept in IndexedDB (not session storage), so several full-size screenshots fit; drafts from
  0.7 with one screenshot are moved over automatically. Quick repeated captures wait for Chrome's
  2-per-second capture limit instead of failing.
- **Bug Assist reopens after a recording.** Stopping with Alt+Shift+S or the recorder window's "Stop and save"
  reopens the side panel straight away. Chrome doesn't let extensions open the panel on their own, so when you stop
  with Chrome's "Stop sharing" bar the recorder window comes to the front with an "Open Bug Assist" button
  (focused — press Enter) instead of you having to find the toolbar icon.

## 0.7.0

- Fixed "The priority selected is invalid": Severity and Priority options now come from the chosen Jira project and
  issue type (createmeta) instead of a fixed list. Until a project is chosen and its options have loaded, both
  dropdowns are disabled ("Choose a project first" / "Loading options…"); switching project reloads them.
- The AI's generic suggestion (e.g. High, Major) is mapped onto the board's own options — exact name, then similar
  name ("S2 - Major"), then the same level on the scale (High → P2 of P1–P4) — with an "AI suggested …" hint when
  it changed. You can always pick another option.
- Severity is written to the board's own Severity field: the profile's field map (`severity=customfield_…`) if set,
  otherwise a custom select field named like "Severity" is detected automatically. Boards without one keep the
  generic list and the value goes in the description only. Priority is hidden ("Not used on this board") when the
  board's create screen has no Priority field.
- An old Jira error on Severity/Priority clears as soon as you pick a new option.

## 0.6.4

- Security: cleared all 17 `npm audit` advisories (10 moderate, 4 high, 3 critical). All were in the build and test
  tools, not in the extension itself. Upgraded Vite 6.4 → 7.3.8, @vitejs/plugin-react 4.7 → 5.2, @crxjs/vite-plugin
  2.2.1 → 2.7.1 (patched Rollup), Vitest and coverage 3.2 → 4.1.12 (patched tinypool), PostCSS 8.5.6 → 8.5.33,
  typescript-eslint 8.46 → 8.74 (patched minimatch). Added package-lock.json for npm users. `npm audit` and
  `pnpm audit` both report 0 vulnerabilities.

## 0.6.3

- Dropdowns: the arrow now has 12 px of space on its right and 12 px between it and the text, and turns over when
  the list is open. The open list uses our style instead of the system blue: hovered or keyboard-focused options are
  black with white text (white with black text in dark mode), the chosen option is bold with a tick, and the list
  has a thin border and square corners. Searchable pickers (stories, assignee) use the same highlight.
  (Uses Chrome's customizable select, Chrome 135+; older Chrome keeps the native list.)

## 0.6.2

- Buttons and form fields now follow the reflectionsglobal.com Contact Us form: main buttons are black (#131313)
  with white text, 13 px semibold, 2 px corners (white with black text in dark mode so they stay visible); inputs
  are 40 px tall, flat and square-cornered; field labels are 13 px medium grey (#666666); cards are flat with no
  shadow. The selected annotation tool uses the same black style. The near-black header and green accents stay.
- Accessibility scan now scrolls to the end of each screen first so the sticky action bar isn't counted as covering
  the content beneath it.

## 0.6.1

- Theme matched to reflectionsglobal.com: near-black header bar (#131313) in both light and dark mode, the site's
  neutral greys (#F5F6F6, #E9E9E9, #5B5B5B, #AAAAAA) instead of tinted ones, logo green #71B62D for main buttons,
  accent green #6CBD45 and lime #84CC16 for selected states and focus in dark mode, slightly squarer corners, and
  sentence-case section titles like the site.

## 0.6.0

- New brand theme across the side panel, recorder window and microphone page: Reflections green (#71B62D) and
  near-black (#1F1F20 / #121313), Figtree typeface (bundled, works offline), green accent bar on the header, green
  primary buttons with dark text, green selected states, steps, links and focus rings; warmer neutral greys in light
  mode and a near-black dark mode.
- Every colour pair re-checked for WCAG 2.2 AA in light and dark (axe passes on all scanned screens).

## 0.5.0

- Renamed to **Bug Assist** with a new logo: a green ticket with a bug on it (the bug becomes a Jira ticket). New
  toolbar/store icons (16, 32, 48, 128 px), window titles, tooltip and the "Drafted with Bug Assist" footer in Jira.

## 0.4.0

- **Remove the screenshot**: a *Remove* button next to Re-capture. Reopening the panel no longer captures again
  automatically once you've removed it (auto-capture runs once per draft).
- **Start over**: header button (with confirmation) that discards the screenshot, recording, note and draft for the tab.
- **Move annotations**: new *Move* tool — drag any annotation; with the Text tool you can drag labels directly. Keyboard
  alternative: pick the annotation in *Selected annotation*, then arrow keys (Shift = bigger steps) or the move
  buttons; *Edit text* changes a label; Delete removes it. Changing the colour recolours the selected annotation.
- **Panel kept out of recordings**: recording now runs in a small recorder window (it shows Chrome's picker, then
  minimises). When you record a window or the entire screen the side panel closes itself; reopening it pauses the
  recording so the panel is never filmed, with *Resume and hide panel* / *Stop and save*. The toolbar icon shows
  REC / ❚❚ while recording, and **Alt+Shift+S** stops it. Tab recordings never include the panel.
- **Link several Jira stories**: pick any number of stories (shown as removable chips); each link is created once and
  a retry only re-tries the links that failed.
- Fix: clicking the story/assignee search box again re-opens the list.

## 0.3.0

- **Draft a profile with AI**: in the profile editor, describe the application in a few sentences; optionally include the
  current page address and screenshot. The AI fills in the name, URL patterns, application context, glossary, modules
  (matched to the Jira project's components when a project key is set), environments, severity rules, bug template and
  labels. A summary shows what was filled, what the AI assumed and what you still need to add; **Undo AI changes**
  restores the previous form. Jira ids, field maps and fixed fields are never changed. Nothing is saved until you click
  Save profile.
- **Responsive layout**: works from 320 px (or 400 % zoom) up to a full browser tab. Wide panels use two columns
  (screenshot | recording + description; bug details | Jira), profile and settings forms use two columns, content is
  centred with a max width, and there is no horizontal scrolling at any width (tested 320–1440 px).
- "Create profile" and "Switch provider" now open the right Settings tab.
- Internals: one generic structured-output call for all AI features (bug drafts and profiles) with the same
  validation + one repair retry.

## 0.2.1

- A screenshot and a recording are both optional: *Draft bug with AI* now works from the tester's note alone
  (the prompt tells the model no screenshot is available), and *Fill manually* works on any page.
- Capture problems are shown as a calm notice explaining you can continue without a screenshot.

## 0.2.0

- **Screen recording**: record a tab, window or the entire screen (Chrome picker), optional microphone narration and
  tab/system audio, pause/resume, no length cap. Preview in the panel, use any frame as the screenshot, and the video
  (MP4 when supported, otherwise WebM) is uploaded to the Jira issue. Stored in IndexedDB, cleared on browser restart.
- **UI refresh**: design tokens, automatic light/dark theme, card sections, icons, step indicator (Capture → Review → Done),
  sticky action bar, clearer status banners and progress.
- **Accessibility (WCAG 2.2 AA)**: skip link, landmarks and a focused screen heading on every step; error summary that
  links to each invalid field; required fields marked in text; 32–36 px targets; two-click alternative to dragging in
  the annotator; colour picker as a labelled radio group; live announcements for annotation, recording and submit
  progress; reduced-motion support; focus never hidden behind sticky bars; axe-core scans in light and dark mode in CI.
- New permission: `desktopCapture` (screen recording picker).

## 0.1.1

- Capture errors now explain the cause (protected Chrome page, missing tab access, policy block) and show Chrome's technical message
- New opt-in "Allow capture on all sites" button when Chrome has not granted tab access
- Auto-capture runs only for the tab the panel was opened on

## 0.1.0 — Phase 1 MVP

- M1 Scaffold: Vite + CRXJS MV3 project, side panel, typed message router, lint/test/CI (FR-1)
- M2 Settings & storage: encrypted secrets (AES-GCM, PBKDF2 310k), Test connection for Jira and LLM (FR-28, SEC-1, SEC-2)
- M3 Capture & annotate: visible-tab PNG, page context, annotator with irreversible blur, undo/redo, session autosave (FR-2, 3, 6, 9–11, 19)
- M4 Profiles: CRUD, URL match patterns, default profile, environment resolution, runtime content-script registration (FR-29)
- M5 AI draft: OpenAI + Anthropic adapters, prompt builder, Zod validation with one repair retry, cancel/timeout, review form, manual mode (FR-12–14, 16, 17)
- M6 Jira: projects, issue types, createmeta field mapping, assignee and story pickers, link types, ADF description, create → attach → link with per-step retry (FR-20–24, 27)
- M7 Hardening: error states, runtime permission requests, CSP, accessibility labels/focus, Playwright E2E (happy path, LLM error, Jira 400, attachment failure, draft persistence)
