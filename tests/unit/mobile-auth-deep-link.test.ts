import { describe, expect, it } from "vitest";

import { parseRecoveryLink, validateNewPassword } from "../../mobile/src/auth/deep-links";

describe("mobile password recovery deep links", () => {
  it("parses implicit-flow recovery tokens", () => {
    expect(parseRecoveryLink("talkito://reset-password#access_token=a&refresh_token=b&type=recovery")).toEqual({
      type: "recovery",
      accessToken: "a",
      refreshToken: "b",
    });
  });

  it("parses a PKCE recovery code", () => {
    expect(parseRecoveryLink("talkito://reset-password?code=abc&type=recovery")).toEqual({ type: "recovery_code", code: "abc" });
  });

  it("rejects missing tokens and non-recovery links", () => {
    expect(parseRecoveryLink("talkito://reset-password")).toEqual({ type: "invalid", reason: "missing_credentials" });
    expect(parseRecoveryLink("talkito://home#access_token=a&refresh_token=b&type=recovery")).toEqual({ type: "invalid", reason: "wrong_path" });
  });

  it("recognizes an expired Supabase link", () => {
    const url = "talkito://reset-password?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired";
    expect(parseRecoveryLink(url)).toEqual({ type: "expired" });
  });

  it("rejects an access token whose JWT expiration is in the past", () => {
    const payload = Buffer.from(JSON.stringify({ exp: 1 })).toString("base64url");
    expect(parseRecoveryLink(`talkito://reset-password#access_token=x.${payload}.z&refresh_token=b&type=recovery`)).toEqual({ type: "expired" });
  });

  it("requires matching passwords with at least eight characters", () => {
    expect(validateNewPassword("1234567", "1234567")).toBe("A nova senha precisa de pelo menos 8 caracteres.");
    expect(validateNewPassword("12345678", "87654321")).toBe("As senhas não coincidem.");
    expect(validateNewPassword("nova-senha", "nova-senha")).toBeNull();
  });
});
