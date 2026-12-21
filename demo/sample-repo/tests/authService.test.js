const { test } = require('node:test');
const assert = require('node:assert');
const { authenticateUser } = require('../backend/services/authService');

test('authenticateUser rejects a wrong password', async () => {
  assert.equal(await authenticateUser('doctor@clinic.test', 'wrong'), null);
});
