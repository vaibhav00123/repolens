import { beforeEach, describe, expect, it, vi } from "vitest";

const { authMock, findFirstMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  findFirstMock: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth: authMock }));
vi.mock("@/lib/db", () => ({
  prisma: {
    project: {
      findFirst: findFirstMock,
    },
  },
}));

import { getAuthenticatedUser, requireProjectAccess } from "@/lib/authz";

beforeEach(() => {
  authMock.mockReset();
  findFirstMock.mockReset();
});

describe("project authentication and ownership", () => {
  it("rejects requests without an authenticated session", async () => {
    authMock.mockResolvedValue(null);

    const result = await requireProjectAccess("project-a");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
    expect(findFirstMock).not.toHaveBeenCalled();
  });

  it("returns 404 when the project is not owned by the signed-in user", async () => {
    authMock.mockResolvedValue({
      user: { id: "user-a", githubLogin: "alice" },
    });
    findFirstMock.mockResolvedValue(null);

    const result = await requireProjectAccess("project-b");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(404);
    expect(findFirstMock).toHaveBeenCalledWith({
      where: { id: "project-b", userId: "user-a" },
      select: { id: true },
    });
  });

  it("allows access only after matching the project owner", async () => {
    authMock.mockResolvedValue({
      user: { id: "user-a", githubLogin: "alice" },
    });
    findFirstMock.mockResolvedValue({ id: "project-a" });

    const result = await requireProjectAccess("project-a");

    expect(result).toEqual({
      ok: true,
      user: { id: "user-a", githubLogin: "alice" },
    });
  });

  it("returns the signed-in user's stable database ID", async () => {
    authMock.mockResolvedValue({
      user: { id: "user-a", githubLogin: "alice" },
    });

    await expect(getAuthenticatedUser()).resolves.toEqual({
      id: "user-a",
      githubLogin: "alice",
    });
  });
});
