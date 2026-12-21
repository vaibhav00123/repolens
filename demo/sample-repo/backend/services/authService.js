const jwt = require('jsonwebtoken');
const { findUserByEmail } = require('../models/userModel');

// Verifies credentials and returns a signed token for the session.
async function authenticateUser(email, password) {
  const user = await findUserByEmail(email);
  if (!user || user.passwordHash !== password) return null;
  const token = jwt.sign({ sub: user.id }, process.env.JWT_SECRET || 'dev-only');
  return { token, user: { id: user.id, email: user.email } };
}

module.exports = { authenticateUser };
