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
  root: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
  },
  caption: {
    fontSize: 12,
    fontWeight: 500,
    color: tokens.fgMuted,
    paddingLeft: 12,
    paddingRight: 12,
  },
  select: {
    width: "100%",
  },
})

export function TeamSwitcher({ teams, currentTeamId, onChange }: TeamSwitcherProps) {
  return (
    <div {...stylex.props(styles.root)}>
      <span {...stylex.props(styles.caption)}>Current team</span>
      <select
        aria-label="Team"
        value={currentTeamId}
        onChange={(e) => onChange(e.target.value)}
        {...stylex.props(fieldStyles.select, styles.select)}
      >
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
    </div>
  )
}
