import JSZip from "jszip";
import { LIMITS, sanitizeArchivePath } from "../security";
import { RepoLensError, type ExcludedFileEntry, type RawRepoFile } from "../types";

export interface ExtractionResult {
  files: RawRepoFile[];
  excluded: ExcludedFileEntry[];
  rootPrefixStripped: string | null;
}

/**
 * Safely extracts repository files from an in-memory ZIP buffer.
 * Protects against path traversal, zip bombs, oversized files, and corrupted archives.
 */
export async function extractZipSafely(
  zipBuffer: Buffer
): Promise<ExtractionResult> {
  if (zipBuffer.length === 0) {
    throw new RepoLensError({
      code: "EMPTY_ZIP",
      message: "The uploaded ZIP file is empty.",
      recoveryAction: "Select a non-empty repository ZIP archive and try again.",
      retryable: true,
    });
  }

  if (zipBuffer.length > LIMITS.maxZipBytes) {
    throw new RepoLensError({
      code: "ZIP_TOO_LARGE",
      message: `ZIP file exceeds the ${Math.round(LIMITS.maxZipBytes / (1024 * 1024))} MB limit.`,
      reason: `Uploaded archive size is ${(zipBuffer.length / (1024 * 1024)).toFixed(1)} MB.`,
      recoveryAction:
        "Exclude build artifacts (node_modules, dist, .git) before zipping, or increase REPOLENS_MAX_ZIP_MB.",
      retryable: true,
    });
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipBuffer, { checkCRC32: true });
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

  // Strip single common top-level root directory (standard GitHub ZIP structure like repo-main/...)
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

  for (const { entry, safePath } of validEntries) {
    const finalPath =
      rootPrefixStripped && safePath.startsWith(`${rootPrefixStripped}/`)
        ? safePath.slice(rootPrefixStripped.length + 1)
        : safePath;

    if (!finalPath) continue;

    // Quickly skip clearly huge/excluded directories before decompressing to stay safe against zip bombs
    const parts = finalPath.split("/");
    if (
      parts.slice(0, -1).some((p) =>
        ["node_modules", ".git", "__MACOSX", "dist", "build", ".next", ".venv", "venv", "vendor", "target"].includes(p)
      )
    ) {
      excluded.push({ path: finalPath, reason: "Excluded directory" });
      continue;
    }

    const buffer = await entry.async("nodebuffer");
    totalUncompressed += buffer.length;
    if (totalUncompressed > LIMITS.maxTotalUncompressedBytes) {
      excluded.push({
        path: finalPath,
        reason: `Skipped: repository uncompressed size limit (${Math.round(LIMITS.maxTotalUncompressedBytes / (1024 * 1024))} MB) reached`,
        size: buffer.length,
      });
      if (files.length === 0) {
        throw new RepoLensError({
          code: "REPOSITORY_TOO_LARGE",
          message: "Repository exceeds maximum uncompressed analysis size.",
          recoveryAction: "Remove large assets or generated files and upload again.",
          retryable: true,
        });
      }
      break;
    }

    files.push({
      path: finalPath,
      content: buffer,
      size: buffer.length,
    });
  }

  return { files, excluded, rootPrefixStripped };
}
