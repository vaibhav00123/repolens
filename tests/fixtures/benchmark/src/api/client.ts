export async function login(email: string, password: string) {
  const res = await fetch('/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  return res.json();
}
export async function loadLazy() { return import('../services/authService'); }
