import { useState, type FormEvent } from "react";
import { registerRequest } from "../api/authApi";

export function RegisterForm({ onSuccess }: { onSuccess: (token: string) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const res = await registerRequest({ name, email, password, workspaceName });
    onSuccess(res.token);
  }

  return (
    <form onSubmit={handleSubmit}>
      <h2>Create TaskPulse Account</h2>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
      <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
      <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" />
      <input
        value={workspaceName}
        onChange={(e) => setWorkspaceName(e.target.value)}
        placeholder="Workspace"
      />
      <button type="submit">Create Account</button>
    </form>
  );
}
