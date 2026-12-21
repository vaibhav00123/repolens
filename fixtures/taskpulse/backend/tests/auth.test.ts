import { describe, expect, it } from "vitest";
import { AuthService } from "../src/services/AuthService";

describe("AuthService", () => {
  it("exposes register and login methods", () => {
    const service = new AuthService();
    expect(typeof service.register).toBe("function");
    expect(typeof service.login).toBe("function");
  });
});
