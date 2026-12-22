import { describe, expect, it } from "vitest";
import type { RetrievedChunk } from "@/lib/retrieval";
import { getChunkEvidenceExcerpt } from "@/lib/retrieval";
import { getSourceExcerptWithinBudget, parseCitationsFromText } from "@/lib/ai/provider";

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


  it("does not expose chunk content beyond its declared end line", () => {
    const chunk = makeChunk({
      startLine: 30,
      endLine: 31,
      content: "first line\\nsecond line\\nundeclared third line",
    });

    expect(getChunkEvidenceExcerpt(chunk)).toEqual({
      content: "first line\\nsecond line",
      startLine: 30,
      endLine: 31,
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

  it("rejects a path-only citation without an explicit line range", () => {
    expect(parseCitationsFromText(
      "See `src/auth.ts` for the implementation.",
      [makeChunk()]
    )).toEqual([]);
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

  it("keeps file-explanation citations inside the complete lines sent to the model", () => {
    const lines = ["first line", "second line", "third line"];
    const excerpt = getSourceExcerptWithinBudget(lines, 2, 3, 100);

    expect(excerpt).toEqual({
      content: "second line\nthird line",
      startLine: 2,
      endLine: 3,
    });
  });

  it("excludes a partial final line when a file explanation reaches its character budget", () => {
    const lines = ["A".repeat(1700), "B".repeat(200), "third line"];
    const excerpt = getSourceExcerptWithinBudget(lines, 1, 3, 1800);

    expect(excerpt).toEqual({
      content: "A".repeat(1700),
      startLine: 1,
      endLine: 1,
    });
  });

});
