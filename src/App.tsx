import { useEffect, useState } from "react"
import { authClient } from "./ui/api/auth-client.ts"
import { useMonitors, useCreateMonitor, useTeamChecks, useTeams } from "./ui/api/useDashboardData.ts"
import { SignupForm } from "./ui/components/SignupForm.tsx"
import { LoginForm } from "./ui/components/LoginForm.tsx"
import { CreateMonitorForm, type CreateMonitorFormValue } from "./ui/components/CreateMonitorForm.tsx"
import { Dashboard } from "./ui/routes/Dashboard.tsx"

function App() {
  const { data: session, isPending } = authClient.useSession()
  const [view, setView] = useState<"login" | "signup">("login")
  const [error, setError] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState(false)

  if (isPending) {
    return (
      <main className="mx-auto max-w-sm p-6">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </main>
    )
  }

  if (session === null) {
    const switcher = view === "login" ? (
      <p className="mt-4 text-center text-sm">
        No account yet?{" "}
        <button
          type="button"
          className="underline"
          onClick={() => {
            setError(undefined)
            setView("signup")
          }}
        >
          Create one
        </button>
      </p>
    ) : (
      <p className="mt-4 text-center text-sm">
        Already have an account?{" "}
        <button
          type="button"
          className="underline"
          onClick={() => {
            setError(undefined)
            setView("login")
          }}
        >
          Log in
        </button>
      </p>
    )
    return (
      <main className="mx-auto max-w-sm p-6">
        {view === "login" ? (
          <LoginForm
            pending={pending}
            error={error}
            onSubmit={({ email, password }) => {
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
          />
        ) : (
          <SignupForm
            pending={pending}
            error={error}
            onSubmit={({ name, email, password }) => {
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
          />
        )}
        {switcher}
      </main>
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
      <main className="mx-auto max-w-sm p-6">
        <p className="text-sm text-muted-foreground">Loading teams…</p>
      </main>
    )
  }

  if (teamsState === "error" || teams.length === 0 || activeTeamId === undefined) {
    return (
      <main className="mx-auto max-w-sm p-6">
        <p role="alert" className="text-sm text-red-600">
          {teamsError ?? "No teams found for this account yet."}
        </p>
        <button type="button" className="mt-4 underline" onClick={retryTeams}>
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
      <div className="mx-auto max-w-[1200px] px-6 pb-8">
        <div className="max-w-sm">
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
