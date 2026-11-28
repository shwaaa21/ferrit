import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import type { Component } from "@effect/ui"

// Render a component to an HTML string for tests (Effect UI has no React SSR).
export const renderToString = async (
  component: Component.Any,
  props: unknown,
): Promise<string> => {
  const out = await Effect.runPromise(HtmlServer.renderToHtml(component as never, props as never))
  return out.html
}

// Render a slotted component by wrapping it in a trivial parent that supplies slots.
export const renderSlotted = async (
  component: Component.Any,
  props: unknown,
  slots: (h: Html.H<never>) => Record<string, unknown>,
): Promise<string> => {
  const child = component as never as (
    h: Html.H<never>,
    options: { props: unknown; slots: Record<string, unknown> },
  ) => unknown
  const Wrapper = Html.component({ name: "TestWrapper", model: Schema.Struct({}), message: Schema.Never })
    .make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) => child(h as Html.H<never>, { props, slots: slots(h as Html.H<never>) }) as never,
    })
  return renderToString(Wrapper, {})
}
