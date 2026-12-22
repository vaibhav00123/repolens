import { useState } from "react";
import { LoginForm } from "./components/LoginForm";
import { TaskBoard } from "./components/TaskBoard";

export function App() {
  const [token, setToken] = useState<string | null>(null);

  if (!token) {
    return <LoginForm onSuccess={setToken} />;
  }

  return (
    <main>
      <header>
        <h1>TaskPulse</h1>
        <button onClick={() => setToken(null)}>Sign Out</button>
      </header>
      <TaskBoard token={token} />
    </main>
  );
}
