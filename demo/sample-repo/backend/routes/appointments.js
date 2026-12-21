const express = require('express');
const { listAppointments } = require('../services/appointmentService');

const router = express.Router();

router.get('/appointments', async (req, res) => {
  res.json(await listAppointments());
});

module.exports = router;
