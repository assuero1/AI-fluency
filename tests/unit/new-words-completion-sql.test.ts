import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migration = fs.readFileSync(
  path.resolve(import.meta.dirname, "../../supabase/migrations/0012_new_words_completion_claim.sql"),
  "utf8",
);

describe("new words durable completion SQL contract", () => {
  it("keeps a tenant-owned pending ledger and finalizes all required effects atomically", () => {
    expect(migration).toContain("create table if not exists public.new_words_completion_effects");
    expect(migration).toContain("state text not null check (state in ('effects_pending', 'effects_completed'))");
    expect(migration).toContain("create or replace function public.finalize_new_words_completion_effects");
    expect(migration).toContain("for update");
    expect(migration).toContain("'effects_pending'");
    expect(migration).toContain("'effects_completed'");
    expect(migration).toContain("status = 'completed'");
  });

  it("exposes no direct ledger DML and routes mutations through hardened RPCs", () => {
    expect(migration).toContain("alter table public.new_words_completion_effects enable row level security");
    expect(migration).toContain("foreign key (session_id, user_id, language_profile_id)");
    expect(migration).toContain("references public.practice_sessions (id, user_id, language_profile_id)");
    expect(migration).toContain("length(completion_id) between 8 and 128");
    expect(migration).toContain("jsonb_array_length(p_effects_plan -> 'achievements') > 16");
    expect(migration).toContain("octet_length(coalesce(p_effects_plan, 'null'::jsonb)::text) > 32768");
    expect(migration).toContain("revoke all on table public.new_words_completion_effects from public, anon, authenticated");
    expect(migration).not.toMatch(/grant\s+(?:select,\s*)?(?:insert|update|delete)/i);
    expect(migration).not.toContain("p_user_id");
    expect(migration.match(/security definer/g)?.length).toBe(2);
    expect(migration.match(/set search_path = pg_catalog, public/g)?.length).toBeGreaterThanOrEqual(2);
    expect(migration.match(/v_authenticated_user_id := public\.current_user_id\(\)/g)?.length).toBe(2);
    expect(migration).toMatch(/language_profiles[\s\S]*user_id = v_authenticated_user_id/);
    expect(migration).toMatch(/practice_sessions[\s\S]*user_id = v_authenticated_user_id[\s\S]*language_profile_id = p_language_profile_id[\s\S]*type = 'new_words'/);
    expect(migration).toContain("alter function public.claim_new_words_completion");
    expect(migration).toContain("owner to postgres");
    expect(migration).toContain("revoke all on function public.claim_new_words_completion");
    expect(migration).toContain("from public, anon, authenticated");
    expect(migration).toContain("grant execute on function public.finalize_new_words_completion_effects");
  });

  it("deduplicates completion-scoped events and includes every required persistent effect", () => {
    expect(migration).toContain("app_events_new_words_completion_effect_uidx");
    expect(migration).toContain("engagement_achievements");
    expect(migration).toContain("quest_xp_keys");
    expect(migration).toContain("xp_total");
    expect(migration).toContain("new_words_session_completed");
    expect(migration).toContain("new_words_count");
  });

  it("ships an adversarial two-tenant database test for the Task 12 harness", () => {
    const databaseTest = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../supabase/tests/0012_new_words_completion_security.sql"),
      "utf8",
    );
    expect(databaseTest).toContain("set local role authenticated");
    expect(databaseTest).toContain("permission denied for table new_words_completion_effects");
    expect(databaseTest).toContain("claim_new_words_completion");
    expect(databaseTest).toContain("finalize_new_words_completion_effects");
    expect(databaseTest).toContain("rollback;");
  });
});
