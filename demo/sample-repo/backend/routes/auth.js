const express = require('express');
const { authenticateUser } = require('../services/authService');

const router = express.Router();

router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const result = await authenticateUser(email, password);
  if (!result) return res.status(401).json({ error: 'Invalid credentials' });
  res.json(result);
});

module.exports = router;
