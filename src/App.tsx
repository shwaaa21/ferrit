import { useState } from "react"
import { Dashboard } from "./ui/routes/Dashboard.tsx"

function App() {
  const [currentTeamId, setCurrentTeamId] = useState("t-personal")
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
