import { useState } from "react"
import { authClient } from "./ui/api/auth-client.ts"
import { SignupForm } from "./ui/components/SignupForm.tsx"
import { LoginForm } from "./ui/components/LoginForm.tsx"
import { Dashboard } from "./ui/routes/Dashboard.tsx"

function App() {
  const { data: session, isPending } = authClient.useSession()
  const [view, setView] = useState<"login" | "signup">("login")
  const [currentTeamId, setCurrentTeamId] = useState("t-personal")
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

  return (
    <Dashboard
      teams={[{ id: "t-personal", name: "My team" }]}
      currentTeamId={currentTeamId}
      monitors={[]}
      checks={[]}
      state="success"
      onRetry={() => {}}
      onTeamChange={setCurrentTeamId}
    />
  )
}

export default App
