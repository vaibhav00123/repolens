const { findAppointments } = require('../models/appointmentModel');

async function listAppointments() {
  return findAppointments();
}

module.exports = { listAppointments };
