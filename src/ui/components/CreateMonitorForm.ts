import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { fieldStyles } from "./fieldStyles.ts"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.ts"
import { Button } from "./ui/button.ts"
import { createMonitor } from "../api/client.ts"
import { Monitors, TeamChecks, toApiError } from "../api/queries.ts"
import { AppNavigation } from "../routes.ts"

export const VALID_INTERVALS: ReadonlyArray<number> = [1, 5, 15, 30, 60]

export interface CreateMonitorFormValue {
  readonly name: string
  readonly url: string
  readonly intervalMinutes: number
}

export type CreateMonitorValidation =
  | { readonly ok: true; readonly value: CreateMonitorFormValue }
  | { readonly ok: false; readonly field: "name" | "url" | "intervalMinutes"; readonly message: string }

export const validateCreateMonitorInput = (input: {
  readonly name: string
  readonly url: string
  readonly intervalMinutes: number
}): CreateMonitorValidation => {
  const name = input.name.trim()
  if (name.length === 0 || name.length > 80) {
    return { ok: false, field: "name", message: "Monitor name must be 1-80 characters" }
  }
  const url = input.url.trim()
  if (!/^https?:\/\/.+/.test(url)) {
    return { ok: false, field: "url", message: "URL must be an absolute http(s) URL" }
  }
  try {
    const parsed = new URL(url)
    if (parsed.username !== "" || parsed.password !== "") {
      return { ok: false, field: "url", message: "URL must not contain credentials" }
    }
  } catch {
    return { ok: false, field: "url", message: "URL must be an absolute http(s) URL" }
  }
  if (!VALID_INTERVALS.includes(input.intervalMinutes)) {
    return { ok: false, field: "intervalMinutes", message: "intervalMinutes must be one of 1, 5, 15, 30, 60" }
  }
  return { ok: true, value: { name, url, intervalMinutes: input.intervalMinutes } }
}

export const submitCreateMonitorForm = (
  get: (name: string) => unknown,
  onSubmit: (input: CreateMonitorFormValue) => void,
): CreateMonitorValidation => {
  const parsed = validateCreateMonitorInput({
    name: String(get("name") ?? ""),
    url: String(get("url") ?? ""),
    intervalMinutes: Number(get("intervalMinutes") ?? Number.NaN),
  })
  if (parsed.ok) {
    onSubmit(parsed.value)
  }
  return parsed
}

// --- Component -------------------------------------------------------------

export const CreateMonitorFormMessage = UiSchema.TaggedEnum({
  SubmittedCreateMonitorForm: {
    name: Schema.String,
    url: Schema.String,
    intervalMinutes: Schema.String,
  },
  SucceededCreateMonitor: { id: Schema.String },
  FailedCreateMonitor: {},
})

export type CreateMonitorFormMessage = typeof CreateMonitorFormMessage.Type

export const CreateMonitorFormProps = Schema.Struct({
  teamId: Schema.String,
})

/** Creates a monitor in the team and refreshes its list on success. */
export class CreateMonitor extends Command.Service<CreateMonitor>()("CreateMonitor", {
  args: {
    teamId: Schema.String,
    name: Schema.String,
    url: Schema.String,
    intervalMinutes: Schema.Number,
  },
  success: CreateMonitorFormMessage,
}) {
  static readonly layer = this.toLayer(({ teamId, name, url, intervalMinutes }) =>
    Effect.gen(function*() {
      const created = yield* Effect.tryPromise({
        try: () => createMonitor(teamId, { name, url, intervalMinutes }),
        catch: (cause) => toApiError(cause, "Failed to create monitor"),
      }).pipe(Effect.match({ onSuccess: (monitor) => monitor.id, onFailure: () => undefined }))
      if (created !== undefined) {
        yield* Monitors.invalidate({ teamId })
        yield* TeamChecks.invalidate()
        return CreateMonitorFormMessage.SucceededCreateMonitor({ id: created })
      }
      return CreateMonitorFormMessage.FailedCreateMonitor()
    })
  )
}

const styles = stylex.create({
  card: { width: "100%" },
})

export const CreateMonitorFormNoDeps = Html.component({
  name: "CreateMonitorForm",
  props: CreateMonitorFormProps,
  model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
  message: CreateMonitorFormMessage,
}).make({
  init: () => ({ error: null }),
  update: {
    SubmittedCreateMonitorForm: ($, { name, url, intervalMinutes }) => {
      const parsed = validateCreateMonitorInput({ name, url, intervalMinutes: Number(intervalMinutes) })
      if (!parsed.ok) {
        return $.evolve({ error: parsed.message })
      }
      return $.evolve({ error: null }).run(
        CreateMonitor.make({
          teamId: $.props.teamId,
          name: parsed.value.name,
          url: parsed.value.url,
          intervalMinutes: parsed.value.intervalMinutes,
        }),
      )
    },
    // The new monitor's page, where its first check can be run.
    SucceededCreateMonitor: ($, { id }) =>
      $.evolve({ error: null }).run(AppNavigation.Monitor.push({ params: { id }, search: { tab: "overview" } }).pipe(Command.asNoop)),
    FailedCreateMonitor: ($) => $.evolve({ error: "Failed to create monitor" }),
  },
  view: (h, model) => {
    const pending = h.isRunning(CreateMonitor)
    const error = model.error
    return Card(h, styles.card).children(
      CardHeader(h).children(CardTitle(h).children("Create monitor")),
      CardContent(h).children(
        sx(h.form.attr("novalidate", "true").on(
          "submit",
          (payload) =>
            CreateMonitorFormMessage.SubmittedCreateMonitorForm({
              name: payload.fields["name"] ?? "",
              url: payload.fields["url"] ?? "",
              intervalMinutes: payload.fields["intervalMinutes"] ?? "5",
            }),
        ), fieldStyles.form).children(
          sx(h.label, fieldStyles.label).children(
            "Name",
            sx(h.input.attr("name", "name").attr("type", "text").attr("required", "").attr("maxlength", "80").attr("placeholder", "Shop"), fieldStyles.input),
          ),
          sx(h.label, fieldStyles.label).children(
            "URL",
            sx(
              h.input.attr("name", "url").attr("type", "url").attr("required", "").attr("placeholder", "https://shop.example.com"),
              fieldStyles.input,
              fieldStyles.inputMono,
            ),
          ),
          sx(h.label, fieldStyles.label).children(
            "Check every",
            sx(h.select.attr("name", "intervalMinutes").value("5"), fieldStyles.select).children(
              ...VALID_INTERVALS.map((minutes) =>
                h.option.key(String(minutes)).attr("value", String(minutes)).children(`${minutes} min`)
              ),
            ),
          ),
          error !== null
            ? sx(h.p.attr("role", "alert"), fieldStyles.error).children(error)
            : null,
          Button(h, { type: "submit", disabled: pending }).children(pending ? "Creating…" : "Create monitor"),
        ),
      ),
    )
  },
})

export const CreateMonitorForm = Component.provide(CreateMonitorFormNoDeps, [CreateMonitor.layer])
