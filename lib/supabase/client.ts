import type { SupabaseClient as SupabaseJsClient } from "@supabase/supabase-js";
import { getRequestSupabaseClient } from "@/lib/supabase/server";
import type { TeableTableKey } from "@/lib/supabase/tables";
import tablesJson from "./tables.json";

// getTeableClient é o nome histórico da fachada de dados; o backend é sempre
// Supabase. Os tipos Teable* abaixo vêm do antigo lib/teable e permanecem para
// não reescrever os call sites existentes.

export type TeableRecord<TFields extends Record<string, unknown> = Record<string, unknown>> = {
  id: string;
  fields: TFields;
  createdTime?: string;
};

export type VocabularyUsageInput = {
  wordId: string; conversationId: string; forms: string[]; observedCount: number;
  correctUseCount: number; correctionCount: number; usedAt: string; firstUsedAt?: string;
  senseId?: string; desiredSenseUses: number;
  occurrences?: Array<{ id: string; correct: boolean; senseId?: string }>;
};

export class TeableConfigError extends Error {
  status = 503;
}

export class TeableRequestError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail?: unknown
  ) {
    super(message);
  }
}

export type TeableListResponse<TFields extends Record<string, unknown> = Record<string, unknown>> = {
  records?: TeableRecord<TFields>[];
  data?: {
    records?: TeableRecord<TFields>[];
  };
};

export type TeableCreateResponse<TFields extends Record<string, unknown> = Record<string, unknown>> =
  | TeableRecord<TFields>
  | {
      records?: TeableRecord<TFields>[];
      data?: {
        records?: TeableRecord<TFields>[];
      };
    };

export type NewWordsCompletionClaim<TResult> =
  | { status: "effects_pending" | "effects_completed"; result: TResult }
  | { status: "conflict" | "not_found" | "busy" | "queue_incomplete" };

export type NewWordsCompletionEffectsPlan = {
  baseXp: { amount: number; reason: string };
  achievementXp: number;
  questAwards: Array<{ key: string; amount: number }>;
  achievements: Array<{ key: string }>;
  feedback: { dateKey: string; timeZone: string; wordCount: number };
  completionEvent: Record<string, unknown>;
};

export type NewWordsCompletionClaimInput<TResult> = {
  sessionId: string;
  profileId: string;
  clientCompletionId: string;
  result: TResult;
  endedAt: string;
  durationSeconds: number;
  sentenceCount: number;
  correctSentences: number;
  score: number;
  newSensesAdded: number;
  effectsPlan: NewWordsCompletionEffectsPlan;
};

export type NewWordsCompletionFinalizeInput = {
  sessionId: string;
  profileId: string;
  clientCompletionId: string;
};

export type NewWordsInventoryItem = {
  id: string;
  lemma: string;
  translation: string;
  partOfSpeech: string;
  sentences: Array<{ text: string; translation: string; word: string }>;
  vocabularyVersion: string;
};

export type FlashcardClozeCacheRow = {
  user_id: string;
  language_profile_id: string;
  cache_key: string;
  target_word_id: string;
  target_sense_id: string | null;
  sentence: string;
  translation: string;
  supporting_word_ids: string[];
  expires_at: string;
};

export type FlashcardReviewUpdate = {
  kind: 'word' | 'sense';
  id: string;
  fields: Record<string, unknown>;
};

export type FlashcardDurableCompletionInput = {
  sessionId: string;
  profileId: string;
  clientCompletionId: string;
};

export type FlashcardDurableAttemptInput = {
  sessionId: string;
  profileId: string;
  clientAttemptId: string;
  cardId: string;
  presentationNumber: number;
  userAnswer: string;
  rating?: string;
  difficulty?: string;
  remembered?: boolean;
  forgot: boolean;
  usedSpeech: boolean;
  responseTimeMs: number;
  audioReplayCount: number;
  usedSlowAudio: boolean;
  audioFailed: boolean;
};

export type FlashcardDurableUndoInput = {
  sessionId: string;
  profileId: string;
  operationId: string;
};

export type FlashcardSessionOperationInput = {
  sessionId: string;
  profileId: string;
  operationId: string;
  kind: 'attempt' | 'undo' | 'abandon';
};

export type StreakMilestoneAckResult = {
  status: 'acknowledged' | 'already_acknowledged';
  milestone: number;
  day: string;
};

export type WordsPageV2Input = {
  nativeLanguageCode?: import('@talkito/contracts').NativeLanguageCode;
  profileId: string;
  filter: 'all' | 'recent' | 'review' | 'corrected';
  query: string;
  page: number;
  pageSize: number;
};

export type LearningHistoryDeleteInput = {
  profileId: string;
  confirmationToken: string;
  confirmationPhrase: string;
};

export type LearningHistoryDeleteResult = {
  deleted: Record<string, number>;
  preserved: string[];
};

type TableMeta = {
  key: string;
  tableName: string;
  jsonbColumns: string[];
  fkColumns: Record<string, string>;
  hasCreatedAt: boolean;
};

// resolveJsonModule infers exact per-row shapes (with optional `undefined`
// props), so normalize through unknown to the runtime TableMeta contract.
const TABLES = tablesJson.tables as unknown as TableMeta[];

const PAGE_SIZE = 1000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRANSIENT_ERROR = /fetch failed|timed out|timeout|network|ECONNRESET|ETIMEDOUT|AbortError/i;

function tableMeta(tableKey: TeableTableKey): TableMeta {
  const meta = TABLES.find((table) => table.key === tableKey);
  if (!meta) throw new TeableConfigError(`Unknown table key: ${tableKey}`);
  return meta;
}

export class SupabaseTeableClient {
  private dbPromise: Promise<SupabaseJsClient>;

  constructor(db: Promise<SupabaseJsClient> | SupabaseJsClient) {
    this.dbPromise = Promise.resolve(db);
  }

  private db() {
    return this.dbPromise;
  }

  private toRecord<TFields extends Record<string, unknown>>(meta: TableMeta, row: Record<string, unknown>): TeableRecord<TFields> {
    const jsonb = new Set(meta.jsonbColumns);
    const fields: Record<string, unknown> = {};
    for (const [column, value] of Object.entries(row)) {
      if (column === "id" || column === "legacy_id") continue;
      fields[column] = jsonb.has(column) && value !== null && typeof value !== "string" ? JSON.stringify(value) : value;
    }
    const record: TeableRecord<TFields> = { id: String(row.id), fields: fields as TFields };
    if (typeof row.created_at === "string") record.createdTime = row.created_at;
    return record;
  }

  private toRow(meta: TableMeta, fields: Record<string, unknown>): Record<string, unknown> {
    const jsonb = new Set(meta.jsonbColumns);
    const row: Record<string, unknown> = {};
    for (const [column, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      if (value === "") {
        row[column] = null;
        continue;
      }
      if (jsonb.has(column) && typeof value === "string") {
        try {
          row[column] = JSON.parse(value);
        } catch {
          throw new TeableRequestError(`Invalid JSON string for column ${meta.tableName}.${column}.`, 400, value);
        }
        continue;
      }
      row[column] = value;
    }
    return row;
  }

  private unwrap<T>(result: { data: T | null; error: { message?: string; code?: string } | null }, context: string): T {
    if (result.error) {
      // Map PostgREST/Postgres error codes so idempotent-create recovery paths
      // (which branch on 409/404) keep working against the Supabase backend.
      const status = result.error.code === "23505" ? 409 : result.error.code === "PGRST116" ? 404 : 502;
      throw new TeableRequestError(`Supabase ${context} failed: ${result.error.message ?? "unknown error"}`, status, result.error);
    }
    return result.data as T;
  }

  // Idempotent reads get one retry on transient network/timeout failures,
  // mirroring TeableClient. Writes are never retried.
  private async read<T>(context: string, run: () => PromiseLike<{ data: T | null; error: { message?: string; code?: string } | null }>): Promise<T> {
    let result = await run();
    if (result.error && TRANSIENT_ERROR.test(result.error.message ?? "")) {
      result = await run();
    }
    return this.unwrap(result, context);
  }

  private idColumn(recordId: string) {
    return UUID_PATTERN.test(recordId) ? "id" : "legacy_id";
  }

  async healthcheck() {
    const meta = tableMeta("users");
    const db = await this.db();
    const result = await db.from(meta.tableName).select("id").limit(1);
    const attempts = [{ path: `rest/v1/${meta.tableName}`, status: result.error ? 502 : 200, ok: !result.error }];
    if (result.error) {
      throw new TeableRequestError("Supabase health query failed.", 502, { attempts, error: result.error });
    }
    return { reachable: true, authenticatedEndpoint: true, attempts };
  }

  async listRecords<TFields extends Record<string, unknown> = Record<string, unknown>>(tableKey: TeableTableKey, take = 20) {
    const meta = tableMeta(tableKey);
    const db = await this.db();
    const rows = await this.read("listRecords", () => db.from(meta.tableName).select("*").order("id").limit(take));
    return (rows ?? []).map((row) => this.toRecord<TFields>(meta, row as Record<string, unknown>));
  }

  async listAllRecords<TFields extends Record<string, unknown> = Record<string, unknown>>(tableKey: TeableTableKey) {
    const meta = tableMeta(tableKey);
    const db = await this.db();
    const records: TeableRecord<TFields>[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const rows = await this.read("listAllRecords", () =>
        db.from(meta.tableName).select("*").order("id").range(from, from + PAGE_SIZE - 1)
      );
      const page = (rows ?? []) as Array<Record<string, unknown>>;
      records.push(...page.map((row) => this.toRecord<TFields>(meta, row)));
      if (page.length < PAGE_SIZE) return records;
    }
  }

  async listRecordsWhere<TFields extends Record<string, unknown> = Record<string, unknown>>(
    tableKey: TeableTableKey,
    field: string,
    value: string
  ) {
    return this.listRecordsWhereAll<TFields>(tableKey, [{ field, value }]);
  }

  async listRecordsWhereIn<TFields extends Record<string, unknown> = Record<string, unknown>>(
    tableKey: TeableTableKey, field: string, values: string[]
  ) {
    if (!values.length) return [] as TeableRecord<TFields>[];
    const meta = tableMeta(tableKey);
    const db = await this.db();
    const records: TeableRecord<TFields>[] = [];
    for (let offset = 0; offset < values.length; offset += 100) {
      const chunk = values.slice(offset, offset + 100);
      for (let from = 0; ; from += PAGE_SIZE) {
        const rows = await this.read("listRecordsWhereIn", () =>
          db.from(meta.tableName).select("*").in(field, chunk).order("id").range(from, from + PAGE_SIZE - 1)
        );
        const page = (rows ?? []) as Array<Record<string, unknown>>;
        records.push(...page.map((row) => this.toRecord<TFields>(meta, row)));
        if (page.length < PAGE_SIZE) break;
      }
    }
    return records;
  }

  async listRecordsWhereAll<TFields extends Record<string, unknown> = Record<string, unknown>>(
    tableKey: TeableTableKey,
    filters: Array<{ field: string; value: string }>,
    options?: { statusIn?: string[]; eventNameIn?: string[]; orderBy?: string; ascending?: boolean; limit?: number; columns?: string; idIn?: string[] }
  ) {
    const meta = tableMeta(tableKey);
    const db = await this.db();
    const records: TeableRecord<TFields>[] = [];
    const pageSize = options?.limit ? Math.min(options.limit, PAGE_SIZE) : PAGE_SIZE;
    for (let from = 0; ; from += pageSize) {
      const rows = await this.read("listRecordsWhereAll", () => {
        let query = db.from(meta.tableName).select(options?.columns ?? "*")
          .order(options?.orderBy ?? "id", { ascending: options?.ascending ?? true })
          .range(from, from + pageSize - 1);
        if (options?.statusIn?.length) query = query.in("status", options.statusIn);
        if (options?.eventNameIn?.length) query = query.in("event_name", options.eventNameIn);
        if (options?.idIn) query = query.in("id", options.idIn);
        for (const { field, value } of filters) {
          if (value === "") {
            query = query.is(field, null);
          } else if (field === "id" && !UUID_PATTERN.test(value)) {
            query = query.eq("legacy_id", value);
          } else {
            query = query.eq(field, value);
          }
        }
        return query;
      });
      const page = (rows ?? []) as unknown as Array<Record<string, unknown>>;
      records.push(...page.map((row) => this.toRecord<TFields>(meta, row)));
      if (page.length < pageSize || (options?.limit && records.length >= options.limit)) return records;
    }
  }

  /** Compare-and-set prevents concurrent assessments overwriting the daily archive. */
  async updateDailyFeedbackIfSnapshot<TFields extends Record<string, unknown>>(recordId: string, previousSnapshot: string | undefined, fields: Record<string, unknown>) {
    const db = await this.db();
    const meta = tableMeta('dailyFeedbacks');
    let query = db.from(meta.tableName).update(this.toRow(meta, fields)).eq('id', recordId);
    query = previousSnapshot ? query.eq('content_language_snapshots', previousSnapshot) : query.is('content_language_snapshots', null);
    const result = await query.select('*').maybeSingle();
    const row = this.unwrap<Record<string, unknown> | null>(result, 'updateDailyFeedbackIfSnapshot');
    return row ? this.toRecord<TFields>(meta, row) : null;
  }

  async getRecord<TFields extends Record<string, unknown> = Record<string, unknown>>(tableKey: TeableTableKey, recordId: string) {
    const meta = tableMeta(tableKey);
    const db = await this.db();
    const rows = await this.read("getRecord", () =>
      db.from(meta.tableName).select("*").eq(this.idColumn(recordId), recordId).limit(1)
    );
    const row = (rows as Array<Record<string, unknown>> | null)?.[0];
    if (!row) {
      throw new TeableRequestError(`Supabase record not found in ${meta.tableName}: ${recordId}`, 404);
    }
    return this.toRecord<TFields>(meta, row);
  }

  async updatePracticeSessionIfStatus<TFields extends Record<string, unknown>>(
    sessionId: string, userId: string, profileId: string, expectedStatus: string,
    fields: Partial<TFields>
  ): Promise<TeableRecord<TFields> | null> {
    const meta = tableMeta("practiceSessions");
    const db = await this.db();
    const rows = this.unwrap(await db.from(meta.tableName)
      .update(this.toRow(meta, fields))
      .eq("id", sessionId).eq("user_id", userId).eq("language_profile_id", profileId)
      .eq("status", expectedStatus).select("*").limit(1), "updatePracticeSessionIfStatus");
    const row = (rows as Array<Record<string, unknown>> | null)?.[0];
    return row ? this.toRecord<TFields>(meta, row) : null;
  }

  async createRecord<TFields extends Record<string, unknown> = Record<string, unknown>>(
    tableKey: TeableTableKey,
    fields: TFields
  ) {
    const meta = tableMeta(tableKey);
    const db = await this.db();
    if ((tableKey === 'conversations' || tableKey === 'practiceSessions') && fields.content_contract_version !== undefined) {
      const result = await db.rpc('create_learning_content_context', { p_kind: meta.tableName, p_fields: this.toRow(meta, fields) });
      if (result.error?.message?.includes('language_settings_conflict') || result.error?.message?.includes('client_update_required')) {
        const { LanguageContextError } = await import('@/lib/learning/native-language');
        throw new LanguageContextError(result.error.message.includes('client_update_required') ? 'client_update_required' : 'language_settings_conflict', 409);
      }
      return this.toRecord<TFields>(meta, this.unwrap<Record<string, unknown>>(result, 'createLearningContentContext'));
    }
    if (tableKey === 'flashcardAttempts') {
      const result = this.unwrap<{ status: string; attempt?: { id: string; fields: TFields } }>(
        await db.rpc('record_new_words_attempt_durable', { p_fields: this.toRow(meta, fields) }),
        'recordNewWordsAttemptDurably',
      );
      if (!['recorded', 'existing'].includes(result.status) || !result.attempt) {
        throw new TeableRequestError(`Supabase recordNewWordsAttemptDurably failed: ${result.status}`, result.status === 'conflict' ? 409 : 404, result);
      }
      return this.toRecord<TFields>(meta, { id: result.attempt.id, ...result.attempt.fields });
    }
    const inserted = this.unwrap<Record<string, unknown>>(
      await db.from(meta.tableName).insert(this.toRow(meta, fields)).select("*").single(),
      "createRecord"
    );
    return this.toRecord<TFields>(meta, inserted);
  }

  async createFlashcardRecords<TFields extends Record<string, unknown>>(fields: TFields[]) {
    if (!fields.length) return [] as TeableRecord<TFields>[];
    const meta = tableMeta('flashcards');
    const db = await this.db();
    const inserted = this.unwrap<Array<Record<string, unknown>>>(
      await db.from(meta.tableName).insert(fields.map((item) => this.toRow(meta, item))).select('*'),
      'createFlashcardRecords'
    );
    return inserted.map((row) => this.toRecord<TFields>(meta, row));
  }

  async updateRecord<TFields extends Record<string, unknown> = Record<string, unknown>>(
    tableKey: TeableTableKey,
    recordId: string,
    fields: Partial<TFields>
  ) {
    const meta = tableMeta(tableKey);
    const db = await this.db();
    const updated = this.unwrap<Record<string, unknown>>(
      await db.from(meta.tableName).update(this.toRow(meta, fields)).eq(this.idColumn(recordId), recordId).select("*").single(),
      "updateRecord"
    );
    return this.toRecord<TFields>(meta, updated);
  }

  async deleteRecord(tableKey: TeableTableKey, recordId: string) {
    const meta = tableMeta(tableKey);
    const db = await this.db();
    this.unwrap(
      await db.from(meta.tableName).delete().eq(this.idColumn(recordId), recordId),
      "deleteRecord"
    );
    return { deleted: true };
  }

  async createEvent(userId: string | undefined, eventName: string, payload: Record<string, unknown>) {
    // RLS on app_events requires user_id = current_user_id(); writing "" (null
    // after the adapter) would fail at runtime, so reject early and loudly.
    if (!userId) throw new TeableRequestError("createEvent requires an authenticated user id.", 400, { eventName });
    return this.createRecord("appEvents", {
      user_id: userId,
      event_name: eventName,
      payload: JSON.stringify(payload),
      created_at: new Date().toISOString()
    });
  }

  async claimNewWordsCompletion<TResult>(input: NewWordsCompletionClaimInput<TResult>): Promise<NewWordsCompletionClaim<TResult>> {
    const db = await this.db();
    return this.unwrap<NewWordsCompletionClaim<TResult>>(
      await db.rpc("claim_new_words_completion", {
        p_session_id: input.sessionId,
        p_language_profile_id: input.profileId,
        p_client_completion_id: input.clientCompletionId,
        p_result: input.result,
        p_ended_at: input.endedAt,
        p_duration_seconds: input.durationSeconds,
        p_sentence_count: input.sentenceCount,
        p_correct_count: input.correctSentences,
        p_score: input.score,
        p_new_senses_added: input.newSensesAdded,
        p_effects_plan: input.effectsPlan,
      }),
      "claimNewWordsCompletion",
    );
  }

  async claimNewWordsInventoryBuild(profileId: string, languageCode: string, level: string, vocabularyVersion: string, nativeLanguageCode?: import('@talkito/contracts').NativeLanguageCode) {
    const db = await this.db();
    return this.unwrap<string | null>(await db.rpc(nativeLanguageCode ? "claim_new_words_inventory_build_v2" : "claim_new_words_inventory_build", {
      ...(nativeLanguageCode ? { p_native_language_code: nativeLanguageCode } : {}),
      p_language_profile_id: profileId, p_language_code: languageCode,
      p_level: level, p_vocabulary_version: vocabularyVersion,
    }), "claimNewWordsInventoryBuild");
  }

  async finishNewWordsInventoryBuild(profileId: string, leaseId: string, languageCode: string,
    level: string, vocabularyVersion: string, items: Omit<NewWordsInventoryItem, "id" | "vocabularyVersion">[], nativeLanguageCode?: import('@talkito/contracts').NativeLanguageCode) {
    const db = await this.db();
    return this.unwrap<number>(await db.rpc(nativeLanguageCode ? "finish_new_words_inventory_build_v2" : "finish_new_words_inventory_build", {
      ...(nativeLanguageCode ? { p_native_language_code: nativeLanguageCode } : {}),
      p_language_profile_id: profileId, p_lease_id: leaseId,
      p_language_code: languageCode, p_level: level,
      p_vocabulary_version: vocabularyVersion, p_items: items,
    }), "finishNewWordsInventoryBuild");
  }

  async reserveNewWordsInventory(sessionId: string, profileId: string, languageCode: string,
    level: string, count: number, nativeLanguageCode?: import('@talkito/contracts').NativeLanguageCode) {
    const db = await this.db();
    return this.unwrap<NewWordsInventoryItem[]>(await db.rpc(nativeLanguageCode ? "reserve_new_words_inventory_v2" : "reserve_new_words_inventory", {
      ...(nativeLanguageCode ? { p_native_language_code: nativeLanguageCode } : {}),
      p_session_id: sessionId, p_language_profile_id: profileId,
      p_language_code: languageCode, p_level: level, p_count: count,
    }), "reserveNewWordsInventory");
  }

  async claimNewWordsGenerationJob(sessionId: string, profileId: string) {
    const db = await this.db();
    return this.unwrap<{ status: "claimed" | "busy" | "failed" | "not_found"; leaseId?: string }>(
      await db.rpc("claim_new_words_generation_job", {
        p_session_id: sessionId, p_language_profile_id: profileId
      }), "claimNewWordsGenerationJob");
  }

  async setNewWordsGenerationStage(sessionId: string, profileId: string, leaseId: string,
    stage: "persisting" | "active" | "failed") {
    const db = await this.db();
    return this.unwrap<boolean>(await db.rpc("set_new_words_generation_stage", {
      p_session_id: sessionId, p_language_profile_id: profileId,
      p_lease_id: leaseId, p_stage: stage
    }), "setNewWordsGenerationStage");
  }

  async getNewWordsGenerationStage(sessionId: string, profileId: string) {
    const db = await this.db();
    return this.unwrap<"queued" | "generating" | "persisting" | "active" | "failed" | null>(
      await db.rpc("get_new_words_generation_stage", {
        p_session_id: sessionId, p_language_profile_id: profileId
      }), "getNewWordsGenerationStage");
  }

  async failNewWordsGenerationJob(sessionId: string, profileId: string, leaseId: string, reason: string) {
    const db = await this.db();
    return this.unwrap<boolean>(await db.rpc("fail_new_words_generation_job", {
      p_session_id: sessionId, p_language_profile_id: profileId,
      p_lease_id: leaseId, p_reason: reason
    }), "failNewWordsGenerationJob");
  }

  async getFlashcardClozeCache(userId: string, profileId: string, keys: string[]) {
    if (!keys.length) return [] as FlashcardClozeCacheRow[];
    const db = await this.db();
    return this.unwrap<FlashcardClozeCacheRow[]>(await db.from("flashcard_cloze_cache")
      .select("user_id,language_profile_id,cache_key,target_word_id,target_sense_id,sentence,translation,supporting_word_ids,expires_at")
      .eq("user_id", userId).eq("language_profile_id", profileId)
      .gt("expires_at", new Date().toISOString()).in("cache_key", keys), "getFlashcardClozeCache");
  }

  async saveFlashcardClozeCache(rows: FlashcardClozeCacheRow[]) {
    if (!rows.length) return;
    const db = await this.db();
    this.unwrap(await db.from("flashcard_cloze_cache").upsert(rows, {
      onConflict: "user_id,language_profile_id,cache_key"
    }), "saveFlashcardClozeCache");
  }

  async completeNewWordsPracticeDurably<TResult>(input: NewWordsCompletionClaimInput<TResult>): Promise<NewWordsCompletionClaim<TResult>> {
    const db = await this.db();
    return this.unwrap<NewWordsCompletionClaim<TResult>>(
      await db.rpc("complete_new_words_practice_durable", {
        p_session_id: input.sessionId,
        p_language_profile_id: input.profileId,
        p_client_completion_id: input.clientCompletionId,
        p_result: input.result,
        p_ended_at: input.endedAt,
        p_duration_seconds: input.durationSeconds,
        p_sentence_count: input.sentenceCount,
        p_correct_count: input.correctSentences,
        p_score: input.score,
        p_new_senses_added: input.newSensesAdded,
        p_effects_plan: input.effectsPlan,
      }),
      "completeNewWordsPracticeDurably",
    );
  }

  async finalizeNewWordsCompletionEffects<TResult>(input: NewWordsCompletionFinalizeInput): Promise<NewWordsCompletionClaim<TResult>> {
    const db = await this.db();
    return this.unwrap<NewWordsCompletionClaim<TResult>>(
      await db.rpc("finalize_new_words_completion_effects", {
        p_session_id: input.sessionId,
        p_language_profile_id: input.profileId,
        p_client_completion_id: input.clientCompletionId,
      }),
      "finalizeNewWordsCompletionEffects",
    );
  }

  async awardConversationXpOnce(conversationId: string): Promise<number> {
    const db = await this.db();
    return this.unwrap<number>(await db.rpc('award_conversation_xp_once', {
      p_conversation_id: conversationId,
    }), 'awardConversationXpOnce');
  }

  async applyVocabularyAdoptionsToFeedback(conversationId: string): Promise<number> {
    const db = await this.db();
    return this.unwrap<number>(await db.rpc('apply_vocabulary_adoptions_to_feedback', {
      p_conversation_id: conversationId,
    }), 'applyVocabularyAdoptionsToFeedback');
  }

  async recordVocabularyUsageDurably<TFields extends Record<string, unknown>>(input: VocabularyUsageInput): Promise<TeableRecord<TFields>> {
    const db = await this.db();
    const row = this.unwrap<Record<string, unknown>>(await db.rpc('record_vocabulary_usage_durable', {
      p_word_id: input.wordId, p_conversation_id: input.conversationId,
      p_forms: input.forms, p_observed: input.observedCount, p_correct: input.correctUseCount,
      p_corrections: input.correctionCount, p_used_at: input.usedAt,
      p_first_used_at: input.firstUsedAt ?? input.usedAt,
      p_sense_id: input.senseId ?? null, p_sense_uses: input.desiredSenseUses,
      p_occurrences: input.occurrences ?? null,
    }), 'recordVocabularyUsageDurably');
    return this.toRecord<TFields>(tableMeta('wordUsageSummaries'), row);
  }

  async recordKnownVocabularyUsageBatch<TFields extends Record<string, unknown>>(conversationId: string, items: VocabularyUsageInput[]): Promise<TeableRecord<TFields>[]> {
    if (!items.length) return [];
    const db = await this.db();
    const rows = this.unwrap<Record<string, unknown>[]>(await db.rpc('record_known_vocabulary_usage_batch', {
      p_conversation_id: conversationId,
      p_items: items.map(item => ({ wordId: item.wordId, forms: item.forms, observedCount: item.observedCount,
        correctUseCount: item.correctUseCount, correctionCount: item.correctionCount, usedAt: item.usedAt,
        firstUsedAt: item.firstUsedAt ?? item.usedAt, occurrences: item.occurrences ?? null })),
    }), 'recordKnownVocabularyUsageBatch');
    return rows.map(row => this.toRecord<TFields>(tableMeta('wordUsageSummaries'), row));
  }

  async completeFlashcardPracticeDurably<TResult>(input: FlashcardDurableCompletionInput): Promise<NewWordsCompletionClaim<TResult>> {
    const db = await this.db();
    return this.unwrap<NewWordsCompletionClaim<TResult>>(
      await db.rpc('complete_flashcard_practice_durable', {
        p_session_id: input.sessionId,
        p_language_profile_id: input.profileId,
        p_client_completion_id: input.clientCompletionId,
      }),
      'completeFlashcardPracticeDurably',
    );
  }

  async recordFlashcardAttemptDurably<TFields extends Record<string, unknown>>(input: FlashcardDurableAttemptInput) {
    const db = await this.db();
    const result = this.unwrap<{ status: 'recorded' | 'busy' | 'invalid' | 'not_found' | 'queue_conflict'; attempt?: { id: string; fields: TFields } }>(
      await db.rpc('record_flashcard_attempt', {
        p_session_id: input.sessionId,
        p_language_profile_id: input.profileId,
        p_client_attempt_id: input.clientAttemptId,
        p_card_id: input.cardId,
        p_presentation_number: input.presentationNumber,
        p_user_answer: input.userAnswer,
        p_rating: input.rating ?? null,
        p_difficulty: input.difficulty ?? null,
        p_remembered: input.remembered ?? null,
        p_forgot: input.forgot,
        p_used_speech: input.usedSpeech,
        p_response_time_ms: input.responseTimeMs,
        p_audio_replay_count: input.audioReplayCount,
        p_used_slow_audio: input.usedSlowAudio,
        p_audio_failed: input.audioFailed,
      }),
      'recordFlashcardAttemptDurably',
    );
    return result;
  }

  async undoFlashcardAttemptDurably(input: FlashcardDurableUndoInput) {
    const db = await this.db();
    return this.unwrap<{ status: 'undone' | 'busy' | 'not_found' | 'nothing_to_undo'; cardId?: string; presentationNumber?: number }>(
      await db.rpc('undo_flashcard_attempt_durable', {
        p_session_id: input.sessionId,
        p_language_profile_id: input.profileId,
        p_operation_id: input.operationId,
      }),
      'undoFlashcardAttemptDurably',
    );
  }

  async claimFlashcardSessionOperation(input: FlashcardSessionOperationInput) {
    const db = await this.db();
    return this.unwrap<{ status: 'claimed' | 'busy' | 'not_found' }>(
      await db.rpc('claim_flashcard_session_operation', {
        p_session_id: input.sessionId,
        p_language_profile_id: input.profileId,
        p_operation_id: input.operationId,
        p_operation_kind: input.kind,
      }),
      'claimFlashcardSessionOperation',
    );
  }

  async releaseFlashcardSessionOperation(input: Omit<FlashcardSessionOperationInput, 'kind'>) {
    const db = await this.db();
    return this.unwrap<boolean>(await db.rpc('release_flashcard_session_operation', {
      p_session_id: input.sessionId,
      p_language_profile_id: input.profileId,
      p_operation_id: input.operationId,
    }), 'releaseFlashcardSessionOperation');
  }

  async acknowledgeStreakMilestone(profileId: string, milestone: number) {
    const db = await this.db();
    return this.unwrap<StreakMilestoneAckResult>(await db.rpc('ack_streak_milestone', {
      p_language_profile_id: profileId,
      p_milestone: milestone,
    }), 'ackStreakMilestone');
  }

  async getPendingWordLocalizations(profileId: string, nativeLanguageCode: import('@talkito/contracts').NativeLanguageCode, limit = 5) {
    const db = await this.db();
    return this.unwrap<string[]>(await db.rpc('get_pending_word_localizations', {
      p_language_profile_id: profileId, p_native_language_code: nativeLanguageCode, p_limit: limit,
    }), 'getPendingWordLocalizations');
  }

  async getWordsPageV2<TResult>(input: WordsPageV2Input) {
    const db = await this.db();
    const result = await db.rpc(input.nativeLanguageCode ? 'get_words_page_v3' : 'get_words_page_v2', {
      ...(input.nativeLanguageCode ? { p_native_language_code: input.nativeLanguageCode } : {}),
      p_language_profile_id: input.profileId,
      p_filter: input.filter,
      p_query: input.query,
      p_page: input.page,
      p_page_size: input.pageSize,
    });
    if (result.error?.message?.includes('translation_unavailable')) {
      const { LanguageContextError } = await import('@/lib/learning/native-language');
      throw new LanguageContextError('translation_unavailable', 503);
    }
    return this.unwrap<TResult>(result, 'getWordsPageV2');
  }

  async getSenseLocalization(senseId: string, nativeLanguageCode: import('@talkito/contracts').NativeLanguageCode) {
    const db = await this.db();
    const rows = await this.read('getSenseLocalization', () => db.from('word_sense_localizations')
      .select('translation,source_translation_hash').eq('sense_id', senseId).eq('native_language_code', nativeLanguageCode).limit(1));
    const row = (rows as Array<{ translation: string; source_translation_hash: string }> | null)?.[0];
    return row ? { translation: row.translation, sourceTranslationHash: row.source_translation_hash } : null;
  }

  async saveSenseLocalization(input: { userId: string; profileId: string; senseId: string; nativeLanguageCode: import('@talkito/contracts').NativeLanguageCode; translation: string; sourceTranslationHash: string }) {
    const db = await this.db();
    return this.unwrap<{ translation: string }>(await db.rpc('save_sense_localization', {
      p_user_id: input.userId, p_profile_id: input.profileId, p_sense_id: input.senseId,
      p_native_language_code: input.nativeLanguageCode, p_translation: input.translation,
      p_source_translation_hash: input.sourceTranslationHash,
    }), 'saveSenseLocalization');
  }

  async setNativeLanguage(userId: string, code: import('@talkito/contracts').NativeLanguageCode, expectedVersion: number) {
    const db = await this.db();
    return this.unwrap<{ nativeLanguageCode: import('@talkito/contracts').NativeLanguageCode; languageSettingsVersion: number }>(await db.rpc('set_native_language', {
      p_user_id: userId, p_native_language_code: code, p_expected_version: expectedVersion,
    }), 'setNativeLanguage');
  }

  async saveOnboardingAtomically(userId: string, fields: Record<string, unknown>, nativeLanguageCode?: import('@talkito/contracts').NativeLanguageCode, expectedVersion?: number) {
    const db = await this.db();
    const result = this.unwrap<{ user: Record<string, unknown>; profile: Record<string, unknown> }>(await db.rpc('save_onboarding_language_context', {
      p_user_id: userId, p_fields: fields, p_native_language_code: nativeLanguageCode ?? null,
      p_expected_version: expectedVersion ?? null,
    }), 'saveOnboardingAtomically');
    return {
      user: this.toRecord<import('@/lib/learning/profile').UserFields>(tableMeta('users'), result.user),
      profile: this.toRecord<import('@/lib/learning/profile').LanguageProfileFields>(tableMeta('languageProfiles'), result.profile),
    };
  }

  async deleteLearningHistoryDurably(input: LearningHistoryDeleteInput) {
    const db = await this.db();
    return this.unwrap<LearningHistoryDeleteResult>(await db.rpc('delete_learning_history_durable', {
      p_language_profile_id: input.profileId,
      p_confirmation_token: input.confirmationToken,
      p_confirmation_phrase: input.confirmationPhrase,
    }), 'deleteLearningHistoryDurably');
  }

}

export function createSupabaseTeableClient(db: Promise<SupabaseJsClient> | SupabaseJsClient) {
  return new SupabaseTeableClient(db);
}

// Alias de tipo histórico: o client da fachada é sempre o adapter Supabase.
export type TeableClient = SupabaseTeableClient;

// Fachada de dados do app: sempre o adapter Supabase autenticado pelo cookie
// da request (o Postgres aplica RLS). O nome é histórico.
export function getTeableClient(): SupabaseTeableClient {
  return new SupabaseTeableClient(getRequestSupabaseClient());
}

export async function safeUpdateRecord<TFields extends Record<string, unknown> = Record<string, unknown>>(
  tableKey: TeableTableKey,
  recordId: string,
  fields: Partial<TFields>
) {
  try {
    return await getTeableClient().updateRecord<TFields>(tableKey, recordId, fields);
  } catch {
    return null;
  }
}
