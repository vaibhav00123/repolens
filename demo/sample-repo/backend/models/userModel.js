// In a real app this queries the database; the demo keeps users in memory.
const users = [{ id: 1, email: 'doctor@clinic.test', passwordHash: 'demo' }];

async function findUserByEmail(email) {
  return users.find((u) => u.email === email) || null;
}

module.exports = { findUserByEmail };
