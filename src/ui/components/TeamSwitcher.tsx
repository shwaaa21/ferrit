export interface TeamOption {
  readonly id: string
  readonly name: string
}

export interface TeamSwitcherProps {
  readonly teams: ReadonlyArray<TeamOption>
  readonly currentTeamId: string
  readonly onChange: (teamId: string) => void
}

export function TeamSwitcher({ teams, currentTeamId, onChange }: TeamSwitcherProps) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-xs text-muted-foreground">Team</span>
      <select
        aria-label="Team"
        value={currentTeamId}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 rounded-md border px-3 text-sm"
      >
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </label>
  )
}
