'use strict';
/** Central, transparent limits. Shown in the UI; env can tighten/raise within reason. */
const num = (name, dflt) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : dflt;
};
module.exports = {
  maxFiles: num('REPOLENS_MAX_FILES', 400),
  maxFileBytes: num('REPOLENS_MAX_FILE_KB', 200) * 1024,
  maxTotalBytes: num('REPOLENS_MAX_TOTAL_MB', 32) * 1024 * 1024,
  maxZipBytes: num('REPOLENS_MAX_ZIP_MB', 15) * 1024 * 1024,
  maxZipEntries: num('REPOLENS_MAX_ZIP_ENTRIES', 2000),
  maxZipDecompressedBytes: num('REPOLENS_MAX_ZIP_DECOMPRESSED_MB', 64) * 1024 * 1024,
  maxZipEntryBytes: num('REPOLENS_MAX_ZIP_ENTRY_MB', 5) * 1024 * 1024,
  maxPathDepth: num('REPOLENS_MAX_PATH_DEPTH', 24),
  githubConcurrency: num('REPOLENS_GITHUB_CONCURRENCY', 6),
  githubTimeoutMs: num('REPOLENS_GITHUB_TIMEOUT_MS', 15000),
  githubRetries: num('REPOLENS_GITHUB_RETRIES', 2),
  requestBodyBytes: 64 * 1024,
  rateLimitPerMinute: num('REPOLENS_RATE_LIMIT_PER_MINUTE', 120),
  dataDir: process.env.REPOLENS_DATA_DIR || null, // null -> <repo>/data
  publicLimits() {
    return {
      maxFiles: this.maxFiles, maxFileKB: this.maxFileBytes / 1024,
      maxTotalMB: this.maxTotalBytes / 1048576, maxZipMB: this.maxZipBytes / 1048576,
      maxZipEntries: this.maxZipEntries,
      maxZipDecompressedMB: this.maxZipDecompressedBytes / 1048576,
      publicReposOnly: true, singleUser: true,
    };
  },
};
