import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { fieldStyles } from "./fieldStyles.ts"
import { tokens } from "../tokens.stylex.ts"
import { Badge } from "./ui/badge.ts"
import { Button } from "./ui/button.ts"

export type MemberRole = "owner" | "admin" | "member" | "viewer"

export interface TeamMemberView {
  readonly userId: string
  readonly email: string
  readonly role: MemberRole
}

const MemberRoleSchema = Schema.Literals(["owner", "admin", "member", "viewer"])
const TeamMemberViewSchema = Schema.Struct({
  userId: Schema.String,
  email: Schema.String,
  role: MemberRoleSchema,
})

const styles = stylex.create({
  root: { display: "flex", flexDirection: "column", gap: 16 },
  list: { margin: 0, padding: 0, listStyle: "none", borderRadius: 6, borderWidth: 1, borderStyle: "solid", borderColor: tokens.border },
  row: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8, borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: tokens.border, ":first-child": { borderTopWidth: 0 } },
  email: { fontSize: "0.875rem", color: tokens.fg },
  role: { textTransform: "capitalize" },
  inviteForm: { display: "flex", gap: 8 },
  srOnly: { position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0, 0, 0, 0)", whiteSpace: "nowrap", borderWidth: 0 },
  emailInput: { flexGrow: 1, flexShrink: 1, flexBasis: "0%", minWidth: 0 },
  roleSelect: { paddingLeft: 8, paddingRight: 8 },
})

export const TeamMembersProps = Schema.Struct({
  members: Schema.Array(TeamMemberViewSchema),
})

export const TeamMembersMessage = UiSchema.TaggedEnum({
  SubmittedInvite: { email: Schema.String, role: MemberRoleSchema },
})

export type TeamMembersMessage = typeof TeamMembersMessage.Type

const TeamMembersBase = Html.component({
  name: "TeamMembers",
  props: TeamMembersProps,
  model: Schema.Struct({}),
  message: TeamMembersMessage,
  events: TeamMembersMessage,
}).make({
  init: () => ({}),
  update: {
    SubmittedInvite: ($, { email, role }) => $.emit(TeamMembersMessage.SubmittedInvite({ email, role })),
  },
  view: (h) =>
    sx(h.div, styles.root).children(
      sx(h.ul, styles.list).children(
        ...h.props.members.map((m) =>
          sx(h.li.key(m.userId), styles.row).children(
            sx(h.span, styles.email).children(m.email),
            Badge(h, "outline", styles.role).children(m.role),
          )
        ),
      ),
      sx(
        h.form.attr("aria-label", "Invite member").on("submit", (payload) =>
          TeamMembersMessage.SubmittedInvite({
            email: payload.fields["email"] ?? "",
            role: (payload.fields["role"] ?? "member") as MemberRole,
          })),
        styles.inviteForm,
      ).children(
        sx(h.label.attr("for", "invite-email"), styles.srOnly).children("Email"),
        sx(
          h.input.attr("id", "invite-email").attr("name", "email").attr("type", "email").attr("required", "")
            .attr("placeholder", "teammate@example.com"),
          fieldStyles.input,
          styles.emailInput,
        ),
        sx(h.select.attr("name", "role").attr("aria-label", "Role").value("member"), fieldStyles.select, styles.roleSelect).children(
          h.option.attr("value", "admin").children("admin"),
          h.option.attr("value", "member").children("member"),
          h.option.attr("value", "viewer").children("viewer"),
        ),
        Button(h, { type: "submit", size: "sm" }).children("Invite member"),
      ),
    ),
})

export const TeamMembers = TeamMembersBase
