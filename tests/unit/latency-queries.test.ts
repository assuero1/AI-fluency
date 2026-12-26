import { beforeEach, describe, expect, it, vi } from "vitest";

const { client } = vi.hoisted(() => ({
  client: {
    getRecord: vi.fn(),
    listRecords: vi.fn(),
    listRecordsWhereAll: vi.fn(),
  }
}));

vi.mock("@/lib/supabase/client", () => ({
  getTeableClient: () => client,
  safeUpdateRecord: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  getRequestBearerToken: vi.fn(async () => undefined),
  getRequestSupabaseClient: vi.fn(),
}));

describe("latency query optimizations", () => {
  beforeEach(() => {
    vi.resetModules();
    client.getRecord.mockReset();
    client.listRecords.mockReset();
    client.listRecordsWhereAll.mockReset();
  });

  it("getActiveLanguageProfile loads active profile by id instead of scanning 50 rows", async () => {
    client.getRecord.mockResolvedValue({ id: "profile-1", fields: { user_id: "user-1", language_code: "en" } });
    const { getActiveLanguageProfile } = await import("@/lib/learning/profile");
    const profile = await getActiveLanguageProfile({ id: "user-1", fields: { active_language_id: "profile-1" } });
    expect(profile?.id).toBe("profile-1");
    expect(client.getRecord).toHaveBeenCalledWith("languageProfiles", "profile-1");
    expect(client.listRecords).not.toHaveBeenCalled();
  });

  it("getActiveLanguageProfile falls back to user-scoped query when active profile id is missing", async () => {
    client.listRecordsWhereAll.mockResolvedValue([{ id: "profile-2", fields: { user_id: "user-1", language_code: "es" } }]);
    const { getActiveLanguageProfile } = await import("@/lib/learning/profile");
    const profile = await getActiveLanguageProfile({ id: "user-1", fields: {} });
    expect(profile?.id).toBe("profile-2");
    expect(client.listRecordsWhereAll).toHaveBeenCalledWith(
      "languageProfiles",
      [{ field: "user_id", value: "user-1" }],
      { limit: 1 }
    );
    expect(client.listRecords).not.toHaveBeenCalled();
  });

  it("previewAchievements projects minimal columns, filters appEvents, and loads owned achievements in parallel", async () => {
    const started: string[] = [];
    client.listRecordsWhereAll.mockImplementation(async (table: string) => {
      started.push(table);
      return [];
    });
    const { previewAchievements } = await import("@/lib/learning/achievements");
    await previewAchievements("user-1");
    expect(started).toContain("engagementAchievements");
    const appEventsCall = client.listRecordsWhereAll.mock.calls.find(([table]) => table === "appEvents");
    expect(appEventsCall?.[2]).toMatchObject({
      columns: expect.stringContaining("event_name"),
      eventNameIn: expect.arrayContaining([
        "new_words_attempt_judged",
        "progress_focus_practice_started",
        "calendar_feedback_practice_started"
      ])
    });
    for (const table of ["conversations", "practiceSessions", "words"] as const) {
      const call = client.listRecordsWhereAll.mock.calls.find(([name]) => name === table);
      expect(call?.[2]?.columns).toBeTruthy();
    }
  });
});
