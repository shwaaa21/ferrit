import { Component } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { AutoTestOptionsQuery } from "../../api/autoTestQueries.ts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card.ts"

// Settings → Test runner: what this server's browser runner offers to auto
// tests (engines, devices, how many run at once, whether secrets are on).

const BROWSER_NAMES = { chromium: "Chromium (Chrome, Edge)", firefox: "Firefox", webkit: "WebKit (Safari)" } as const

const styles = stylex.create({
  list: { display: "grid", gridTemplateColumns: "180px 1fr", gap: 10, margin: 0, fontSize: "0.875rem" },
  term: { color: tokens.fgMuted },
  value: { margin: 0, color: tokens.fg },
  muted: { margin: 0, fontSize: "0.875rem", color: tokens.fgMuted },
})

export const RunnerSettingsNoDeps = Html.component({
  name: "RunnerSettings",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { options: { query: AutoTestOptionsQuery, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const options = h.queries.options
    return Card(h).children(
      CardHeader(h).children(
        CardTitle(h).children("Test runner"),
        CardDescription(h).children("The browsers this server runs auto tests in. Set by whoever runs this Ferrit server."),
      ),
      CardContent(h).children(
        !AsyncResult.isSuccess(options)
          ? sx(h.p, styles.muted).children(options._tag === "Failure" ? "Couldn't load the runner's settings." : "Loading…")
          : !options.value.enabled
          ? sx(h.p.attr("role", "alert"), styles.muted).children("This server has no browser runner, so auto tests won't run.")
          : sx(h.dl, styles.list).children(
            sx(h.dt, styles.term).children("Browsers"),
            sx(h.dd, styles.value).children(options.value.browsers.map((b) => BROWSER_NAMES[b]).join(", ")),
            sx(h.dt, styles.term).children("Devices"),
            sx(h.dd, styles.value).children(options.value.devices.join(", ")),
            sx(h.dt, styles.term).children("Runs at once"),
            sx(h.dd, styles.value).children(String(options.value.maxConcurrentRuns)),
            sx(h.dt, styles.term).children("Secrets"),
            sx(h.dd, styles.value).children(options.value.secrets ? "Available" : "Not available (no encryption key set)"),
          ),
      ),
    )
  },
})

export const RunnerSettings = Component.provide(RunnerSettingsNoDeps, [AutoTestOptionsQuery.layer])
