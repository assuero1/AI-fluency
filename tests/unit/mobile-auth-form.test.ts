import { describe, expect, it } from "vitest";
import { validateAuthForm } from "../../mobile/src/auth/form";

describe("mobile auth form", () => {
  it("normalizes a valid login", () => {
    expect(validateAuthForm("login", { email: "  pessoa@example.com ", password: "segredo123" })).toEqual({
      email: "pessoa@example.com",
      password: "segredo123"
    });
  });

  it("requires a name to create an account", () => {
    expect(validateAuthForm("signup", { name: " ", email: "pessoa@example.com", password: "segredo123" })).toEqual({
      error: "Informe seu nome."
    });
  });

  it("requires at least eight password characters", () => {
    expect(validateAuthForm("signup", { name: "Ana", email: "pessoa@example.com", password: "curta" })).toEqual({
      error: "A senha precisa de pelo menos 8 caracteres."
    });
  });

  it("accepts only email in password reset mode", () => {
    expect(validateAuthForm("reset", { email: " pessoa@example.com ", password: "" })).toEqual({
      email: "pessoa@example.com"
    });
  });
});
