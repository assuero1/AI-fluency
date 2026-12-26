import { buildChatVocabularyPlan, type ChatVocabularyPlan, type ChatVocabularyPlanInput } from './chat-vocabulary-plan';
import { parseHuntWords } from './chat';

export type HuntCompletionCount = { wordId: string; observedCount: number; correctUseCount: number; occurrenceIds: string[] };
export type HuntCompletionPreview = { version: 'hunt-local-v1'; messageIds: string[]; counts: HuntCompletionCount[] };

/** Same pure counting rules on device and server; no meanings, AI or persistence. */
export function buildHuntCompletion(input: Pick<ChatVocabularyPlanInput, 'messages' | 'corrections' | 'language'> & { huntWords: unknown }): { preview: HuntCompletionPreview; plan: ChatVocabularyPlan } {
  const hunts = parseHuntWords(input.huntWords);
  const messages = input.messages.filter(message => message.fields.role === 'user' && (!message.fields.channel || message.fields.channel === 'practice'));
  const plan = buildChatVocabularyPlan({ ...input, messages, knownSpellings: hunts.map(word => word.lemma), selectedOnly: true, inventoryVersion: 'hunt-local-v1' });
  return { plan, preview: { version: 'hunt-local-v1', messageIds: messages.map(message => message.id), counts: plan.known.map(group => ({
    wordId: hunts.find(word => word.lemma.normalize('NFC').toLowerCase() === group.normalized)!.wordId,
    observedCount: group.observedCount, correctUseCount: group.eligibleCount, occurrenceIds: group.occurrences.map(row => row.id),
  })) } };
}

export type ShortChatAssessment = {
  correction_score: number;
  fluency_score: number;
  strengths: string;
  weaknesses: string;
  recommended_focus: string;
  recurring_errors: string[];
  suggested_topics: Array<{ title: string; reason: string }>;
};
export type ChatAssessmentState = { version: 1; status: 'pending' | 'processing' | 'ready' | 'unavailable'; attempt: number; leaseId?: string; startedAt?: string; result?: ShortChatAssessment; tokensUsed?: number; failureReason?: 'provider' | 'validation' | 'persistence' };

/** Missing/malformed output is not an assessment. Never manufacture scores or praise. */
export function parseShortChatAssessment(content: string): ShortChatAssessment | null {
  try {
    const parsed = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim());
    if (!parsed || typeof parsed !== 'object') return null;
    for (const key of ['correction_score', 'fluency_score']) if (typeof parsed[key] !== 'number' || !Number.isFinite(parsed[key]) || parsed[key] < 0 || parsed[key] > 10) return null;
    for (const key of ['strengths', 'weaknesses', 'recommended_focus']) if (typeof parsed[key] !== 'string' || !parsed[key].trim() || parsed[key].length > 500) return null;
    if (['strengths', 'weaknesses', 'recommended_focus'].reduce((sum, key) => sum + parsed[key].length, 0) > 600) return null;
    if (['strengths', 'weaknesses', 'recommended_focus'].map(key => parsed[key].trim()).join(' ').split(/\s+/u).length > 70) return null;
    parsed.recurring_errors ??= [];
    parsed.suggested_topics ??= [];
    if (!Array.isArray(parsed.recurring_errors) || parsed.recurring_errors.some((item: unknown) => typeof item !== 'string') || !Array.isArray(parsed.suggested_topics) || parsed.suggested_topics.some((item: { title?: unknown; reason?: unknown }) => !item || typeof item.title !== 'string' || typeof item.reason !== 'string')) return null;
    return { correction_score: parsed.correction_score, fluency_score: parsed.fluency_score, strengths: parsed.strengths.trim(), weaknesses: parsed.weaknesses.trim(), recommended_focus: parsed.recommended_focus.trim(), recurring_errors: parsed.recurring_errors.slice(0, 3), suggested_topics: parsed.suggested_topics.slice(0, 2) };
  } catch { return null; }
}
