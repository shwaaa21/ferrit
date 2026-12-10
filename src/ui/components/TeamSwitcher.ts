import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { fieldStyles } from "./fieldStyles.ts"
import { tokens } from "../tokens.stylex.ts"
import { TeamOptionSchema } from "../lib/teams.ts"

export type { TeamOption } from "../lib/teams.ts"

const styles = stylex.create({
  root: { display: "flex", flexDirection: "column", gap: 6 },
  caption: {
    fontSize: "0.75rem",
    fontWeight: 500,
    color: tokens.fgMuted,
    paddingLeft: 12,
    paddingRight: 12,
  },
  select: { width: "100%" },
})

export const TeamSwitcherProps = Schema.Struct({
  teams: Schema.Array(TeamOptionSchema),
  currentTeamId: Schema.String,
})

export const TeamSwitcherMessage = UiSchema.TaggedEnum({
  RequestedTeamChange: { teamId: Schema.String },
})

export type TeamSwitcherMessage = typeof TeamSwitcherMessage.Type

export const TeamSwitcher = Html.component({
  name: "TeamSwitcher",
  props: TeamSwitcherProps,
  model: Schema.Struct({}),
  message: TeamSwitcherMessage,
  events: TeamSwitcherMessage,
}).make({
  init: () => ({}),
  update: {
    RequestedTeamChange: ($, { teamId }) => $.emit(TeamSwitcherMessage.RequestedTeamChange({ teamId })),
  },
  view: (h) => {
    const { teams, currentTeamId } = h.props
    return sx(h.div, styles.root).children(
      sx(h.span, styles.caption).children("Current team"),
      sx(
        h.select.attr("aria-label", "Team").value(currentTeamId).on(
          "change",
          (payload) => TeamSwitcherMessage.RequestedTeamChange({ teamId: payload.value }),
        ),
        fieldStyles.select,
        styles.select,
      ).children(
        ...teams.map((t) =>
          h.option.key(t.id).attr("value", t.id).children(t.name)
        ),
      ),
    )
  },
})
