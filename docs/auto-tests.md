# Auto tests — design

> Status: **In build**, 2026-12-11. J1 (script language), J2 (Playwright runner), J3 (auto tests: storage, scheduling, results, secrets, API), J4 (the UI), J5 (production runner: job queue, browser workers, artefact storage, failure videos, retention), J6 (Describe it), J7 (Record it), J8 (Fix it) and J9 (triage before alerts) are built, on Anthropic as the first provider. Next: moving AI jobs and recordings onto the workers, and running the evaluation set (§6.6) to rate models.
> Decision record: ADR-018 in `docs/decisions.md`. Milestones: `docs/roadmap.md` → Auto tests.

## 1. What it is

An HTTP monitor answers "is the site up?". An **auto test** answers "can a
customer actually do the thing?": open the shop, search, add to basket, reach
checkout, log in. Ferrit runs the auto test in a real browser (Playwright,
Chromium) on a schedule, and reports which step broke, why, and what the page
looked like when it did.

Auto tests are written as a **plain-English script**, one action per line:

```text
# Find a product
Go to https://shop.example.com
Accept cookies
Type "running shoes" into "Search"
Press Enter
Expect to see "results"

# Add it to the basket
Click the first link "Running shoe"
Select "UK 9" from "Size"
Click the button "Add to basket"
Expect "Basket" to contain "1"

# Log in
Go to /account
Type "{{secret.SHOP_EMAIL}}" into "Email"
Type "{{secret.SHOP_PASSWORD}}" into "Password"
Click "Sign in"
Expect the URL to contain "/account/overview"
```

A script is what a person would write in a bug report, and it runs as written.

**Nobody has to write it by hand.** There are three ways to build an auto test,
from least to most hands-on, and a user moves down only as far as they want:

1. **Describe it (AI-first, the default).** Give a start URL and the goal in
   plain English — *"search for running shoes, add a pair in size 9 to the
   basket, and check the basket shows one item"*. Ferrit's AI opens the site,
   works out the steps, and hands back a script that has already passed once (§6.2).
2. **Click through it.** If the AI's version isn't right, or the user would
   rather show than tell, they record the auto test by clicking through the site;
   each action becomes a line (§6.3). **Pick on page** does the same for a single
   line: click the element in the live page and that line's target is rewritten.
3. **Edit it by hand.** Every line stays editable in the script editor. A target
   can be the visible name (`Click "Add to basket"`) or, when the user wants
   precision, a selector they paste in: `Click css "button[data-test=add]"` or
   `Click xpath "//form//button[2]"` (§3.3).

All three produce the same script, so they mix freely: describe an auto test, fix
one step by clicking it, and pin another to a selector. The script is the
reviewed, editable, deterministic result: what runs on the schedule is exactly
what the team saw.

## 2. User experience goals

1. **Readable by anyone on the team.** No JSON, no selectors needed. Targets are
   what a person sees: a button's label, a field's label or placeholder, a link's text.
2. **Forgiving to write.** Verbs have common synonyms (`Go to` / `Open` / `Visit`),
   case doesn't matter, quotes are optional when the line is unambiguous, and
   "smart quotes" pasted from a document work.
3. **Instant feedback while typing.** The parser is pure code in `domain/`, so the
   editor runs it on every keystroke and underlines problems with the line number,
   what's wrong, and a suggestion (`Unknown action "Clik". Did you mean "Click"?`).
4. **Failures explained in the script's own words.** Never "Timeout 30000ms
   exceeded". Instead: `Step "Log in", line 15: couldn't click "Sign in": a button
   called "Sign in" is on the page but covered by a cookie banner`.
5. **Evidence with every failure.** A screenshot at the moment of failure, the
   page URL and title, console errors, and failed network requests, attached to the
   result. Typed secrets are masked in screenshots.
6. **Try before you schedule.** A "Run now" button runs the draft once and shows
   each step's result live, so an auto test is known to pass before it starts alerting.
7. **Precision when it's wanted, never required.** Describing and clicking need
   no selectors. Users who want exact control can still paste a CSS or XPath
   selector into any line: `Click css ".product-card .add"`.

## 3. The script language (v1)

### 3.1 Lines

| Line | Meaning |
| --- | --- |
| `# Log in` | Starts a **step** named "Log in". Results are grouped by step. Before the first heading, actions belong to an unnamed first step. |
| `// note` | A comment; ignored. |
| blank | Ignored. |
| anything else | One **action**. |

### 3.2 Actions

Words in *italics* are alternatives the parser also accepts.

| Action | Examples |
| --- | --- |
| **Go to** a URL (*open, visit, navigate to*) | `Go to https://shop.example.com` · `Go to /basket` (relative to the first URL) |
| **Go back / Go forward / Reload** (*refresh*) | `Go back` · `Reload the page` |
| **Click** a target (*tap*) | `Click "Sign in"` · `Click the link "Basket"` · `Double-click "Item"` |
| **Hover** over a target | `Hover over "Account"` |
| **Type** text into a field (*enter, fill … with*) | `Type "hello" into "Search"` · `Fill "Email" with "{{random.email}}"` |
| **Clear** a field | `Clear "Search"` |
| **Select** an option (*choose*) | `Select "UK 9" from "Size"` |
| **Check / Uncheck** a box (*tick, untick*) | `Check "Remember me"` · `Untick "Newsletter"` |
| **Press** a key | `Press Enter` · `Press Control+A` |
| **Wait** | `Wait 2 seconds` (max 10) · `Wait for "Results" to appear` · `Wait for "Loading" to disappear` |
| **Expect** (*verify, make sure, check that, assert*) | see 3.4 |
| **Accept cookies / Reject cookies** | Answers the cookie banner from known consent managers. Passes with a note if no banner showed. |
| **Take a screenshot** | `Take a screenshot` · `Take a screenshot called "basket"` |
| **Remember** a value | `Remember the text of "Order number" as order` → usable later as `{{order}}` |

### 3.3 Targets

| Written as | Finds |
| --- | --- |
| `"Sign in"` | By what a person sees, in order: a button, link, or other control with that accessible name; for typing, a field with that label or placeholder; otherwise visible text. |
| `the button "Sign in"` · `the link …` · `the field …` · `the checkbox …` · `the heading …` · `the image …` · `the text …` | Only that kind of element. |
| `the second link "Read more"` · `the last …` · `the 3rd …` | A specific match when several exist. |
| `css ".btn-primary"` · `xpath "//nav/a[2]"` | A selector, pasted in by the user. |
| `"Add to basket" using css "button[data-test=add]"` | **Pinned:** matched by the selector, but shown and explained by its readable name ("couldn't click "Add to basket": …"). Works with kinds and ordinals: `the second button "Add" using xpath "//form//button"`. |

Text matching ignores case and surrounding whitespace, and prefers exact matches
over partial ones. When several visible elements match and no ordinal is given,
the first is used **and the result records a warning** saying how many matched,
so ambiguity is visible instead of silent.

### 3.4 Expectations

```text
Expect to see "Welcome back"
Expect not to see "Something went wrong"
Expect "Basket" to contain "1"
Expect the button "Pay now" to be enabled        (visible, hidden, enabled, disabled, checked)
Expect the title to contain "Checkout"           (be, contain)
Expect the URL to contain "/checkout"            (be, contain, match /regex/)
```

### 3.5 Values and variables

- Text values are quoted. `{{name}}` inserts a variable.
- `{{secret.NAME}}` — a team secret (stored encrypted, never shown in results,
  masked in screenshots, redacted from logs).
- `{{random.email}}`, `{{random.number}}`, `{{random.text}}` — fresh per run.
- `{{today}}` — today's date, `YYYY-MM-DD`.
- `{{order}}` — a value saved earlier with `Remember`.

### 3.6 Auto test settings (outside the script)

Things about *how* to run, not *what* to do, live in the auto test's settings so the
script stays readable:

| Setting | Default | Notes |
| --- | --- | --- |
| Browser | Chromium | Firefox or WebKit (Safari's engine), where the runner offers them. |
| Device | Desktop (1920×1080) | Laptop (1366×768), Tablet, Mobile (390×844, touch, mobile user agent; Firefox has no mobile mode, so it gets the screen size and touch only). |
| Network | Fast | Also "4G" and "Slow 3G" throttling, to catch pages that only break on slow connections. |
| Close pop-ups automatically | On | Known newsletter / discount / chat pop-ups from a curated list are closed when they appear, and each one is noted in the result. Cookie banners are not included (see §5.8). |
| Block requests to | — | Domains or patterns (e.g. analytics, ads) so an auto test tests the site, not third parties. Blocked requests are listed in the result. |
| Extra headers / basic auth | — | For staging sites; values may use `{{secret.NAME}}`. Basic auth is sent only to the auto test's own site. |
| Timeouts | 15s per action · 2 min per run | Per-auto test override within limits (§5.6). |

## 4. How it runs

```
domain/autotest/          Script AST (Schema), parser, describe-back, result model, pure rules
application/             AutoTestService (CRUD, validation, scheduling), BrowserRunner port,
                         CheckerService runs auto tests like HTTP ones
adapters/browser/        PlaywrightBrowserRunner: resolves targets, runs actions, explains failures
ui/                      Script editor with live parse feedback, "Run now", step-by-step results
```

- An auto test is a monitor with `kind: "auto_test"`, a `script` and
  `autoTestSettings`; its URL is the script's first `Go to`. Scheduling, status,
  uptime and alerting reuse the HTTP monitor machinery: each run is one check
  result (pass/fail, duration, a one-line summary), and the step-by-step result
  and screenshots are stored beside it.
- On each tick, HTTP checks run in turn; a due auto test is **claimed** (its next
  run time moves on first, so it can't start twice) and run in the background,
  limited by the runner's `maxConcurrentRuns`. A runner fault (the browser
  wouldn't start) records nothing against the monitored site.
- Secrets used by a script (`{{secret.NAME}}`) are read and decrypted only for
  that run. They're stored with AES-256-GCM, bound to their team and name, and
  can be written and deleted but never read back through the API.
- The parser is shared: the UI validates as you type, the API validates on save,
  and the runner refuses a script that doesn't parse.
- Locally, `pnpm dev:api` runs auto tests in-process. In production, browser runs
  move to their own worker (container) so a heavy page can't stall HTTP checks.
- **Engines and concurrency are runner settings.** Each runner is configured
  with the engines it offers (Chromium, Firefox, WebKit; each starts on first
  use and stays running) and `maxConcurrentRuns`, the number of auto tests it runs
  at once (each in its own browser context). Further runs queue. Size it to the
  machine — roughly one run per CPU core and 1 GB of memory, e.g. 3 on a
  4-core, 4 GB server — and scale out by adding runners.

## 5. Principles for the runner

These are the rules the browser runner is built and reviewed against.

1. **Let Playwright wait.** Locator actions already wait for an element to be
   attached, visible, stable, enabled and not covered. No hand-written retry
   loops, polling sleeps or "click it with JavaScript instead" fallbacks.
2. **Wait for the page after anything that can navigate.** Go to, Click, Press
   Enter, Go back/forward and Reload wait for `domcontentloaded` (configurable to
   `load`). If nothing navigated, the wait returns immediately.
3. **Explain every failure.** When an action fails, check the page and say which
   target failed and why, in this order: not found · found but hidden · found but
   disabled · read-only (typing) · covered by another element · removed from the
   page · page didn't respond within *n*s. Name the closest visible match when
   nothing matched.
4. **Never turn a failure into a success.** A wait that runs out fails. A select
   that matches no option fails. A value is matched in full (only the *report* is
   shortened). No hidden "recovery" that reports a pass.
5. **Nothing silent.** Anything the runner does that the script didn't say
   (dismissing a known popup, picking the first of several matches, following a
   redirect) is recorded in the result as a note.
6. **Bounded time.** Per-action timeout 15s, navigation 30s, whole auto test 2
   minutes by default (max 5). On the overall limit the browser is closed and the
   run fails with the step it was on.
7. **A clean browser every run.** A fresh browser context per run (no cookies,
   storage or cache carried over); the browser process may be reused. A real
   Chrome user agent, not `HeadlessChrome`.
8. **Cookie banners are the script's choice.** `Accept cookies` / `Reject cookies`
   act on a curated list of consent managers with trusted (real) clicks. The
   runner never answers a consent banner on its own, because accepting or
   rejecting changes what the site loads. When a banner blocks an action, the
   failure says so and suggests adding `Accept cookies`. Marketing pop-ups are
   different: with the setting on, known ones are closed automatically and noted
   (§3.6), so a random discount modal doesn't fail an auto test.
9. **Secrets stay secret.** Secret values are resolved only inside the runner,
   masked in screenshots, and replaced by `{{secret.NAME}}` in every report, log
   and error.
10. **Small, honest artefacts.** Screenshot on failure (and on request), console
    errors, and failed/cancelled requests with their status. A full HAR and a
    video of the run are optional and only kept for failed runs. Results are
    plain JSON with no raw control characters.
11. **Tested without the internet.** The runner's tests drive a local fixture site
    served from the test process, so every principle above has a test that fails
    when it's broken.

## 6. AI authoring

### 6.1 Principles

1. **AI writes the script; the script runs the monitor.** The model is used when a
   auto test is created, recorded or repaired, never in the scheduled run. A check
   must do the same thing every time, cost the same every time, and not send
   customer pages to a model every few minutes.
2. **Nothing the AI writes is trusted until it runs.** Every script or fix it
   proposes is parsed by the same parser and run once by the same runner before a
   person sees it as "ready".
3. **A person decides every change to a live monitor.** The AI proposes; the
   user accepts, edits or rejects. The one exception is an auto test whose owners
   opt in to auto-applying verified fixes (§6.4a): even then, only edits that
   pass two replays are applied, the team is told, and Undo is one click.
4. **The AI never sees secret values.** It writes `{{secret.NAME}}`; the runner
   substitutes the value, and screenshots it receives mask those fields.

### 6.2 Describe it (agent authoring)

The user gives a start URL and a goal in plain English, plus optional hints
("use the test account", "pay with the test card"). An agent then works through
the site with three tools, all executed by Ferrit's own runner:

| Tool | Does |
| --- | --- |
| `look` | Returns the page's accessibility snapshot (roles, names, states — compact text) plus the URL and title; optionally a screenshot when layout matters. |
| `run_line` | Runs **one script line** (`Click "Add to basket"`) in the live browser and returns the result: success, or the runner's plain-English failure explanation, plus the new snapshot. |
| `submit_script` | Hands back the finished script with a short summary and any assumptions. Ferrit parses it; parse issues come straight back to the agent to fix. Then it is replayed from a fresh browser, and a failure comes back too. |

Because the agent can only act by running script lines, the script it submits
is made of lines that have already worked in a real browser. The parser's
line-numbered issues and the runner's failure explanations double as the
agent's feedback, so the same work that makes errors clear for people makes the
agent better.

The user watches it happen: each line appears in the editor as it succeeds, with
the agent's short progress notes. They can stop it, edit a line, or add a hint.
The result opens in the editor as a draft with its first passing run attached;
saving it is the user's decision.

### 6.3 Record it (recorder)

"Record" opens the site in a browser streamed into Ferrit. Each click, typed
value, selection and key press becomes a script line straight away, written in
terms of the element's accessible name (`Click the button "Add to basket"`),
with `css` only when an element has no usable name. Recording is deterministic
and needs no AI.

When recording stops, the AI tidies the draft (optional, one request): groups
lines into named steps, adds the expectations a reviewer would want (`Expect to
see "Order confirmed"`), turns typed passwords and emails into
`{{secret.NAME}}` / `{{random.email}}` with a prompt to save the secret, and
removes accidental clicks. The tidied draft is replayed before it is offered.

### 6.4 Fix it (repair suggestions)

When an auto test starts failing, the result page offers **Suggest a fix**. The AI
gets the script, the failing line, the runner's explanation, and the page
snapshot and screenshot at the failure, and proposes a minimal change (for
example a button renamed from "Add to bag" to "Add to basket"). Ferrit shows it as
a diff, replays the changed script, and the user applies it or not. If the site
is simply broken, the right answer is "no fix — the site is failing", and the
suggestion says so instead of papering over an outage.

### 6.4a Triage on repeated failures (alerting)

When an auto test fails **twice in a row** (the same rule that triggers an alert),
Ferrit sends the AI to inspect the failure *before* the alert goes out, using
the same inputs as "Suggest a fix" plus the two failed runs. It answers one
question: **did the site break, or did the script go stale?**

| Verdict | What happens | What the alert says |
| --- | --- | --- |
| **Script drift** — the site works but changed (a label renamed, a step added, a field moved) | The AI proposes a minimal edit; Ferrit replays the edited script from a fresh browser. Only an edit whose replay **passes** counts. | "*Checkout auto test* failed because the site changed: the button **Add to bag** is now **Add to basket**. A fix passed a test run." With **Apply fix** / **Review** links. |
| **Genuine failure** — the site is broken (an error page, a 5xx, a missing product, a payment step that never answers) | No edit. The evidence is attached. | "*Checkout auto test* is failing: the basket page returns *500 Internal Server Error*." Marked as a site problem. |
| **Unclear** — no edit passes and the evidence isn't conclusive, the triage ran out of time, or the team has no AI key | The normal alert, unchanged. | The usual failure alert, with the runner's explanation. |

Rules that keep triage honest:

- **Alerts are never held back for long.** Triage has a short time limit (about
  two minutes). If it isn't done in time, the plain alert goes out and the
  verdict follows as an update to the same alert.
- **A fix can't hide an outage.** Edits may only change how the auto test finds
  and drives the site (targets, step order, waits). An edit that removes or
  weakens an expectation (`Expect to see "Order confirmed"`) is never proposed
  as drift: if the expected outcome no longer happens, that's a genuine failure.
- **Approval by default; auto-apply by choice.** By default a passing fix waits
  for one click (from the alert email or the app). An auto test can opt in to
  **apply verified fixes automatically**: the edit is applied only after it
  passes two replays, the team is told what changed, every version is kept, and
  **Undo** restores the previous script in one click.
- **Once per incident.** Triage runs once when an auto test starts failing, not on
  every failed run after that, so a long outage doesn't spend the team's tokens
  repeatedly.
- **Runs on the team's own key** (§6.5) and appears in the run history with the
  model used and its token count.

### 6.5 How it's built: any model, the team's own key

Ferrit doesn't sell AI usage. Each team connects **its own provider account**
(bring your own key) and picks the model; Ferrit charges only for the
infrastructure it runs (browsers, checks, storage — see `docs/pricing.md`).
Without a key, everything except the AI features still works, including the
recorder.

- **One port, many adapters.** AI features depend only on the provider-neutral
  `LanguageModel` service (`src/application/ai/LanguageModel.ts`): one "chat with
  tools" call with text, images, tool calls and tool results. An adapter per
  provider (`src/adapters/ai/…`) translates it to that provider's API.
  `ModelProviders` (`src/application/ai/ModelProviders.ts`) turns a team's saved
  choice and key into a `LanguageModel`, and the feature receives it by
  dependency injection:

  ```ts
  const model = yield* (yield* ModelProviders).connect(settings.choice, settings.key)
  yield* authorAutoTest(goal).pipe(Effect.provideService(LanguageModel, model))
  ```

  Tests inject a scripted fake (`test/test-layers/FakeLanguageModel.ts`), so the
  agent loop is tested without any provider.
- **Providers:** Anthropic (Claude), OpenAI, Google (Gemini), and any
  OpenAI-compatible endpoint (gateways and self-hosted servers). Which adapters
  are compiled in is a wiring decision; the settings page lists what's available.
- **Models are rated, not restricted.** A team may pick any model its provider
  offers. Ferrit labels each one from the evaluation set (§6.6): **Recommended**
  (passes it well; Claude Opus 5.5, `claude-opus-5-5`, is the first one
  evaluated), **Works**, or **Untested**, so a team knows what to expect before
  spending its own tokens.
- **Ferrit owns the agent loop.** The loop is written once against the port, so
  it behaves the same with every provider and can be watched and interrupted line
  by line. Provider-specific features are used inside adapters where available:
  prompt caching of the fixed instructions and tools, strict tool schemas, an
  effort or reasoning setting (`low` / `medium` / `high`, mapped to the nearest
  equivalent), and refusal fallbacks. The conversation is **only ever appended
  to**: earlier page snapshots stay as they were sent. Current models check
  that their earlier reasoning comes back unchanged (and drop or reject it
  otherwise), and an append-only history is also what keeps the prompt cache
  warm. Snapshots are capped in size instead, and turns are limited.
- **Keys are secrets.** Stored encrypted at rest (envelope encryption; a KMS key
  in production), decrypted only in the worker making the call, held as
  `Redacted` in memory so they never reach logs, and never sent back to the
  browser (shown as `••••1234`). "Test connection" checks a key on save. Keys
  are per team; removing one stops AI features at once.
- **Custom endpoints are guarded.** An OpenAI-compatible base URL must use
  https, and every call to it goes through the same private-address / metadata
  block as HTTP checks, so a key setting can't be used to reach Ferrit's own
  network.
- **Limits:** a cap on turns and tokens per authoring run, a hard wall-clock
  limit, and the auto test's own domain allow-list (the agent can't wander to other
  sites). Token spend is shown per run so teams can see what their provider will
  bill.
- **Privacy:** page snapshots and screenshots of the monitored site go to the
  team's chosen provider under the team's own agreement with it; secrets never
  leave Ferrit. The settings page says so.

### 6.5a How it's built: where the code lives

- `src/application/ai/authorAutoTest.ts`: the provider-neutral agent loop
  (`runScriptAgent`) and "Describe it"; `repairAutoTest.ts`: "Fix it" and the
  triage brief; `authoringPrompt.ts`: the fixed prompts and tools.
- `src/application/ai/AiJobService.ts`: authoring, fix and tidy-up jobs (run in
  the background, polled for progress, stoppable); `AutoTestTriage.ts`:
  triage once per incident, auto-apply after a second clean replay;
  `TeamAiService.ts`: Settings → AI.
- `src/application/autotest/RecorderService.ts` and
  `src/adapters/browser/recorder.ts`: the recorder;
  `ScriptHistoryService.ts`: script versions and Undo.
- `src/adapters/ai/AnthropicLanguageModel.ts`: the first adapter, on the
  official SDK. `src/domain/autotest/expectations.ts`: the rule that a fix
  never drops or weakens an expectation.
- Auto test runs go through the browser job queue to the workers (J5). AI
  jobs and recordings still live in the API server's memory and use its own
  browser; moving them onto the workers is the next step.

### 6.6 Evaluation

A set of goals against the local fixture sites (and a few public demo shops),
each with a known-good outcome, measures: auto tests authored that pass on replay,
turns and cost per auto test, and how often a fix suggestion matches the real
change. Every prompt or model change is checked against it before release.
`pnpm ai:eval` runs the authoring goals against the fixture shop on a real
model, with the team's key from `ANTHROPIC_API_KEY`; its result is what sets a
model's rating in `MODEL_RATINGS` (`src/domain/ai/ModelChoice.ts`).

## 7. Delivery slices

| Slice | Scope |
| --- | --- |
| **J1 Script language** | AST, parser with line-numbered issues and suggestions, describe-back, tests. Pure `domain/`. |
| **J2 Runner** | `BrowserRunner` port + Playwright adapter, target resolution, failure explanations, timeouts, artefacts; tests against a local fixture site. `pnpm autotest:run <file>` for local use. |
| **J3 Auto tests** | `kind: "auto_test"` monitors in the DB/API, scheduling through the checker, results stored per step, secrets. |
| **J4 UI** | Script editor with live validation, "Run now" with live step results, failure screenshots, result history on the monitor page. |
| **J5 Production runner** | Browser worker container, concurrency limits, artefact storage (S3), videos of failed runs, alerting on auto test failures. |
| **J6 Describe it** | Team AI settings (provider, model, encrypted key, test connection); the first provider adapter (Anthropic); agent authoring (§6.2) with `look` / `run_line` / `submit_script` and live progress; evaluation set and model ratings. Further adapters (OpenAI, Google, OpenAI-compatible) follow, each gated by the evaluation set. |
| **J7 Record it** | Recorder (§6.3) with optional AI tidy-up. |
| **J8 Fix it** | Repair suggestions on failing auto tests (§6.4). |
| **J9 Triage** | Automatic triage after two failures in a row (§6.4a): drift vs genuine failure, verified fixes in the alert, optional auto-apply with versioning and undo. Builds on J8 and the alerting work (roadmap step 5). |
| **J5b AI work on workers** | Describe it, Suggest a fix, tidy-up and recordings moved from the API process onto the job queue and workers, with their events in Postgres. |
| **J10 More AI providers** | OpenAI, Google and OpenAI-compatible adapters (§6.5), each rated by the evaluation set before it's listed. |
| **J11 Runner extras** | Closing known marketing pop-ups, network throttling, basic auth for staging sites (§3.6), Pick on page (§1), scrolling and hover in the recorder. |
| **J12 Eval in CI** | The evaluation set (§6.6) on a schedule, failing a prompt change that lowers the pass rate. |

## 8. Decisions on earlier open questions

- **JQ-1 Per-action timeout: 15 seconds**, overridable per auto test up to 30s.
  Long enough for slow pages; short enough that a broken step alerts quickly. Navigation 30s, whole run 2 minutes (max 5).
- **JQ-2 `Accept cookies` with no banner passes with a note.** Banners vary by
  region, returning visitors and A/B tests; a missing banner isn't a broken auto test.
- **JQ-3 Quotas: by auto test runs per month**, in the plan bands of
  `docs/pricing.md`, with a 5-minute minimum interval. AI usage isn't a Ferrit
  quota: teams use their own provider key.
- **JQ-4 Recorder: yes**, as slice J7, alongside AI authoring rather than after it.
