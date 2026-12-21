const express = require('express');
const authRoutes = require('./routes/auth');
const appointmentRoutes = require('./routes/appointments');

const app = express();
app.use(express.json());
app.use('/api', authRoutes);
app.use('/api', appointmentRoutes);

app.listen(process.env.PORT || 3000, () => console.log('Clinic booking API running'));
