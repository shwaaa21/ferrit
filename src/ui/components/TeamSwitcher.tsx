import * as stylex from "@stylexjs/stylex"
import { fieldStyles } from "./fieldStyles.ts"
import { tokens } from "../tokens.stylex.ts"

export interface TeamOption {
  readonly id: string
  readonly name: string
}

export interface TeamSwitcherProps {
  readonly teams: ReadonlyArray<TeamOption>
  readonly currentTeamId: string
  readonly onChange: (teamId: string) => void
}

const styles = stylex.create({
  label: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 14,
    color: tokens.fg,
  },
  caption: {
    fontSize: 12,
    color: tokens.fgMuted,
  },
})

export function TeamSwitcher({ teams, currentTeamId, onChange }: TeamSwitcherProps) {
  return (
    <label {...stylex.props(styles.label)}>
      <span {...stylex.props(styles.caption)}>Team</span>
      <select
        aria-label="Team"
        value={currentTeamId}
        onChange={(e) => onChange(e.target.value)}
        {...stylex.props(fieldStyles.select)}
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
