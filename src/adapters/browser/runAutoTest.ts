import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from "playwright"
import { Redacted } from "effect"
import type { PageLook, ResolvedRunOptions } from "../../application/autotest/BrowserRunner.ts"
import type { Action, AutoTestScript, Target } from "../../domain/autotest/AutoTestScript.ts"
import { describeAction, describeTarget } from "../../domain/autotest/parseAutoTestScript.ts"
import type { ActionResult, FailedRequest, AutoTestResult, Screenshot, StepResult } from "../../domain/autotest/AutoTestResult.ts"
import { MAX_EVIDENCE_ITEMS } from "../../domain/autotest/AutoTestResult.ts"
import { isoDay, makeRandomValues, maskSecrets, resolveVariables, type VariableSources } from "../../domain/autotest/variables.ts"
import { isPrivateHost } from "../../domain/SsrfGuard.ts"
import { answerCookieBanner } from "./consent.ts"
import { explainElementFailure, explainNavigationFailure, firstLine } from "./explain.ts"
import { closestVisibleName, isTimeout, resolveTarget, tooFewMessage, waitUntilGone, type Purpose } from "./targets.ts"

// Runs one parsed auto test in a fresh browser context (docs/auto-tests.md §5).
// Promise-based because Playwright is; the Effect boundary is
// PlaywrightBrowserRunner.ts.

export interface EngineDeps {
  readonly now: () => Date
  readonly random: () => number
  readonly signal?: AbortSignal
  /**
   * When set, `Go to` may only visit these hosts (and their subdomains). The
   * authoring agent gets the auto test's own site, so it can't wander off.
   */
  readonly allowedHosts?: ReadonlyArray<string>
}

/** Longest snapshot handed out; big pages are cut with a note, so one page can't flood a model's context. */
export const MAX_SNAPSHOT_CHARS = 12_000

/** Everything a run collects besides the per-action results. */
export type RunEvidence = Omit<AutoTestResult, "status" | "steps" | "failedLine">

/** A browser context that runs one action at a time. `runAutoTest` drives it through a whole script. */
export interface Engine {
  readonly runAction: (action: Action) => Promise<ActionResult>
  readonly look: () => Promise<PageLook>
  /** A screenshot of the viewport, with secret fields masked. */
  readonly screenshot: () => Promise<Uint8Array | undefined>
  /** Whether the run was stopped by its time limit or cancelled. */
  readonly stopped: () => "timeout" | "aborted" | undefined
  /** Collects the evidence and closes the context; with `keepVideo`, includes the recording. Call once. */
  readonly finish: (keepVideo?: boolean) => Promise<RunEvidence>
  /** The page actions run on now (it follows new tabs). For the recorder. */
  readonly page: () => Page
  readonly actionTimeoutMs: number
}

const hostAllowed = (host: string, allowed: ReadonlyArray<string>): boolean =>
  allowed.some((a) => host === a || host.endsWith(`.${a}`))

/** A failure already explained in the script's words. */
class ActionFailure extends Error {}

const HTTP_REASONS: Record<number, string> = {
  400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed",
  408: "Request Timeout", 410: "Gone", 429: "Too Many Requests", 500: "Internal Server Error", 501: "Not Implemented",
  502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout",
}

const statusLine = (status: number, text: string): string => `${status} ${text.trim() !== "" ? text : HTTP_REASONS[status] ?? ""}`.trim()

// --- devices --------------------------------------------------------------------

const DEVICE_CONTEXTS: Record<ResolvedRunOptions["device"], BrowserContextOptions> = {
  desktop: { viewport: { width: 1920, height: 1080 } },
  laptop: { viewport: { width: 1366, height: 768 } },
  tablet: { viewport: { width: 820, height: 1180 }, hasTouch: true },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
}

/** A normal Chrome user agent for this browser build: sites treat "HeadlessChrome" differently. */
const userAgentFor = (browserVersion: string, device: ResolvedRunOptions["device"]): string => {
  const major = browserVersion.split(".")[0] ?? "130"
  const engine = `AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0`
  if (device === "mobile") return `Mozilla/5.0 (Linux; Android 14; Pixel 8) ${engine} Mobile Safari/537.36`
  if (device === "tablet") return `Mozilla/5.0 (Linux; Android 14; Pixel Tablet) ${engine} Safari/537.36`
  const os = process.platform === "darwin"
    ? "Macintosh; Intel Mac OS X 10_15_7"
    : process.platform === "win32"
    ? "Windows NT 10.0; Win64; x64"
    : "X11; Linux x86_64"
  return `Mozilla/5.0 (${os}) ${engine} Safari/537.36`
}

// --- helpers ----------------------------------------------------------------------

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Re-reads a value until it satisfies `ok` or the time is up. For expectations only: actions rely on Playwright's waiting. */
const eventually = async <T>(read: () => Promise<T>, ok: (value: T) => boolean, timeoutMs: number): Promise<{ readonly ok: boolean; readonly last?: T }> => {
  const deadline = Date.now() + timeoutMs
  let last: T | undefined
  for (;;) {
    try {
      last = await read()
      if (ok(last)) return { ok: true, last }
    } catch {
      // The page may be mid-navigation; try again until the deadline.
    }
    if (Date.now() >= deadline) return last === undefined ? { ok: false } : { ok: false, last }
    await sleep(100)
  }
}

const normalizeText = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase()
const clip = (s: string, max = 100): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

/** How a target is named in notes and errors: `"Sign in"`, `the link "Basket"`, `css ".add"`. */
const targetLabel = (target: Target): string => {
  if (target._tag === "Css") return `css ${JSON.stringify(target.selector)}`
  if (target._tag === "XPath") return `xpath ${JSON.stringify(target.selector)}`
  return target.kind === "any" ? `"${target.text}"` : `the ${target.kind} "${target.text}"`
}

// --- the engine -------------------------------------------------------------------

export const openEngine = async (browser: Browser, options: ResolvedRunOptions, deps: EngineDeps): Promise<Engine> => {
  const startedAt = deps.now()
  const startedMs = Date.now()
  const secrets = new Map([...options.secrets].map(([name, value]) => [name, Redacted.value(value)] as const))
  const mask = (text: string) => maskSecrets(text, secrets)
  const remembered = new Map<string, string>()
  const sources: VariableSources = { secrets, remembered, random: makeRandomValues(deps.random), today: isoDay(deps.now()) }

  const consoleErrors: Array<string> = []
  const failedRequests: Array<FailedRequest> = []
  const screenshots: Array<Screenshot> = []
  const maskLocators: Array<Locator> = []
  const blocked = new Set<string>()
  /** Requests stopped because they pointed at a private address. */
  const privateBlocked: Array<string> = []
  const pendingNotes: Array<string> = []
  let newPage: Page | undefined
  /** An error status on a page load caused by the current action (a click that lands on a 404, say). */
  let documentError: { readonly url: string; readonly status: string } | undefined

  // Chromium's headless user agent says "HeadlessChrome", so it gets a normal
  // Chrome one; Firefox and WebKit keep their own. Firefox has no mobile mode,
  // so it gets the mobile screen size and touch only.
  const { isMobile, ...deviceWithoutMobile } = DEVICE_CONTEXTS[options.device]
  // Videos are recorded at most 1280 wide, and kept only for failed runs.
  const viewport = deviceWithoutMobile.viewport ?? { width: 1280, height: 720 }
  const scale = Math.min(1, 1280 / viewport.width)
  const videoDir = options.recordVideo ? await mkdtemp(join(tmpdir(), "ferrit-video-")) : undefined
  const context: BrowserContext = await browser.newContext({
    ...(videoDir === undefined ? {} : { recordVideo: { dir: videoDir, size: { width: Math.round(viewport.width * scale), height: Math.round(viewport.height * scale) } } }),
    ...(options.browser === "firefox" ? deviceWithoutMobile : { ...deviceWithoutMobile, ...(isMobile === undefined ? {} : { isMobile }) }),
    ...(options.browser === "chromium" ? { userAgent: userAgentFor(browser.version(), options.device) } : {}),
    extraHTTPHeaders: { ...options.extraHeaders },
    locale: "en-GB",
  })
  context.setDefaultTimeout(options.actionTimeoutMs)
  context.setDefaultNavigationTimeout(options.navigationTimeoutMs)

  let stopped: "timeout" | "aborted" | undefined
  const stop = (why: "timeout" | "aborted") => {
    stopped ??= why
    void context.close().catch(() => undefined)
  }
  const timer = setTimeout(() => stop("timeout"), options.runTimeoutMs)
  const onAbort = () => stop("aborted")
  deps.signal?.addEventListener("abort", onAbort)

  const hostOf = (url: string): string | undefined => {
    try {
      return new URL(url).hostname
    } catch {
      return undefined
    }
  }
  const isPrivateUrl = (url: string): boolean => {
    const host = hostOf(url)
    return options.blockPrivateNetwork && host !== undefined && /^(https?|wss?):/.test(url) && isPrivateHost(host)
  }
  if (options.blockRequests.length > 0 || options.blockPrivateNetwork) {
    await context.route("**/*", (route) => {
      const url = route.request().url()
      if (options.blockRequests.some((pattern) => url.includes(pattern))) {
        blocked.add(url)
        return route.abort("blockedbyclient")
      }
      if (isPrivateUrl(url)) {
        blocked.add(url)
        if (privateBlocked.length < MAX_EVIDENCE_ITEMS) privateBlocked.push(url)
        return route.abort("blockedbyclient")
      }
      return route.continue()
    })
  }

  const watch = (page: Page) => {
    page.on("console", (message) => {
      if (message.type() === "error" && consoleErrors.length < MAX_EVIDENCE_ITEMS) consoleErrors.push(clip(mask(message.text()), 300))
    })
    page.on("pageerror", (error) => {
      if (consoleErrors.length < MAX_EVIDENCE_ITEMS) consoleErrors.push(clip(mask(`Uncaught ${error.name}: ${error.message}`), 300))
    })
    page.on("dialog", (dialog) => {
      pendingNotes.push(`Accepted a ${dialog.type()} dialog: "${clip(mask(dialog.message()), 80)}".`)
      void dialog.accept().catch(() => undefined)
    })
  }
  context.on("page", (page) => {
    watch(page)
    newPage = page
  })
  context.on("requestfailed", (request) => {
    const url = request.url()
    if (blocked.has(url) || failedRequests.length >= MAX_EVIDENCE_ITEMS) return
    failedRequests.push({ method: request.method(), url: clip(mask(url), 300), outcome: request.failure()?.errorText ?? "failed" })
  })
  context.on("response", (response) => {
    if (response.status() >= 400 && response.request().isNavigationRequest() && response.frame() === response.frame().page().mainFrame()) {
      documentError = { url: response.url(), status: statusLine(response.status(), response.statusText()) }
    }
    if (response.status() < 400 || failedRequests.length >= MAX_EVIDENCE_ITEMS) return
    failedRequests.push({ method: response.request().method(), url: clip(mask(response.url()), 300), outcome: statusLine(response.status(), response.statusText()) })
  })

  let page = await context.newPage()
  const firstPage = page
  newPage = undefined
  let baseUrl: string | undefined
  const timeouts = { action: options.actionTimeoutMs, navigation: options.navigationTimeoutMs }

  // --- per-action helpers -----------------------------------------------------------

  const value = (text: string): string => {
    const resolved = resolveVariables(text, sources)
    if (!resolved.ok) throw new ActionFailure(resolved.message)
    return resolved.value
  }

  const resolveTargetText = (target: Target): Target => {
    if (target._tag === "Text") {
      const using = target.using === undefined ? undefined : { ...target.using, selector: value(target.using.selector) }
      return { ...target, text: value(target.text), ...(using === undefined ? {} : { using }) }
    }
    return { ...target, selector: value(target.selector) }
  }

  /** Switches to a tab the last action opened, and waits for it to load. */
  const followNewTab = async (notes: Array<string>) => {
    if (newPage === undefined || newPage === page) return
    page = newPage
    newPage = undefined
    await page.waitForLoadState("domcontentloaded", { timeout: timeouts.navigation }).catch(() => undefined)
    notes.push(`A new tab opened (${clip(page.url(), 80)}); continuing there.`)
  }

  /** After anything that can navigate: wait for the new page's content. Immediate when nothing navigated. */
  const settle = async (notes: Array<string>) => {
    await followNewTab(notes)
    try {
      await page.waitForLoadState("domcontentloaded", { timeout: timeouts.navigation })
    } catch (error) {
      if (isTimeout(error)) throw new ActionFailure(`the next page didn't finish loading within ${Math.round(timeouts.navigation / 1000)}s.`)
      throw error
    }
    if (documentError !== undefined) {
      const { url, status } = documentError
      throw new ActionFailure(`this led to ${clip(mask(url), 160)}, which returned ${status}.`)
    }
  }

  /** Whether clicking this element opens a new tab (a link or form with a target other than _self). */
  const opensNewTab = (locator: Locator): Promise<boolean> =>
    locator.evaluate((element) => {
      const owner = element.closest("a[href], area[href], form")
      const target = owner?.getAttribute("target")
      return target !== null && target !== undefined && target !== "" && target !== "_self" && target !== "_parent" && target !== "_top"
    }).catch(() => false)

  const locate = async (target: Target, purpose: Purpose): Promise<{ readonly locator: Locator; readonly label: string; readonly notes: ReadonlyArray<string> }> => {
    const label = mask(targetLabel(target))
    const resolution = await resolveTarget(page, target, purpose, timeouts.action, label)
    if (resolution.found) return { locator: resolution.locator, label, notes: resolution.notes.map(mask) }
    if (resolution.reason === "too-few") {
      const bare = target._tag === "Text"
        ? (target.kind === "any" ? `"${target.text}"` : `${target.kind} "${target.text}"`)
        : targetLabel(target)
      throw new ActionFailure(tooFewMessage(mask(bare), typeof target.nth === "number" ? target.nth : 0, resolution.count))
    }
    if (resolution.reason === "hidden") throw new ActionFailure(`${label} is on the page but hidden.`)
    const suggestion = target._tag === "Text" && target.using === undefined ? await closestVisibleName(page, target.text) : undefined
    const wanted = mask(describeTarget(target))
    throw new ActionFailure(`couldn't find ${wanted} on the page.${suggestion === undefined ? "" : ` The closest is "${clip(mask(suggestion), 80)}".`}`)
  }

  /** Finds the target, runs `act` on it, and explains any failure. */
  const onElement = async (
    target: Target,
    purpose: Purpose,
    act: (locator: Locator, label: string) => Promise<void>,
    typing = false,
  ): Promise<{ readonly locator: Locator; readonly notes: Array<string> }> => {
    const { locator, label, notes } = await locate(target, purpose)
    try {
      await act(locator, label)
    } catch (error) {
      if (error instanceof ActionFailure || stopped !== undefined) throw error
      throw new ActionFailure(await explainElementFailure(error, locator, label, { typing, timeoutMs: timeouts.action }))
    }
    return { locator, notes: [...notes] }
  }

  const goTo = async (url: string): Promise<Array<string>> => {
    const notes: Array<string> = []
    let href: string
    try {
      href = new URL(url, baseUrl).toString()
    } catch {
      throw new ActionFailure(`"${url}" isn't a web address.`)
    }
    if (!url.startsWith("/") && baseUrl === undefined) baseUrl = href
    if (isPrivateUrl(href)) {
      throw new ActionFailure(`${mask(href)} is a private network address, which auto tests aren't allowed to visit.`)
    }
    const host = hostOf(href)
    if (deps.allowedHosts !== undefined && (host === undefined || !hostAllowed(host, deps.allowedHosts))) {
      throw new ActionFailure(`${mask(href)} is outside this auto test's site (${deps.allowedHosts.join(", ")}).`)
    }
    let response
    try {
      response = await page.goto(href, { waitUntil: "domcontentloaded", timeout: timeouts.navigation })
    } catch (error) {
      if (stopped !== undefined) throw error
      throw new ActionFailure(explainNavigationFailure(error, mask(href), timeouts.navigation))
    }
    if (response !== null && response.status() >= 400) {
      throw new ActionFailure(`${mask(href)} returned ${statusLine(response.status(), response.statusText())}.`)
    }
    if (response !== null && stripSlash(page.url()) !== stripSlash(href)) notes.push(`Redirected to ${clip(mask(page.url()), 120)}.`)
    return notes
  }

  const perform = async (action: Action): Promise<Array<string>> => {
    switch (action._tag) {
      case "GoTo":
        return goTo(value(action.url))
      case "GoBack":
      case "GoForward":
      case "Reload": {
        const notes: Array<string> = []
        const response = action._tag === "Reload"
          ? await page.reload({ waitUntil: "domcontentloaded" })
          : action._tag === "GoBack"
          ? await page.goBack({ waitUntil: "domcontentloaded" })
          : await page.goForward({ waitUntil: "domcontentloaded" })
        if (response === null && action._tag !== "Reload") {
          throw new ActionFailure(`there's no ${action._tag === "GoBack" ? "previous" : "next"} page to go to.`)
        }
        return notes
      }
      case "Click": {
        const { notes } = await onElement(resolveTargetText(action.target), "click", async (locator) => {
          if (action.button === "left" && (await opensNewTab(locator))) {
            const popup = page.waitForEvent("popup", { timeout: timeouts.navigation })
            await locator.click({ clickCount: action.clicks, timeout: timeouts.action })
            newPage = await popup
          } else {
            await locator.click({ clickCount: action.clicks, button: action.button, timeout: timeouts.action })
          }
        })
        await settle(notes)
        return notes
      }
      case "Hover": {
        const { notes } = await onElement(resolveTargetText(action.target), "click", (locator) => locator.hover({ timeout: timeouts.action }))
        return notes
      }
      case "Type": {
        const text = value(action.text)
        const { locator, notes } = await onElement(resolveTargetText(action.target), "fill", (l) => l.fill(text, { timeout: timeouts.action }), true)
        if (action.text.includes("{{secret.")) maskLocators.push(locator)
        return notes
      }
      case "Clear": {
        const { notes } = await onElement(resolveTargetText(action.target), "fill", (l) => l.fill("", { timeout: timeouts.action }), true)
        return notes
      }
      case "Select": {
        const option = value(action.option)
        const { notes } = await onElement(resolveTargetText(action.target), "select", async (locator, label) => {
          const tag = await locator.evaluate((element) => element.tagName)
          if (tag !== "SELECT") {
            throw new ActionFailure(`${label} isn't a dropdown list. For a custom one, click it and then click the option: Click ${label}, then Click "${option}".`)
          }
          const options = await locator.locator("option").evaluateAll((elements) =>
            elements.map((o) => ({ label: (o.getAttribute("label") ?? o.textContent ?? "").trim(), value: o.getAttribute("value") ?? (o.textContent ?? "").trim() }))
          )
          const wanted = normalizeText(option)
          const match = options.find((o) => normalizeText(o.label) === wanted)
            ?? options.find((o) => normalizeText(o.value) === wanted)
            ?? options.find((o) => normalizeText(o.label).includes(wanted))
          if (match === undefined) {
            const list = options.slice(0, 10).map((o) => `"${o.label}"`).join(", ")
            throw new ActionFailure(`${label} has no option "${option}". Its options are ${list}${options.length > 10 ? ", …" : ""}.`)
          }
          await locator.selectOption({ value: match.value }, { timeout: timeouts.action })
        })
        await settle(notes)
        return notes
      }
      case "SetChecked": {
        const { notes } = await onElement(resolveTargetText(action.target), "check", (l) => l.setChecked(action.checked, { timeout: timeouts.action }))
        return notes
      }
      case "Press": {
        const notes: Array<string> = []
        await page.keyboard.press(action.key)
        await settle(notes)
        return notes
      }
      case "WaitSeconds":
        await page.waitForTimeout(action.seconds * 1000)
        return []
      case "WaitFor": {
        const target = resolveTargetText(action.target)
        if (action.state === "visible") return [...(await locate(target, "read")).notes]
        if (!(await waitUntilGone(page, target, "read", timeouts.action))) {
          throw new ActionFailure(`${mask(targetLabel(target))} is still on the page after ${Math.round(timeouts.action / 1000)}s.`)
        }
        return []
      }
      case "ExpectText": {
        const text = value(action.text)
        const shown = page.getByText(text).filter({ visible: true }).first()
        try {
          await shown.waitFor({ state: action.present ? "visible" : "detached", timeout: timeouts.action })
        } catch (error) {
          if (!isTimeout(error)) throw error
          throw new ActionFailure(action.present ? `couldn't see "${clip(mask(text))}" on the page.` : `"${clip(mask(text))}" is still on the page.`)
        }
        return []
      }
      case "ExpectState": {
        const target = resolveTargetText(action.target)
        if (action.state === "hidden") {
          if (!(await waitUntilGone(page, target, "read", timeouts.action))) throw new ActionFailure(`${mask(targetLabel(target))} is still visible.`)
          return []
        }
        const { locator, label, notes } = await locate(target, "read")
        if (action.state === "visible") return [...notes]
        const check = {
          enabled: () => locator.isEnabled(),
          disabled: () => locator.isDisabled(),
          checked: () => locator.isChecked(),
          unchecked: async () => !(await locator.isChecked()),
        }[action.state]
        const outcome = await eventually(check, (ok) => ok, timeouts.action)
        if (!outcome.ok) throw new ActionFailure(`${label} isn't ${action.state}.`)
        return [...notes]
      }
      case "ExpectTargetText": {
        const text = value(action.text)
        const { locator, label, notes } = await locate(resolveTargetText(action.target), "read")
        const wanted = normalizeText(text)
        const read = async () => {
          const tag = await locator.evaluate((element) => element.tagName)
          return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" ? locator.inputValue() : locator.innerText()
        }
        const outcome = await eventually(read, (actual) => action.mode === "contain" ? normalizeText(actual).includes(wanted) : normalizeText(actual) === wanted, timeouts.action)
        if (!outcome.ok) {
          const actual = clip(mask((outcome.last ?? "").replace(/\s+/g, " ").trim()))
          throw new ActionFailure(action.mode === "contain"
            ? `${label} shows "${actual}", which doesn't contain "${clip(mask(text))}".`
            : `${label} shows "${actual}", not "${clip(mask(text))}".`)
        }
        return [...notes]
      }
      case "ExpectTitle": {
        const text = value(action.text)
        const wanted = normalizeText(text)
        const outcome = await eventually(() => page.title(), (title) => action.mode === "contain" ? normalizeText(title).includes(wanted) : normalizeText(title) === wanted, timeouts.action)
        if (!outcome.ok) throw new ActionFailure(`the page title is "${clip(mask(outcome.last ?? ""))}", ${action.mode === "contain" ? "which doesn't contain" : "not"} "${clip(mask(text))}".`)
        return []
      }
      case "ExpectUrl": {
        const text = value(action.text)
        const matches = (url: string): boolean => {
          if (action.mode === "match") return new RegExp(text).test(url)
          if (action.mode === "contain") return url.includes(text)
          if (text.startsWith("/")) {
            const parsed = new URL(url)
            return stripSlash(parsed.pathname + parsed.search) === stripSlash(text)
          }
          return stripSlash(url) === stripSlash(text)
        }
        const outcome = await eventually(() => Promise.resolve(page.url()), matches, timeouts.action)
        if (!outcome.ok) {
          const how = action.mode === "match" ? `doesn't match /${text}/` : action.mode === "contain" ? `doesn't contain "${clip(mask(text))}"` : `isn't "${clip(mask(text))}"`
          throw new ActionFailure(`the URL is ${clip(mask(outcome.last ?? page.url()), 160)}, which ${how}.`)
        }
        return []
      }
      case "Cookies": {
        const outcome = await answerCookieBanner(page, action.choice, Math.min(5_000, timeouts.action))
        if (!outcome.clicked) return [`No cookie banner appeared, so there was nothing to ${action.choice}.`]
        const notes = [`${action.choice === "accept" ? "Accepted" : "Rejected"} cookies (${outcome.by}).`]
        await settle(notes)
        return notes
      }
      case "Screenshot": {
        const png = await page.screenshot({ mask: maskLocators, timeout: timeouts.action })
        const name = action.name === undefined ? `line-${action.line}` : value(action.name)
        screenshots.push({ name, line: action.line, png })
        return [`Saved screenshot "${name}".`]
      }
      case "Remember": {
        const { locator, label, notes } = await locate(resolveTargetText(action.target), "read")
        const tag = await locator.evaluate((element) => element.tagName)
        const text = (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" ? await locator.inputValue() : await locator.innerText()).replace(/\s+/g, " ").trim()
        if (text === "") throw new ActionFailure(`${label} is empty, so there's nothing to remember.`)
        remembered.set(action.name, text)
        return [...notes, `Remembered ${action.name} = "${clip(mask(text), 80)}".`]
      }
    }
  }

  // --- the engine's interface -------------------------------------------------------

  const runAction = async (action: Action): Promise<ActionResult> => {
    const description = mask(describeAction(action))
    const started = Date.now()
    documentError = undefined
    try {
      const notes = await perform(action)
      return { line: action.line, description, status: "passed", durationMs: Date.now() - started, notes: [...notes, ...pendingNotes.splice(0)] }
    } catch (error) {
      const message = stopped === "timeout"
        ? `the auto test took longer than its ${Math.round(options.runTimeoutMs / 1000)}s limit, so it was stopped here.`
        : stopped === "aborted"
        ? "the run was cancelled."
        : error instanceof ActionFailure
        ? error.message
        : `something went wrong in the browser: ${firstLine(error instanceof Error ? error.message : String(error))}`
      if (stopped === undefined) {
        const png = await page.screenshot({ mask: maskLocators, timeout: 5_000 }).catch(() => undefined)
        if (png !== undefined) screenshots.push({ name: "failure", line: action.line, png })
      }
      return { line: action.line, description, status: "failed", durationMs: Date.now() - started, notes: pendingNotes.splice(0), error: mask(message) }
    }
  }

  const look = async (): Promise<PageLook> => {
    await followNewTab([]).catch(() => undefined)
    const title = await page.title().then(mask).catch(() => "")
    const raw = await page.locator("body").ariaSnapshot({ timeout: Math.min(5_000, timeouts.action) }).catch(() => "")
    const masked = mask(raw.trim())
    const snapshot = masked === ""
      ? "(nothing readable on the page yet)"
      : masked.length > MAX_SNAPSHOT_CHARS
      ? `${masked.slice(0, MAX_SNAPSHOT_CHARS)}\n… (cut: the page is longer than ${MAX_SNAPSHOT_CHARS} characters)`
      : masked
    return { url: mask(page.url()), title, snapshot }
  }

  let finished = false
  const finish = async (keepVideo = false): Promise<RunEvidence> => {
    finished = true
    clearTimeout(timer)
    deps.signal?.removeEventListener("abort", onAbort)
    for (const url of privateBlocked) {
      if (failedRequests.length < MAX_EVIDENCE_ITEMS) failedRequests.push({ method: "GET", url: clip(mask(url), 300), outcome: "blocked: private network address" })
    }
    const finalUrl = stopped === undefined ? mask(page.url()) : undefined
    const finalTitle = stopped === undefined ? await page.title().then(mask).catch(() => undefined) : undefined
    const videoPath = keepVideo ? await firstPage.video()?.path().catch(() => undefined) : undefined
    await context.close().catch(() => undefined)
    // The file is complete once the context has closed.
    const video = videoPath === undefined ? undefined : await readFile(videoPath).then((bytes) => new Uint8Array(bytes), () => undefined)
    if (videoDir !== undefined) await rm(videoDir, { recursive: true, force: true }).catch(() => undefined)
    return {
      ...(video === undefined || video.length === 0 ? {} : { video }),
      browser: `${options.browser} ${browser.version()}`,
      startedAt: startedAt.toISOString(),
      durationMs: Date.now() - startedMs,
      ...(finalUrl === undefined || finalUrl === "about:blank" ? {} : { finalUrl }),
      ...(finalTitle === undefined || finalTitle === "" ? {} : { finalTitle }),
      screenshots,
      consoleErrors,
      failedRequests,
    }
  }

  return {
    runAction,
    look,
    screenshot: () => finished ? Promise.resolve(undefined) : page.screenshot({ mask: maskLocators, timeout: 5_000 }).catch(() => undefined),
    stopped: () => stopped,
    finish,
    page: () => page,
    actionTimeoutMs: options.actionTimeoutMs,
  }
}

// --- a whole script ---------------------------------------------------------------

export const runAutoTest = async (browser: Browser, script: AutoTestScript, options: ResolvedRunOptions, deps: EngineDeps): Promise<AutoTestResult> => {
  const engine = await openEngine(browser, options, deps)
  const steps: Array<StepResult> = []
  let failedLine: number | undefined
  let evidence: RunEvidence
  try {
    for (const step of script.steps) {
      const results: Array<ActionResult> = []
      for (const action of step.actions) {
        if (failedLine !== undefined) {
          results.push({ line: action.line, description: describeAction(action), status: "skipped", durationMs: 0, notes: [] })
          continue
        }
        const result = await engine.runAction(action)
        if (result.status === "failed") failedLine = action.line
        results.push(result)
      }
      const status = results.some((r) => r.status === "failed") ? "failed" : results.every((r) => r.status === "skipped") ? "skipped" : "passed"
      steps.push({ ...(step.title === undefined ? {} : { title: step.title }), line: step.line, status, actions: results })
    }
  } finally {
    evidence = await engine.finish(failedLine !== undefined)
  }
  return {
    status: failedLine === undefined ? "passed" : "failed",
    ...evidence,
    steps,
    ...(failedLine === undefined ? {} : { failedLine }),
  }
}

const stripSlash = (url: string): string => url.replace(/\/+$/, "")
