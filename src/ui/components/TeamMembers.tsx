import { Badge } from "./ui/badge.tsx"
import { Button } from "./ui/button.tsx"

export type MemberRole = "owner" | "admin" | "member" | "viewer"

export interface TeamMemberView {
  readonly userId: string
  readonly email: string
  readonly role: MemberRole
}

export function TeamMembers({
  members,
  onInvite,
}: {
  readonly members: ReadonlyArray<TeamMemberView>
  readonly onInvite: (email: string, role: MemberRole) => void
}) {
  return (
    <div className="space-y-4">
      <ul className="divide-y rounded-md border">
        {members.map((m) => (
          <li key={m.userId} className="flex items-center justify-between gap-4 px-4 py-2">
            <span className="text-sm">{m.email}</span>
            <Badge variant="outline" className="capitalize">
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
        className="flex gap-2"
      >
        <label className="sr-only" htmlFor="invite-email">
          Email
        </label>
        <input
          id="invite-email"
          name="email"
          type="email"
          required
          placeholder="teammate@example.com"
          className="h-9 flex-1 rounded-md border px-3 text-sm"
        />
        <select name="role" aria-label="Role" className="h-9 rounded-md border px-2 text-sm" defaultValue="member">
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
