import JSZip from "jszip";
import type { Readable } from "node:stream";
import { LIMITS, sanitizeArchivePath } from "../security";
import { shouldExcludePath } from "../analysis/exclusions";
import { RepoLensError, type ExcludedFileEntry, type RawRepoFile } from "../types";

export interface ExtractionResult {
  files: RawRepoFile[];
  excluded: ExcludedFileEntry[];
  rootPrefixStripped: string | null;
}

interface ZipEntryMetadata {
  crc32?: number;
  uncompressedSize?: number;
}

type BoundedEntryResult =
  | { status: "ok"; buffer: Buffer }
  | { status: "too_large"; observedBytes: number };

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function updateCrc32(crc: number, chunk: Buffer): number {
  let value = crc;
  for (let index = 0; index < chunk.length; index++) {
    value = CRC32_TABLE[(value ^ chunk[index]) & 0xff] ^ (value >>> 8);
  }
  return value >>> 0;
}

function corruptedZipError(): RepoLensError {
  return new RepoLensError({
    code: "CORRUPTED_ZIP",
    message: "Could not read the ZIP archive.",
    reason: "A file entry is corrupted, has an invalid checksum, or uses unsupported compression data.",
    recoveryAction: "Re-create the ZIP archive (unencrypted) and upload it again.",
    retryable: true,
  });
}

function repositoryTooLargeError(): RepoLensError {
  return new RepoLensError({
    code: "REPOSITORY_TOO_LARGE",
    message: "Repository exceeds maximum uncompressed analysis size.",
    recoveryAction: "Remove large assets or generated files and upload again.",
    retryable: true,
  });
}

/**
 * Decompress one entry through JSZip's Node stream API and retain at most maxBytes.
 * CRC is calculated during this bounded pass, avoiding JSZip's eager all-entry CRC pass.
 */
async function readEntryWithinLimit(
  entry: JSZip.JSZipObject,
  maxBytes: number
): Promise<BoundedEntryResult> {
  const stream = entry.nodeStream("nodebuffer") as Readable;

  return new Promise<BoundedEntryResult>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let crc = 0xffffffff;
    let exceeded = false;
    let observedBytes = 0;
    let settled = false;

    const cleanup = () => {
      stream.removeListener("data", onData);
      stream.removeListener("end", onEnd);
      stream.removeListener("error", onError);
      stream.removeListener("close", onClose);
    };

    const finishTooLarge = () => {
      if (settled) return;
      settled = true;
      cleanup();
      // Destroying a JSZip stream mid-decompression makes its internal
      // worker push after EOF (uncaught). Pause instead and swallow any
      // late stream error; no further chunks are retained.
      stream.on("error", () => {});
      stream.pause();
      resolve({ status: "too_large", observedBytes });
    };

    const fail = () => {
      if (settled) return;
      settled = true;
      stream.destroy();
      cleanup();
      reject(corruptedZipError());
    };

    const onData = (value: Buffer | Uint8Array | string) => {
      if (settled || exceeded) return;
      const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
      if (totalBytes + chunk.length > maxBytes) {
        exceeded = true;
        observedBytes = totalBytes + chunk.length;
        chunks.length = 0;
        finishTooLarge();
        return;
      }

      chunks.push(chunk);
      totalBytes += chunk.length;
      crc = updateCrc32(crc, chunk);
    };

    const onEnd = () => {
      if (settled) return;
      if (exceeded) {
        finishTooLarge();
        return;
      }

      const metadata = (entry as JSZip.JSZipObject & { _data?: ZipEntryMetadata })._data;
      const expectedCrc = metadata?.crc32;
      const actualCrc = (crc ^ 0xffffffff) >>> 0;
      if (typeof expectedCrc === "number" && actualCrc !== (expectedCrc >>> 0)) {
        fail();
        return;
      }

      settled = true;
      cleanup();
      resolve({ status: "ok", buffer: Buffer.concat(chunks, totalBytes) });
    };

    const onError = () => {
      if (exceeded) finishTooLarge();
      else fail();
    };

    const onClose = () => {
      if (settled) return;
      if (exceeded) finishTooLarge();
      else fail();
    };

    stream.on("data", onData);
    stream.once("end", onEnd);
    stream.once("error", onError);
    stream.once("close", onClose);
  });
}

/**
 * Safely extracts repository files from an in-memory ZIP buffer.
 * Protects against path traversal, zip bombs, oversized files, and corrupted archives.
 */
export interface ExtractZipOptions {
  /** Compressed-archive cap; defaults to the browser-upload limit. */
  maxArchiveBytes?: number;
}

export async function extractZipSafely(
  zipBuffer: Buffer,
  options: ExtractZipOptions = {}
): Promise<ExtractionResult> {
  const maxArchiveBytes = Math.max(
    0,
    Math.floor(options.maxArchiveBytes ?? LIMITS.maxZipBytes)
  );
  if (zipBuffer.length === 0) {
    throw new RepoLensError({
      code: "EMPTY_ZIP",
      message: "The uploaded ZIP file is empty.",
      recoveryAction: "Select a non-empty repository ZIP archive and try again.",
      retryable: true,
    });
  }

  if (zipBuffer.length > maxArchiveBytes) {
    throw new RepoLensError({
      code: "ZIP_TOO_LARGE",
      message: `Archive exceeds the ${Math.round(maxArchiveBytes / (1024 * 1024))} MB limit.`,
      reason: `Archive size is ${(zipBuffer.length / (1024 * 1024)).toFixed(1)} MB.`,
      recoveryAction:
        "Exclude build artifacts (node_modules, dist, .git) and large media, or import the repository from GitHub instead.",
      retryable: true,
    }, 413);
  }

  let zip: JSZip;
  try {
    // CRC is checked per entry while streaming below. Enabling JSZip's global
    // checkCRC32 here would eagerly decompress every entry before our size caps run.
    zip = await JSZip.loadAsync(zipBuffer, { checkCRC32: false });
  } catch {
    throw new RepoLensError({
      code: "CORRUPTED_ZIP",
      message: "Could not read the ZIP archive.",
      reason: "The file may be corrupted, password-protected, or not a valid ZIP format.",
      recoveryAction: "Re-create the ZIP archive (unencrypted) and upload it again.",
      retryable: true,
    });
  }

  const allEntries = Object.values(zip.files);
  if (allEntries.length === 0) {
    throw new RepoLensError({
      code: "EMPTY_ZIP",
      message: "The ZIP archive does not contain any files.",
      recoveryAction: "Upload a ZIP archive containing your project's source files.",
      retryable: true,
    });
  }

  if (allEntries.length > LIMITS.maxZipEntries) {
    throw new RepoLensError({
      code: "TOO_MANY_ZIP_ENTRIES",
      message: `ZIP archive contains too many entries (${allEntries.length} > ${LIMITS.maxZipEntries}).`,
      reason: "This limit protects against zip-bomb extraction attacks and memory exhaustion.",
      recoveryAction:
        "Remove node_modules, virtualenvs, and build folders before creating the ZIP archive.",
      retryable: true,
    });
  }

  const excluded: ExcludedFileEntry[] = [];
  const validEntries: Array<{ entry: JSZip.JSZipObject; safePath: string }> = [];

  for (const entry of allEntries) {
    if (entry.dir) continue;
    const rawName =
      (entry as JSZip.JSZipObject & { unsafeOriginalName?: string })
        .unsafeOriginalName ?? entry.name;
    const safePath = sanitizeArchivePath(rawName);
    if (!safePath) {
      excluded.push({ path: rawName.slice(0, 120), reason: "Blocked unsafe archive path" });
      continue;
    }
    validEntries.push({ entry, safePath });
  }

  if (validEntries.length === 0) {
    throw new RepoLensError({
      code: "EMPTY_REPOSITORY",
      message: "No valid files were found inside the ZIP archive.",
      recoveryAction: "Confirm the archive contains readable project source files.",
      retryable: true,
    });
  }

  // Strip single common top-level root directory (standard GitHub ZIP structure like repo-main/...).
  let rootPrefixStripped: string | null = null;
  const firstSegments = new Set(
    validEntries
      .map((item) => item.safePath.split("/"))
      .filter((parts) => parts.length > 1)
      .map((parts) => parts[0])
  );
  const hasRootLevelFile = validEntries.some((item) => !item.safePath.includes("/"));
  if (!hasRootLevelFile && firstSegments.size === 1) {
    rootPrefixStripped = Array.from(firstSegments)[0];
  }

  const files: RawRepoFile[] = [];
  let totalUncompressed = 0;
  const maxFileBytes = Math.max(0, Math.floor(LIMITS.maxFileBytes));
  const maxTotalBytes = Math.max(0, Math.floor(LIMITS.maxTotalUncompressedBytes));

  for (const { entry, safePath } of validEntries) {
    const finalPath =
      rootPrefixStripped && safePath.startsWith(`${rootPrefixStripped}/`)
        ? safePath.slice(rootPrefixStripped.length + 1)
        : safePath;

    if (!finalPath) continue;

    // Skip generated/dependency folders, binary/media assets, lockfiles,
    // minified bundles and source maps BEFORE opening their decompression
    // streams, so they neither cost memory nor count against the
    // uncompressed-size budget. (Size 0: per-file size is enforced below.)
    const skipReason = shouldExcludePath(finalPath, 0, Number.MAX_SAFE_INTEGER);
    if (skipReason) {
      excluded.push({ path: finalPath, reason: skipReason });
      continue;
    }

    const remainingTotal = maxTotalBytes - totalUncompressed;
    if (remainingTotal <= 0) {
      excluded.push({
        path: finalPath,
        reason: `Skipped: repository uncompressed size limit (${Math.round(maxTotalBytes / (1024 * 1024))} MB) reached`,
      });
      if (files.length === 0) throw repositoryTooLargeError();
      break;
    }

    const entryLimit = Math.min(maxFileBytes, remainingTotal);
    const metadata = (entry as JSZip.JSZipObject & { _data?: ZipEntryMetadata })._data;
    const declaredSize = metadata?.uncompressedSize;
    const declaredOversized =
      typeof declaredSize === "number" && Number.isFinite(declaredSize) && declaredSize > entryLimit;

    if (declaredOversized) {
      const exceededRepositoryLimit = declaredSize > remainingTotal;
      excluded.push({
        path: finalPath,
        reason: exceededRepositoryLimit
          ? `Skipped: repository uncompressed size limit (${Math.round(maxTotalBytes / (1024 * 1024))} MB) reached`
          : `Skipped: file exceeds maximum analysis size (${Math.round(maxFileBytes / 1024)} KB)`,
        size: declaredSize,
      });
      if (exceededRepositoryLimit) {
        if (files.length === 0) throw repositoryTooLargeError();
        break;
      }
      continue;
    }

    const extracted = await readEntryWithinLimit(entry, entryLimit);
    if (extracted.status === "too_large") {
      const exceededRepositoryLimit = extracted.observedBytes > remainingTotal;
      totalUncompressed += extracted.observedBytes;
      excluded.push({
        path: finalPath,
        reason: exceededRepositoryLimit
          ? `Skipped: repository uncompressed size limit (${Math.round(maxTotalBytes / (1024 * 1024))} MB) reached`
          : `Skipped: file exceeds maximum analysis size (${Math.round(maxFileBytes / 1024)} KB)`,
        size: extracted.observedBytes,
      });
      if (exceededRepositoryLimit) {
        if (files.length === 0) throw repositoryTooLargeError();
        break;
      }
      continue;
    }

    totalUncompressed += extracted.buffer.length;
    files.push({
      path: finalPath,
      content: extracted.buffer,
      size: extracted.buffer.length,
    });
  }

  return { files, excluded, rootPrefixStripped };
}
