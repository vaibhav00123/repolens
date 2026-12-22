import { afterEach, describe, expect, it, vi } from "vitest";
import { AIProviderError, fetchAIProviderJson } from "@/lib/ai/provider";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AI provider request reliability", () => {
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
});
