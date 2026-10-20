type ActiveSessionSnapshot = {
  preparing: boolean;
  failed?: boolean;
  answeredSentenceIds?: readonly string[];
} | null;

export async function judgeWithLostResponseReconciliation<
  TPayload extends { sentenceId: string; clientAttemptId: string },
  TResult,
>(input: {
  payload: TPayload;
  postJudge: (payload: TPayload) => Promise<TResult>;
  refetchActiveSession: () => Promise<ActiveSessionSnapshot>;
  isRetryable: (error: unknown) => boolean;
}) {
  try {
    return await input.postJudge(input.payload);
  } catch (requestError) {
    if (!input.isRetryable(requestError)) throw requestError;
    let active: ActiveSessionSnapshot;
    try {
      active = await input.refetchActiveSession();
    } catch {
      throw requestError;
    }
    const persisted = active
      && !active.preparing
      && !active.failed
      && active.answeredSentenceIds?.includes(input.payload.sentenceId);
    if (!persisted) throw requestError;
    return input.postJudge(input.payload);
  }
}
