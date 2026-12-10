import { assert, describe, expect, it } from "vitest"
import { Component } from "@effect/ui"
import { HtmlServer } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { Effect, Redacted } from "effect"
import { AutoTestOptionsQuery, TeamSecretsQuery } from "../../api/autoTestQueries.ts"
import { DeleteSecret, SaveSecret, SecretsSettingsMessage, SecretsSettingsNoDeps } from "./SecretsSettings.ts"

const options = { enabled: true, browsers: ["chromium" as const], devices: ["desktop" as const], maxConcurrentRuns: 1, secrets: true }
const secrets = [{ name: "SHOP_PASSWORD", updatedAt: "2026-12-10T10:00:00.000Z", updatedByUserId: "u1" }]

describe("SecretsSettings (rendered)", () => {
  it("lists secret names, never values, with a form to add one", async () => {
    const Page = Component.provide(SecretsSettingsNoDeps, [
      TeamSecretsQuery.toLayer(() => Effect.succeed(secrets)),
      AutoTestOptionsQuery.toLayer(() => Effect.succeed(options)),
      SaveSecret.layer,
      DeleteSecret.layer,
    ])
    const html = (await Effect.runPromise(HtmlServer.renderToHtml(Page, { teamId: "t1" }))).html
    expect(html).toContain("SHOP_PASSWORD")
    expect(html).toContain('aria-label="Delete SHOP_PASSWORD"')
    expect(html).toContain('type="password"')
  })

  it("explains when the server can't store secrets", async () => {
    const Page = Component.provide(SecretsSettingsNoDeps, [
      TeamSecretsQuery.toLayer(() => Effect.succeed([])),
      AutoTestOptionsQuery.toLayer(() => Effect.succeed({ ...options, secrets: false })),
      SaveSecret.layer,
      DeleteSecret.layer,
    ])
    expect((await Effect.runPromise(HtmlServer.renderToHtml(Page, { teamId: "t1" }))).html).toContain("Secrets aren't available on this server")
  })
})

const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
  it(name, () => Effect.runPromise(Effect.scoped(body())))

describe("SecretsSettings (logic)", () => {
  story("turns a name into SECRET_STYLE and saves the value redacted", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(SecretsSettingsNoDeps, { teamId: "t1" })
      s.loaded("secrets", secrets).loaded("options", options)
      s.send(SecretsSettingsMessage.UpdatedName({ value: "api token" }))
      assert.strictEqual(s.model.name, "API_TOKEN")
      s.send(SecretsSettingsMessage.SubmittedSecret())
      assert.strictEqual(s.model.error, "Enter the secret's value.")
      s.send(SecretsSettingsMessage.UpdatedValue({ value: "tok-123" }))
      s.send(SecretsSettingsMessage.SubmittedSecret()).expectExact(SaveSecret)
      const args = s.pending[0]?.command.args as { name: string; value: Redacted.Redacted<string> }
      assert.strictEqual(args.name, "API_TOKEN")
      assert.strictEqual(Redacted.value(args.value), "tok-123")
      s.resolve(SaveSecret, SecretsSettingsMessage.SucceededSaveSecret({ name: "API_TOKEN" }))
      assert.strictEqual(s.model.name, "")
      assert.strictEqual(s.model.saved, "API_TOKEN")
    }))

  story("asks before deleting", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(SecretsSettingsNoDeps, { teamId: "t1" })
      s.loaded("secrets", secrets).loaded("options", options)
      s.send(SecretsSettingsMessage.ClickedDelete({ name: "SHOP_PASSWORD" }))
      assert.strictEqual(s.model.confirming, "SHOP_PASSWORD")
      s.send(SecretsSettingsMessage.ClickedConfirmDelete({ name: "SHOP_PASSWORD" })).expectExact(DeleteSecret)
      s.resolve(DeleteSecret, SecretsSettingsMessage.SucceededDeleteSecret())
      assert.isNull(s.model.confirming)
    }))
})
