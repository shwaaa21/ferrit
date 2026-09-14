import * as stylex from "@stylexjs/stylex"
import { Badge } from "./ui/badge.tsx"
import { Button } from "./ui/button.tsx"
import { fieldStyles } from "./fieldStyles.ts"
import { tokens } from "../tokens.stylex.ts"

export type MemberRole = "owner" | "admin" | "member" | "viewer"

export interface TeamMemberView {
  readonly userId: string
  readonly email: string
  readonly role: MemberRole
}

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: 16,
  },
  list: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    paddingLeft: 16,
    paddingRight: 16,
    paddingTop: 8,
    paddingBottom: 8,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.border,
    ":first-child": {
      borderTopWidth: 0,
    },
  },
  email: {
    fontSize: 14,
    color: tokens.fg,
  },
  role: {
    textTransform: "capitalize",
  },
  inviteForm: {
    display: "flex",
    gap: 8,
  },
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    padding: 0,
    margin: -1,
    overflow: "hidden",
    clip: "rect(0, 0, 0, 0)",
    whiteSpace: "nowrap",
    borderWidth: 0,
  },
  emailInput: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "0%",
    minWidth: 0,
  },
  roleSelect: {
    paddingLeft: 8,
    paddingRight: 8,
  },
})

export function TeamMembers({
  members,
  onInvite,
}: {
  readonly members: ReadonlyArray<TeamMemberView>
  readonly onInvite: (email: string, role: MemberRole) => void
}) {
  return (
    <div {...stylex.props(styles.root)}>
      <ul {...stylex.props(styles.list)}>
        {members.map((m) => (
          <li key={m.userId} {...stylex.props(styles.row)}>
            <span {...stylex.props(styles.email)}>{m.email}</span>
            <Badge variant="outline" style={styles.role}>
              {m.role}
            </Badge>
          </li>
        ))}
      </ul>
      <form
        aria-label="Invite member"
        onSubmit={(e) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          const email = String(data.get("email") ?? "")
          const role = String(data.get("role") ?? "member") as MemberRole
          onInvite(email, role)
        }}
        {...stylex.props(styles.inviteForm)}
      >
        <label {...stylex.props(styles.srOnly)} htmlFor="invite-email">
          Email
        </label>
        <input
          id="invite-email"
          name="email"
          type="email"
          required
          placeholder="teammate@example.com"
          {...stylex.props(fieldStyles.input, styles.emailInput)}
        />
        <select
          name="role"
          aria-label="Role"
          defaultValue="member"
          {...stylex.props(fieldStyles.select, styles.roleSelect)}
        >
          <option value="admin">admin</option>
          <option value="member">member</option>
          <option value="viewer">viewer</option>
        </select>
        <Button type="submit" size="sm">
          Invite member
        </Button>
      </form>
    </div>
  )
}
