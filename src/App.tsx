import { useEffect, useState } from "react"
import * as stylex from "@stylexjs/stylex"
import { authClient } from "./ui/api/auth-client.ts"
import { useMonitors, useCreateMonitor, useTeamChecks, useTeams } from "./ui/api/useDashboardData.ts"
import { AuthPage } from "./ui/components/AuthPage.tsx"
import { CreateMonitorForm, type CreateMonitorFormValue } from "./ui/components/CreateMonitorForm.tsx"
import { Dashboard } from "./ui/routes/Dashboard.tsx"
import { tokens } from "./ui/tokens.stylex.ts"

const styles = stylex.create({
  narrow: {
    marginLeft: "auto",
    marginRight: "auto",
    maxWidth: 384,
    padding: 24,
  },
  muted: {
    margin: 0,
    fontSize: 14,
    color: tokens.fgMuted,
  },
  error: {
    margin: 0,
    fontSize: 14,
    color: tokens.statusDown,
  },
  retry: {
    backgroundColor: "transparent",
    borderWidth: 0,
    padding: 0,
    marginTop: 16,
    fontSize: 14,
    color: tokens.fg,
    textDecorationLine: "underline",
    cursor: "pointer",
  },
  createSection: {
    marginLeft: "auto",
    marginRight: "auto",
    maxWidth: tokens.maxWidth,
    paddingLeft: 24,
    paddingRight: 24,
    paddingBottom: 32,
  },
  createInner: {
    maxWidth: 384,
  },
})

function App() {
  const { data: session, isPending } = authClient.useSession()
  const [view, setView] = useState<"login" | "signup">("login")
  const [error, setError] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState(false)

  if (isPending) {
    return (
      <main {...stylex.props(styles.narrow)}>
        <p {...stylex.props(styles.muted)}>Loading…</p>
      </main>
    )
  }

  if (session === null) {
    return (
      <AuthPage
        view={view}
        pending={pending}
        error={error}
        onLogin={({ email, password }) => {
          setPending(true)
          setError(undefined)
          void authClient.signIn.email(
            { email, password },
            {
              onSuccess: () => setPending(false),
              onError: () => {
                setPending(false)
                setError("Invalid email or password")
              },
            },
          )
        }}
        onSignup={({ name, email, password }) => {
          setPending(true)
          setError(undefined)
          void authClient.signUp.email(
            { name, email, password },
            {
              onSuccess: () => setPending(false),
              onError: ({ error }) => {
                setPending(false)
                setError(error.message)
              },
            },
          )
        }}
        onViewChange={(next) => {
          setError(undefined)
          setView(next)
        }}
      />
    )
  }

  return <AuthenticatedApp />
}

function AuthenticatedApp() {
  const { teams, state: teamsState, errorMessage: teamsError, retry: retryTeams } = useTeams()
  const [currentTeamId, setCurrentTeamId] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (currentTeamId === undefined && teams.length > 0) {
      setCurrentTeamId(teams[0]?.id)
    }
  }, [teams, currentTeamId])

  const activeTeamId = currentTeamId ?? teams[0]?.id
  const { monitors, state: monitorsState, errorMessage: monitorsError, retry: retryMonitors } =
    useMonitors(activeTeamId)
  const { samples: checkSamples } = useTeamChecks(monitors)
  // Only reachable once activeTeamId is defined (early returns below); the
  // mutation never fires with the "" fallback because the form isn't rendered.
  const createMonitorMutation = useCreateMonitor(activeTeamId ?? "")

  if (teamsState === "loading") {
    return (
      <main {...stylex.props(styles.narrow)}>
        <p {...stylex.props(styles.muted)}>Loading teams…</p>
      </main>
    )
  }

  if (teamsState === "error" || teams.length === 0 || activeTeamId === undefined) {
    return (
      <main {...stylex.props(styles.narrow)}>
        <p role="alert" {...stylex.props(styles.error)}>
          {teamsError ?? "No teams found for this account yet."}
        </p>
        <button type="button" {...stylex.props(styles.retry)} onClick={retryTeams}>
          Retry
        </button>
      </main>
    )
  }

  const handleCreate = (input: CreateMonitorFormValue): void => {
    createMonitorMutation.reset()
    createMonitorMutation.create(input)
  }

  return (
    <div>
      <Dashboard
        teams={teams}
        currentTeamId={activeTeamId}
        monitors={monitors}
        checks={checkSamples}
        state={monitorsState}
        errorMessage={monitorsError}
        onRetry={retryMonitors}
        onTeamChange={setCurrentTeamId}
      />
      <div {...stylex.props(styles.createSection)}>
        <div {...stylex.props(styles.createInner)}>
          <CreateMonitorForm
            pending={createMonitorMutation.pending}
            error={createMonitorMutation.errorMessage}
            onSubmit={handleCreate}
          />
        </div>
      </div>
    </div>
  )
}

export default App
