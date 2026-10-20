import { describe, expect, it } from "vitest";
import { parseRequestAuthentication } from "@/lib/auth/request-context";

describe("parseRequestAuthentication", () => {
  it("usa cookies quando Authorization não foi enviado", () => {
    expect(parseRequestAuthentication(null)).toEqual({ kind: "cookie" });
  });

  it("aceita um Bearer token estrito", () => {
    expect(parseRequestAuthentication("Bearer access-token.123")).toEqual({
      kind: "bearer",
      token: "access-token.123"
    });
    expect(parseRequestAuthentication("bearer access-token")).toEqual({
      kind: "bearer",
      token: "access-token"
    });
  });

  it.each([
    "",
    "Basic abc",
    "Bearer",
    "Bearer ",
    "Bearer token extra",
    " Bearer token",
    "Bearer token\n"
  ])("rejeita Authorization malformado: %j", (authorization) => {
    expect(parseRequestAuthentication(authorization)).toEqual({ kind: "invalid" });
  });
});
