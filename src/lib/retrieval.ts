import { prisma } from "./db";
import type { SourceCitation } from "./types";

export interface RetrievedChunk {
  filePath: string;
  startLine: number;
  endLine: number;
  symbolName: string | null;
  chunkType: string;
  content: string;
  score: number;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "how", "what",
  "where", "which", "does", "who", "when", "why", "can", "you", "show", "me",
  "tell", "about", "explain", "is", "in", "on", "to", "of", "a", "an", "it",
  "be", "as", "at", "by", "or", "if", "into", "file", "files", "code", "project",
  "repo", "repository", "work", "works", "handled", "implemented", "used",
]);

function tokenizeQuery(query: string): string[] {
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9_./:-]+/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
    )
  );
}

/**
 * Project-isolated lexical retrieval over indexed CodeChunks.
 * Never leaks data from another projectId.
 */
export async function retrieveRelevantChunks(
  projectId: string,
  query: string,
  topK = 8
): Promise<RetrievedChunk[]> {
  const tokens = tokenizeQuery(query);
  const chunks = await prisma.codeChunk.findMany({
    where: { projectId },
    select: {
      path: true,
      startLine: true,
      endLine: true,
      symbolName: true,
      chunkType: true,
      content: true,
      keywords: true,
    },
  });

  if (chunks.length === 0) return [];

  // Fallback for broad overview queries like "Explain the overall architecture"
  const isOverviewQuery =
    /architecture|overview|structure|summary|start|entry|stack/i.test(query);

  const scored: RetrievedChunk[] = chunks.map((chunk) => {
    const pathLower = chunk.path.toLowerCase();
    const symLower = (chunk.symbolName ?? "").toLowerCase();
    const kwLower = chunk.keywords.toLowerCase();
    const contentLower = chunk.content.toLowerCase();
    let score = 0;

    for (const token of tokens) {
      if (symLower === token) score += 20;
      else if (symLower.includes(token)) score += 10;

      if (pathLower.includes(token)) score += 8;
      if (kwLower.includes(token)) score += 4;
      if (contentLower.includes(token)) score += 2;
    }

    // Domain boosts for common developer questions
    if (/auth|login|register|jwt|session|password/i.test(query)) {
      if (/auth|login|register|middleware/i.test(pathLower)) score += 6;
    }
    if (/database|db|model|schema|prisma|sql/i.test(query)) {
      if (/schema\.prisma|db\/|models?\/|\.sql$/i.test(pathLower)) score += 8;
    }
    if (/frontend|backend|api|connect|endpoint|route/i.test(query)) {
      if (/api\/|routes?\/|controllers?\/|server\./i.test(pathLower)) score += 5;
    }
    if (/setup|run|install|start|env|config/i.test(query)) {
      if (/readme|package\.json|\.env\.example|docker/i.test(pathLower)) score += 8;
    }
    if (/error|exception|catch/i.test(query)) {
      if (/throw|error|catch/i.test(contentLower)) score += 3;
    }
    if (isOverviewQuery) {
      if (/^readme/i.test(pathLower)) score += 14;
      if (pathLower === "package.json") score += 12;
      if (/server\.|app\.|main\./i.test(pathLower)) score += 8;
      if (/schema\.prisma/i.test(pathLower)) score += 7;
    }

    // Slight preference for symbol chunks when matching specifically
    if (chunk.chunkType === "symbol" && tokens.length > 0 && score > 0) {
      score += 1.5;
    }

    return {
      filePath: chunk.path,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      symbolName: chunk.symbolName,
      chunkType: chunk.chunkType,
      content: chunk.content,
      score,
    };
  });

  const matched = scored.filter((c) => c.score > 0).sort((a, b) => b.score - a.score);

  // Deduplicate keeping max 2 chunks per file so context stays diverse
  const perFile = new Map<string, number>();
  const finalChunks: RetrievedChunk[] = [];
  for (const item of matched) {
    const count = perFile.get(item.filePath) ?? 0;
    if (count >= 2) continue;
    perFile.set(item.filePath, count + 1);
    finalChunks.push(item);
    if (finalChunks.length >= topK) break;
  }

  return finalChunks;
}

/**
 * Returns the exact line range represented by the excerpt sent to the model.
 * When a chunk is cut at the character budget, a partial final line is excluded.
 */
export function getChunkEvidenceExcerpt(
  chunk: RetrievedChunk,
  maxChars = 1800
): { content: string; startLine: number; endLine: number } | null {
  if (
    !Number.isSafeInteger(chunk.startLine) ||
    !Number.isSafeInteger(chunk.endLine) ||
    chunk.startLine < 1 ||
    chunk.endLine < chunk.startLine ||
    maxChars < 1
  ) {
    return null;
  }

  let excerpt = chunk.content;
  if (excerpt.length > maxChars) {
    const bounded = excerpt.slice(0, maxChars);
    const lastNewline = bounded.lastIndexOf("\\n");
    if (lastNewline < 0) return null;
    excerpt = bounded.slice(0, lastNewline);
  }

  const declaredLineCount = chunk.endLine - chunk.startLine + 1;
  const excerptLines = excerpt.split(/\\r?\\n/).slice(0, declaredLineCount);
  if (excerptLines.length === 0) return null;

  const content = excerptLines.join("\\n");
  if (!content) return null;

  return {
    content,
    startLine: chunk.startLine,
    endLine: chunk.startLine + excerptLines.length - 1,
  };
}

type CitationInput = {
  filePath: string;
  startLine?: number;
  endLine?: number;
  symbolName?: string;
};

function findCoveringChunk(
  citation: CitationInput,
  allowedChunks: RetrievedChunk[],
  startLine: number,
  endLine: number
): RetrievedChunk | undefined {
  return allowedChunks.find((chunk) =>
    chunk.filePath === citation.filePath &&
    startLine >= chunk.startLine &&
    endLine <= chunk.endLine &&
    (!citation.symbolName || !chunk.symbolName || citation.symbolName === chunk.symbolName)
  );
}

/**
 * Verifies that a citation comes from a retrieved chunk in this project, that its
 * line range exists, and that the indexed excerpt exactly matches the stored file.
 * This checks source provenance, not semantic entailment of an AI-generated claim.
 */
export async function verifyCitations(
  projectId: string,
  citations: CitationInput[],
  allowedChunks: RetrievedChunk[]
): Promise<SourceCitation[]> {
  if (citations.length === 0 || allowedChunks.length === 0) return [];

  const allowedPaths = new Set(allowedChunks.map((chunk) => chunk.filePath));
  const requestedPaths = Array.from(new Set(
    citations.map((citation) => citation.filePath).filter((filePath) => allowedPaths.has(filePath))
  ));
  if (requestedPaths.length === 0) return [];

  const files = await prisma.repositoryFile.findMany({
    where: { projectId, path: { in: requestedPaths } },
    select: { path: true, content: true },
  });
  const fileMap = new Map(files.map((file) => [file.path, file]));
  const verified: SourceCitation[] = [];
  const seen = new Set<string>();

  for (const citation of citations) {
    const file = fileMap.get(citation.filePath);
    if (!file) continue;

    const candidateChunks = allowedChunks.filter((chunk) =>
      chunk.filePath === citation.filePath &&
      (!citation.symbolName || !chunk.symbolName || citation.symbolName === chunk.symbolName)
    );
    if (candidateChunks.length === 0) continue;

    const lines = file.content.split(/\r?\n/);
    const startLine = citation.startLine;
    const endLine = citation.endLine ?? startLine;

    if (
      !Number.isSafeInteger(startLine) ||
      !Number.isSafeInteger(endLine) ||
      startLine === undefined ||
      endLine === undefined ||
      startLine < 1 ||
      endLine < startLine ||
      endLine > lines.length
    ) {
      continue;
    }

    const chunk = findCoveringChunk(citation, candidateChunks, startLine, endLine);
    if (!chunk) continue;

    const chunkLines = chunk.content.split(/\r?\n/);
    const offset = startLine - chunk.startLine;
    const sourceExcerpt = lines.slice(startLine - 1, endLine).join("\n");
    const indexedExcerpt = chunkLines.slice(offset, offset + (endLine - startLine + 1)).join("\n");

    // Reject stale or misaligned chunks instead of marking their citations verified.
    if (!sourceExcerpt || sourceExcerpt !== indexedExcerpt) continue;

    const key = `${citation.filePath}:${startLine}-${endLine}`;
    if (seen.has(key)) continue;
    seen.add(key);

    verified.push({
      filePath: citation.filePath,
      startLine,
      endLine,
      symbolName: citation.symbolName ?? chunk.symbolName ?? undefined,
      excerpt: sourceExcerpt.split("\n").slice(0, 3).join("\n").slice(0, 240),
      verified: true,
    });
  }

  return verified;
}
