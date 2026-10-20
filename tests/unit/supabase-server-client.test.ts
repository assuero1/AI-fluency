import { beforeEach, describe, expect, it, vi } from "vitest";

// Passthroughs espiões: mantêm a criação real dos clients e capturam as options.
const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createServerClient: vi.fn(),
  requestHeaders: vi.fn(async () => new Headers())
}));

vi.mock("next/headers", () => ({
  headers: mocks.requestHeaders,
  cookies: vi.fn(async () => ({
    getAll: () => [{ name: "sb-token", value: "abc" }],
    set: vi.fn()
  }))
}));

vi.mock("@supabase/ssr", async (importActual) => {
  const actual = await importActual<typeof import("@supabase/ssr")>();
  mocks.createServerClient.mockImplementation(actual.createServerClient);
  return { ...actual, createServerClient: mocks.createServerClient };
});

vi.mock("@supabase/supabase-js", async (importActual) => {
  const actual = await importActual<typeof import("@supabase/supabase-js")>();
  mocks.createClient.mockImplementation(actual.createClient);
  return { ...actual, createClient: mocks.createClient };
});

describe("getRequestSupabaseClient", () => {
  beforeEach(() => {
    mocks.createClient.mockClear();
    mocks.createServerClient.mockClear();
    mocks.requestHeaders.mockResolvedValue(new Headers());
  });

  it("cria client server-side a partir dos cookies da request", async () => {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "anon-key";
    const { getRequestSupabaseClient } = await import("@/lib/supabase/server");
    const client = await getRequestSupabaseClient();
    expect(client).toBeDefined();
    expect(typeof client.from).toBe("function");
    expect(typeof client.auth.getUser).toBe("function");
  });

  it("falha com erro claro sem SUPABASE_ANON_KEY", async () => {
    delete process.env.SUPABASE_ANON_KEY;
    vi.resetModules();
    const { getRequestSupabaseClient } = await import("@/lib/supabase/server");
    await expect(getRequestSupabaseClient()).rejects.toThrow(/SUPABASE_ANON_KEY/);
  });

  it("falha com erro claro sem SUPABASE_URL", async () => {
    process.env.SUPABASE_ANON_KEY = "anon-key";
    delete process.env.SUPABASE_URL;
    vi.resetModules();
    const { getRequestSupabaseClient } = await import("@/lib/supabase/server");
    await expect(getRequestSupabaseClient()).rejects.toThrow(/SUPABASE_URL/);
  });

  it("desabilita retries internos do postgrest-js e aplica fetch com timeout", async () => {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "anon-key";
    mocks.createServerClient.mockClear();
    vi.resetModules();
    const { getRequestSupabaseClient } = await import("@/lib/supabase/server");
    await getRequestSupabaseClient();
    expect(mocks.createServerClient).toHaveBeenCalledTimes(1);
    const options = mocks.createServerClient.mock.calls[0][2] as Record<string, never>;
    expect(options).toMatchObject({ db: { retry: false } });
    expect(typeof (options as { global?: { fetch?: unknown } }).global?.fetch).toBe("function");
  });

  it("cria client Bearer isolado e propaga o token para o Data API", async () => {
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "anon-key";
    mocks.requestHeaders.mockResolvedValue(new Headers({ Authorization: "Bearer mobile-token" }));
    vi.resetModules();
    const { getRequestSupabaseClient, getRequestBearerToken } = await import("@/lib/supabase/server");
    const client = await getRequestSupabaseClient();
    expect(client).toBeDefined();
    expect(mocks.createServerClient).not.toHaveBeenCalled();
    expect(mocks.createClient).toHaveBeenCalledTimes(1);
    const options = mocks.createClient.mock.calls[0][2] as { global?: { headers?: Record<string, string> } };
    expect(options.global?.headers).toEqual({ Authorization: "Bearer mobile-token" });
    await expect(getRequestBearerToken()).resolves.toBe("mobile-token");
  });
});
