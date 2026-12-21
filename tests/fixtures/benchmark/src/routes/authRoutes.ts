import express from 'express';
import { authenticateUser } from '@lib/authService';
const router = express.Router();
router.post('/login', async (req, res) => {
  const session = await authenticateUser(req.body.email, req.body.password);
  res.json(session);
});
export default router;
