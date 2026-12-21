'use strict';
const { createServer } = require('./src/app');

const port = process.env.PORT || 3000;
createServer().listen(port, () => {
  console.log(`RepoLens running at http://localhost:${port}`);
  console.log(process.env.GEMINI_API_KEY
    ? 'AI answers: Gemini configured.'
    : 'AI answers: deterministic evidence mode (set GEMINI_API_KEY to enable Gemini).');
});
