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
 * Verifies AI-produced source citations against real indexed files and line counts
 * so fabricated paths or out-of-range line numbers are never presented as verified.
 */
export async function verifyCitations(
  projectId: string,
  citations: Array<{ filePath: string; startLine?: number; endLine?: number; symbolName?: string }>
): Promise<SourceCitation[]> {
  if (citations.length === 0) return [];
  const files = await prisma.repositoryFile.findMany({
    where: {
      projectId,
      path: { in: citations.map((c) => c.filePath) },
    },
    select: { path: true, lineCount: true, content: true },
  });
  const fileMap = new Map(files.map((f) => [f.path, f]));

  return citations
    .filter((c) => fileMap.has(c.filePath))
    .map((c) => {
      const f = fileMap.get(c.filePath)!;
      const start = c.startLine ? Math.max(1, Math.min(c.startLine, f.lineCount)) : undefined;
      const end = c.endLine
        ? Math.max(start ?? 1, Math.min(c.endLine, f.lineCount))
        : start;
      const lines = f.content.split(/\r?\n/);
      const excerpt = start
        ? lines.slice(start - 1, Math.min(start + 2, end ?? start)).join("\n").slice(0, 180)
        : undefined;
      return {
        filePath: c.filePath,
        startLine: start,
        endLine: end,
        symbolName: c.symbolName,
        excerpt,
        verified: true,
      };
    });
}
