// Runs before every test file (see vitest.config.ts setupFiles).
//
// Integration tests write real rows, so they must never run against the
// database in DATABASE_URL — on a deployed setup that is production Neon.
// They run only when TEST_DATABASE_URL points at a throwaway database
// (e.g. a Neon dev branch); this setup swaps it in before any test file
// imports the Prisma client.
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.DIRECT_URL =
    process.env.TEST_DIRECT_URL ?? process.env.TEST_DATABASE_URL;
}
