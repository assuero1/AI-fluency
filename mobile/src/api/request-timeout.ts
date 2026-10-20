const DEFAULT_TIMEOUT_MS = 20_000;
// A chat response can retry an empty completion: 2 x 25s plus transport/storage.
const CONVERSATION_TIMEOUT_MS = 60_000;
// Vocabulary can run sequential 15s analysis/repair batches and two 15s
// meaning reviews, then persist results. Keep that work within a 120s client
// budget rather than aborting a healthy pipeline at the generic 20s deadline.
const VOCABULARY_AI_TIMEOUT_MS = 120_000;

export function resolveRequestTimeoutMs(path: string, method = 'GET', override?: number): number {
  if (override !== undefined) return override;
  const [pathname, query] = path.split('?');
  const verb = method.toUpperCase();
  const isVocabularyAi = (
    /^\/api\/conversations\/[^/]+\/vocabulary\/candidates$/.test(pathname) &&
    (verb === 'POST' || (verb === 'GET' && new URLSearchParams(query).get('mode') !== 'input'))
  ) || (
    verb === 'POST' && /^\/api\/conversations\/[^/]+\/vocabulary(?:\/selection)?$/.test(pathname)
  );
  if (isVocabularyAi) return VOCABULARY_AI_TIMEOUT_MS;
  // Meaning verification (2 x 15s), teacher judgment (12s), optional sense
  // verification and persistence can outlast the generic deadline.
  if (verb === 'POST' && pathname === '/api/practice/new-words/judge') return 120_000;
  // Scoring revalidates the card meaning (15s plus a possible 15s review).
  if (verb === 'POST' && pathname === '/api/practice/flashcards/attempt') return 60_000;
  const isConversationMutation = verb === 'POST' && (
    pathname === '/api/conversations/start' ||
    /^\/api\/conversations\/[^/]+\/(?:messages|teacher\/messages|actions|end)$/.test(pathname)
  );
  return isConversationMutation ? CONVERSATION_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
}
