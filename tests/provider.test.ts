import { afterEach, describe, expect, it, vi } from "vitest";
import { AIProviderError, fetchAIProviderJson, generateFileExplanation, generateRepoAnswer, getAIProviderStatus } from "@/lib/ai/provider";
import type { RetrievedChunk } from "@/lib/retrieval";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("AI provider request reliability", () => {
  it("detects Gemini configuration without exposing its API key", () => {
    vi.stubEnv("AI_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-secret");
    vi.stubEnv("GEMINI_MODEL", "");

    const status = getAIProviderStatus();
    expect(status).toMatchObject({
      configured: true,
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      envHint: "GEMINI_API_KEY configured",
    });
    expect(JSON.stringify(status)).not.toContain("test-gemini-secret");
  });

  it("retries a rate-limited response and returns the next valid response", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("rate limited", {
        status: 429,
        headers: { "retry-after": "0" },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchAIProviderJson(
      "https://provider.example.test/chat",
      { method: "POST" },
      "test-provider"
    );

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry non-transient authentication failures", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("secret provider detail should not leak", { status: 401 })
    );
    vi.stubGlobal("fetch", fetchMock);

    let caught: unknown;
    try {
      await fetchAIProviderJson(
        "https://provider.example.test/chat",
        { method: "POST" },
        "test-provider"
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AIProviderError);
    expect(caught).toMatchObject({ statusCode: 401, retryable: false });
    expect(String(caught)).not.toContain("secret provider detail");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a transient network failure", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error("socket reset"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchAIProviderJson(
      "https://provider.example.test/chat",
      { method: "POST" },
      "test-provider"
    );

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries a malformed success payload rather than returning invalid JSON data", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("not-json", { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchAIProviderJson(
      "https://provider.example.test/chat",
      { method: "POST" },
      "test-provider"
    );

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to deterministic repository citations after provider retries are exhausted", async () => {
    vi.stubEnv("AI_PROVIDER", "openai");
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network unavailable")));

    const chunk: RetrievedChunk = {
      filePath: "src/auth.ts",
      startLine: 4,
      endLine: 5,
      symbolName: "authenticate",
      chunkType: "symbol",
      content: "export function authenticate() {\n  return true;\n}",
      score: 10,
    };

    const answer = await generateRepoAnswer({
      projectName: "Example",
      question: "Where is auth handled?",
      history: [],
      chunks: [chunk],
    });

    expect(answer.providerUsed).toBe("static-retrieval-fallback");
    expect(answer.content).toContain("AI provider temporarily unavailable");
    expect(answer.rawCitations).toEqual([{
      filePath: "src/auth.ts",
      startLine: 4,
      endLine: 5,
      symbolName: "authenticate",
    }]);
  });


  it("falls back to indexed structural metadata when file explanation provider calls fail", async () => {
    vi.stubEnv("AI_PROVIDER", "openai");
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network unavailable")));

    const result = await generateFileExplanation({
      projectName: "Example",
      filePath: "src/auth.ts",
      language: "TypeScript",
      category: "service",
      content: "export function authenticate() {\n  return true;\n}",
      startLine: 1,
      endLine: 2,
      symbols: [{
        name: "authenticate",
        kind: "function",
        startLine: 1,
        endLine: 2,
      }],
      imports: [],
      dependents: [],
    });

    expect(result.providerUsed).toBe("static-analysis-fallback");
    expect(result.explanation).toContain("AI provider temporarily unavailable");
    expect(result.sources).toEqual([{
      filePath: "src/auth.ts",
      startLine: 1,
      endLine: 2,
      verified: true,
    }]);
  });

});
