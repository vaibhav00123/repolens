// Browser side: login form talks to the API.
async function login(email, password) {
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return res.json();
}

async function loadAppointments() {
  const res = await fetch('/api/appointments');
  return res.json();
}
