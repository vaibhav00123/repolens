import { describe, expect, it } from "vitest";
import type { RetrievedChunk } from "@/lib/retrieval";
import { getChunkEvidenceExcerpt } from "@/lib/retrieval";
import { parseCitationsFromText } from "@/lib/ai/provider";

function makeChunk(overrides: Partial<RetrievedChunk> = {}): RetrievedChunk {
  return {
    filePath: "src/auth.ts",
    startLine: 10,
    endLine: 14,
    symbolName: "authenticate",
    chunkType: "symbol",
    content: [
      "export function authenticate() {",
      "  const user = findUser();",
      "  return user;",
      "}",
      "export const ready = true;",
    ].join("\n"),
    score: 12,
    ...overrides,
  };
}

describe("Retrieved evidence ranges and AI citation parsing", () => {
  it("calculates the exact full-line range included in the model context", () => {
    const chunk = makeChunk();
    expect(getChunkEvidenceExcerpt(chunk)).toEqual({
      content: chunk.content,
      startLine: 10,
      endLine: 14,
    });
  });

  it("excludes a partially truncated final line from the evidence range", () => {
    const chunk = makeChunk({
      startLine: 20,
      endLine: 22,
      content: "A".repeat(1700) + "\n" + "B".repeat(200),
    });

    const excerpt = getChunkEvidenceExcerpt(chunk, 1800);
    expect(excerpt?.startLine).toBe(20);
    expect(excerpt?.endLine).toBe(20);
    expect(excerpt?.content).toBe("A".repeat(1700));
  });

  it("returns no evidence when the character budget cannot include one complete line", () => {
    const chunk = makeChunk({ content: "x".repeat(1801) });
    expect(getChunkEvidenceExcerpt(chunk, 1800)).toBeNull();
  });

  it("accepts an exact path and line range contained in a retrieved excerpt", () => {
    const citations = parseCitationsFromText(
      "The login flow is implemented in `src/auth.ts` (lines 11-13).",
      [makeChunk()]
    );

    expect(citations).toEqual([{
      filePath: "src/auth.ts",
      startLine: 11,
      endLine: 13,
      symbolName: "authenticate",
    }]);
  });

  it("defaults a path-only citation to the retrieved excerpt range", () => {
    const citations = parseCitationsFromText(
      "See `src/auth.ts` for the implementation.",
      [makeChunk()]
    );

    expect(citations[0]).toMatchObject({
      filePath: "src/auth.ts",
      startLine: 10,
      endLine: 14,
    });
  });

  it("rejects out-of-range lines, paths not retrieved, and basename-only citations", () => {
    const chunk = makeChunk();
    expect(parseCitationsFromText(
      "See `src/auth.ts` (lines 9-15).",
      [chunk]
    )).toEqual([]);
    expect(parseCitationsFromText(
      "See `src/other.ts` (lines 10-12).",
      [chunk]
    )).toEqual([]);
    expect(parseCitationsFromText(
      "See `auth.ts` (lines 10-12).",
      [chunk]
    )).toEqual([]);
  });
});
