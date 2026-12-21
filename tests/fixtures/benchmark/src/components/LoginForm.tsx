import React, { useState } from 'react';
import { login } from '../api/client';
export function LoginForm() {
  const [email, setEmail] = useState('');
  const submit = async () => { await login(email, 'pw'); };
  return <button onClick={submit}>Login</button>;
}
