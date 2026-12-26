"use client";
import { isTargetLanguageCode, translateUi, type InterfaceLocale } from "@talkito/contracts";

import { useLearningFetch, useUiLanguage } from "./LanguageProvider";
import { speechLocaleFor, type NativeLanguageCode } from "@talkito/contracts";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Layers, Mic, MicOff, RotateCcw } from "lucide-react";
import { TalkitoIcon } from "./TalkitoIcon";
import { compareAnswerForCard } from "@/lib/learning/flashcard-answer";
import { advanceFlashcardQueue, createFlashcardQueue, selectNextQueueItem, rebuildFlashcardQueue } from "@/lib/learning/flashcard-queue";
import type { AnswerMatch, DailyQueueSummary, Flashcard, FlashcardAnswer, FlashcardCriterion, FlashcardPracticeResult, FlashcardQueueKind, QueueItem } from "@/lib/learning/flashcard-contracts";
import { markMicActive, prepareRouteNudgeElement, releaseMicForPlayback } from "@/lib/learning/speech";
import { playSound, suspendUiSoundContext } from "@/lib/client/ui-sound";
import { vibrate } from "@/lib/client/haptics";
import { comboAfterAnswer, comboSoundForStreak, initialComboState, type ComboState } from "@/lib/client/combo-tracker";
import { BackButton } from "./BackButton";
import { EmptyState } from "./EmptyState";
import { LoadingScene } from "./LoadingScene";
import { ModalDialog } from "./ModalDialog";
import { Pill } from "./Pill";
import { SessionCelebration } from "./SessionCelebration";
import { VoiceButton } from "./VoiceButton";
import { useFlashcardPracticeTime } from '@/lib/client/use-flashcard-practice-time';

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};
type RecognitionConstructor = new () => Recognition;

export function FlashcardTrainer() {
  const fetch = useLearningFetch();
  const { t, locale, nativeLanguageCode: accountNativeLanguageCode } = useUiLanguage();
  const [criterion, setCriterion] = useState<FlashcardCriterion>("least_used");
  const [count, setCount] = useState(10);
  const [nativeLanguageCode, setNativeLanguageCode] = useState<NativeLanguageCode>("pt-BR");
  const [sessionId, setSessionId] = useState("");
  const [completionId, setCompletionId] = useState("");
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [combo, setCombo] = useState<ComboState>(initialComboState());
  const [languageCode, setLanguageCode] = useState("es");
  const [languageName, setLanguageName] = useState("idioma estudado");
  const displayLanguageName = isTargetLanguageCode(languageCode) ? t(`language.${languageCode}`) : languageName;
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [currentItem, setCurrentItem] = useState<QueueItem | null>(null);
  const [input, setInput] = useState("");
  const [revealed, setRevealed] = useState<{ match: AnswerMatch; forgot: boolean; responseTimeMs: number; hardDays: number | null; easyDays: number | null } | null>(null);
  const [undoState, setUndoState] = useState<{ expiresAt: number } | null>(null);
  const [presentationStartedAt, setPresentationStartedAt] = useState(0);
  const [adapted, setAdapted] = useState(false);
  const [currentAttemptId, setCurrentAttemptId] = useState("");
  const [resumable, setResumable] = useState<null | { sessionId: string; cards: Flashcard[]; attempts: FlashcardAnswer[]; queue: QueueItem[]; currentItem: QueueItem | null; nativeLanguageCode?: NativeLanguageCode; languageCode: string; languageName: string; adapted: boolean }>(null);
  const [usedSpeech, setUsedSpeech] = useState(false);
  const [audioReplayCount, setAudioReplayCount] = useState(0);
  const [usedSlowAudio, setUsedSlowAudio] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [answers, setAnswers] = useState<FlashcardAnswer[]>([]);
  const [result, setResult] = useState<FlashcardPracticeResult | null>(null);
  const savePracticeTime = useFlashcardPracticeTime(sessionId, Boolean(result));
  const [exitConfirmationOpen, setExitConfirmationOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // Esperas com tela própria: "boot" = montando o treino (enter), "save" =
  // gravando tentativa/conclusão (save). Demais busy seguem sem cena.
  const [wait, setWait] = useState<"none" | "boot" | "save">("none");
  const [bootCancellable, setBootCancellable] = useState(false);
  const [error, setError] = useState("");
  const [dailyQueue, setDailyQueue] = useState<DailyQueueSummary | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const quotaSyncRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    const speechWindow = window as typeof window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
    queueMicrotask(() => setSpeechSupported(Boolean(speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition)));
    return () => {
      const recognition = recognitionRef.current;
      if (recognition) {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.abort();
        recognitionRef.current = null;
      }
      // Sem isso, sair da tela com o ditado ativo deixava a rota do iOS no
      // auricular para o próximo TTS.
      releaseMicForPlayback();
    };
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const response = await fetch("/api/practice/flashcards", { cache: "no-store" });
      const data = await response.json() as { ok?: boolean; activeSession?: typeof resumable; dailyQueue?: DailyQueueSummary | null };
      if (response.ok && data.ok) {
        if (data.activeSession) setResumable(data.activeSession);
        setDailyQueue(data.dailyQueue ?? null);
      }
    } catch { /* overview é best-effort; a sessão custom continua disponível */ }
  }, [fetch]);

  useEffect(() => {
    // Handoff 1-toque (ex.: "Revisar em cards" do treino de palavras novas):
    // sessão pronta no storage entra direto, sem passar pelo resumo/modal.
    // Com cookies/storage bloqueados, acessar sessionStorage lança
    // SecurityError — nenhum acesso aqui escapa de try/catch.
    queueMicrotask(() => { try {
      const pending = sessionStorage.getItem("ai-fluency:pending-flashcards");
      if (pending) {
        sessionStorage.removeItem("ai-fluency:pending-flashcards");
        try {
          const data = JSON.parse(pending) as { sessionId: string; cards: Flashcard[]; nativeLanguageCode?: NativeLanguageCode; languageCode?: string; languageName?: string; adapted?: boolean };
          if (data.sessionId && data.cards?.length) {
            const initialQueue = createFlashcardQueue(data.cards);
            setNativeLanguageCode(data.nativeLanguageCode ?? "pt-BR"); setSessionId(data.sessionId); setCompletionId(crypto.randomUUID()); setCards(data.cards); setQueue(initialQueue); setCurrentItem(selectNextQueueItem(initialQueue, 0));
            setLanguageCode(data.languageCode ?? "es"); setLanguageName(data.languageName ?? "idioma estudado"); setAdapted(data.adapted === true);
            resetAttempt(); // mesma preparação do start(): cronômetro da 1ª apresentação
            void loadOverview(); // fire-and-forget: se o usuário abandonar, a intro já tem a t("review.todayQueue")
            return; // entrada direta: não mostra o resumo/modal
          }
        } catch { /* payload inválido: segue o fluxo normal */ }
      }
    } catch { /* storage bloqueado: segue o fluxo normal */ }
    void loadOverview();
    });
  }, [loadOverview]);

  useEffect(() => {
    if (wait !== "boot") { queueMicrotask(() => setBootCancellable(false)); return; }
    const timer = window.setTimeout(() => setBootCancellable(true), 4000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  useEffect(() => {
    if (cards.length && !revealed) inputRef.current?.focus();
  }, [cards.length, currentItem, revealed]);

  useEffect(() => {
    if (!undoState) return;
    const timeout = setTimeout(() => setUndoState(null), Math.max(0, undoState.expiresAt - Date.now()));
    return () => clearTimeout(timeout);
  }, [undoState]);

  async function start(queueKind: FlashcardQueueKind) {
    setBusy(true); setWait("boot"); setError("");
    try {
      const body = queueKind === "custom" ? { queueKind, criterion, count } : { queueKind };
      const response = await fetch("/api/practice/flashcards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json() as { ok?: boolean; error?: string; sessionId?: string; cards?: Flashcard[]; nativeLanguageCode?: NativeLanguageCode; languageCode?: string; languageName?: string; adapted?: boolean };
      if (!response.ok || !data.ok || !data.sessionId || !data.cards?.length) throw new Error(data.error ?? t("review.buildFailed"));
      const initialQueue = createFlashcardQueue(data.cards);
      setNativeLanguageCode(data.nativeLanguageCode ?? "pt-BR"); setSessionId(data.sessionId); setCompletionId(crypto.randomUUID()); setCards(data.cards); setQueue(initialQueue); setCurrentItem(selectNextQueueItem(initialQueue, 0)); setLanguageCode(data.languageCode ?? "es"); setLanguageName(data.languageName ?? "idioma estudado"); setAdapted(data.adapted === true); setResumable(null); setAnswers([]); setResult(null); setCombo(initialComboState()); resetAttempt();
    } catch (startError) { setError(startError instanceof Error ? startError.message : t("review.buildFailed")); }
    finally { setBusy(false); setWait("none"); }
  }

  function changeQuota(delta: number) {
    if (!dailyQueue) return;
    const next = Math.max(0, Math.min(50, dailyQueue.quota + delta));
    if (next === dailyQueue.quota) return;
    // Otimista: o número muda na hora; o PATCH vai em background, serializado
    // para que cliques rápidos terminem sempre no último valor escolhido.
    setDailyQueue({ ...dailyQueue, quota: next });
    quotaSyncRef.current = quotaSyncRef.current.then(async () => {
      try {
        const response = await fetch("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dailyNewCardsQuota: next }) });
        if (!response.ok) throw new Error("quota save failed");
      } catch { await loadOverview(); /* falhou: ressincroniza com o valor persistido */ }
    });
  }

  async function submitAttempt(event?: FormEvent, forgot = false) {
    event?.preventDefault();
    if (revealed || busy || (!forgot && !input.trim())) return;
    recognitionRef.current?.stop();
    const card = cards.find((candidate) => candidate.id === currentItem?.cardId);
    if (!card || !currentItem) return;
    const typedAnswer = forgot ? "" : input.trim();
    if (forgot) setInput("");
    const match = forgot ? "incorrect" as const : compareAnswerForCard(card, typedAnswer);
    const wasCorrect = !forgot && (match === "exact" || match === "acceptable" || match === "minor_error");
    const nextCombo = comboAfterAnswer(combo, wasCorrect);
    setCombo(nextCombo);
    const responseTimeMs = Math.max(0, Date.now() - presentationStartedAt);
    setListening(false);
    try {
      const response = await fetch("/api/practice/flashcards/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, cardId: currentItem.cardId, presentationNumber: currentItem.presentationNumber, userAnswer: typedAnswer, forgot, responseTimeMs }) });
      const data = await response.json() as { ok?: boolean; hardDays?: number; easyDays?: number };
      if (!response.ok || !data.ok || typeof data.hardDays !== "number" || typeof data.easyDays !== "number") throw new Error("preview unavailable");
      setRevealed({ match, forgot, responseTimeMs, hardDays: data.hardDays, easyDays: data.easyDays });
      celebrateMatch({ forgot, match }, nextCombo);
    } catch {
      setRevealed({ match, forgot, responseTimeMs, hardDays: null, easyDays: null });
      celebrateMatch({ forgot, match }, nextCombo);
    }
  }

  async function grade(difficulty: "hard" | "easy" | null) {
    if (!revealed || busy || !currentItem) return;
    setBusy(true); setError("");
    const clientAttemptId = currentAttemptId || crypto.randomUUID();
    setCurrentAttemptId(clientAttemptId);
    let persisted: FlashcardAnswer;
    try {
      const attemptResponse = await fetch("/api/practice/flashcards/attempt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, clientAttemptId, cardId: currentItem.cardId, presentationNumber: currentItem.presentationNumber, userAnswer: revealed.forgot ? "" : input.trim(), ...(difficulty ? { difficulty } : {}), forgot: revealed.forgot, usedSpeech, responseTimeMs: revealed.responseTimeMs, audioReplayCount, usedSlowAudio, audioFailed }) });
      const attemptData = await attemptResponse.json() as { ok?: boolean; error?: string; attempt?: FlashcardAnswer };
      if (!attemptResponse.ok || !attemptData.ok || !attemptData.attempt) throw new Error(attemptData.error ?? t("review.attemptFailed"));
      persisted = attemptData.attempt;
    } catch (attemptError) {
      setError(attemptError instanceof Error ? attemptError.message : t("review.attemptFailed")); setBusy(false); return;
    }
    const nextAnswers = [...answers, persisted];
    const nextQueue = advanceFlashcardQueue(queue, currentItem, persisted.rating, nextAnswers.length);
    const nextItem = selectNextQueueItem(nextQueue, nextAnswers.length);
    if (nextItem) {
      setAnswers(nextAnswers); setQueue(nextQueue); setCurrentItem(nextItem); setUndoState({ expiresAt: Date.now() + 5_000 }); setBusy(false); resetAttempt(); return;
    }
    setWait("save");
    try {
      await savePracticeTime();
      const response = await fetch("/api/practice/flashcards/complete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, clientCompletionId: completionId, answers: nextAnswers }) });
      const data = await response.json() as ({ ok?: boolean; error?: string } & Partial<FlashcardPracticeResult>);
      if (!response.ok || !data.ok || typeof data.score !== "number") throw new Error(data.error ?? t("review.completeFailed"));
      if (Array.isArray(data.achievementsUnlocked) && data.achievementsUnlocked.length) {
        sessionStorage.setItem("ai-fluency:unlocked-achievements", JSON.stringify(data.achievementsUnlocked));
      }
      setAnswers(nextAnswers); setResult(data as FlashcardPracticeResult); setResumable(null);
    } catch (finishError) { setError(finishError instanceof Error ? finishError.message : t("review.completeFailed")); }
    finally { setBusy(false); setWait("none"); }
  }

  async function undoLast() {
    if (!undoState || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/practice/flashcards/${sessionId}/undo`, { method: "POST" });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? t("review.undoFailed"));
      const remainingAnswers = answers.slice(0, -1);
      const rebuilt = rebuildFlashcardQueue(cards, remainingAnswers);
      setAnswers(remainingAnswers); setQueue(rebuilt.queue); setCurrentItem(rebuilt.currentItem); setUndoState(null); resetAttempt();
      let recomputedCombo = initialComboState();
      for (const a of remainingAnswers) {
        const correct = a.rating === "good" || a.rating === "easy" || a.rating === "hard";
        recomputedCombo = comboAfterAnswer(recomputedCombo, correct);
      }
      setCombo(recomputedCombo);
    } catch (undoError) { setError(undoError instanceof Error ? undoError.message : t("review.undoFailed")); }
    finally { setBusy(false); }
  }

  function resetAttempt() {
    recognitionRef.current?.abort(); recognitionRef.current = null;
    setInput(""); setRevealed(null); setUsedSpeech(false); setListening(false); setAudioReplayCount(0); setUsedSlowAudio(false); setAudioFailed(false); setError(""); setCurrentAttemptId(""); setPresentationStartedAt(Date.now());
  }

  function continueSession() {
    if (!resumable?.currentItem) return;
    setNativeLanguageCode(resumable.nativeLanguageCode ?? "pt-BR"); setSessionId(resumable.sessionId); setCompletionId(crypto.randomUUID()); setCards(resumable.cards); setAnswers(resumable.attempts); setQueue(resumable.queue); setCurrentItem(resumable.currentItem); setLanguageCode(resumable.languageCode); setLanguageName(resumable.languageName); setAdapted(resumable.adapted); setResult(null); resetAttempt();
  }

  async function abandonSession(targetSessionId: string) {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/practice/flashcards/${targetSessionId}/abandon`, { method: "POST" });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? t("review.abandonFailed"));
      setCards([]); setQueue([]); setCurrentItem(null); setAnswers([]); setSessionId(""); setResumable(null); setExitConfirmationOpen(false); resetAttempt();
    } catch (abandonError) { setError(abandonError instanceof Error ? abandonError.message : t("review.abandonFailed")); }
    finally { setBusy(false); }
  }

  async function restartSession() {
    if (!resumable) return;
    await abandonSession(resumable.sessionId);
    await start("daily");
  }

  async function startRetraining(mode: "wrong" | "difficult") {
    setBusy(true); setWait("boot"); setError("");
    try {
      const response = await fetch("/api/practice/flashcards/retrain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceSessionId: sessionId, mode }) });
      const data = await response.json() as { ok?: boolean; error?: string; sessionId?: string; cards?: Flashcard[]; nativeLanguageCode?: NativeLanguageCode; languageCode?: string; languageName?: string; adapted?: boolean };
      if (!response.ok || !data.ok || !data.sessionId || !data.cards?.length) throw new Error(data.error ?? t("review.retrainFailed"));
      const initialQueue = createFlashcardQueue(data.cards);
      setNativeLanguageCode(data.nativeLanguageCode ?? "pt-BR"); setSessionId(data.sessionId); setCompletionId(crypto.randomUUID()); setCards(data.cards); setQueue(initialQueue); setCurrentItem(selectNextQueueItem(initialQueue, 0)); setLanguageCode(data.languageCode ?? languageCode); setLanguageName(data.languageName ?? languageName); setAdapted(data.adapted === true); setAnswers([]); setResult(null); resetAttempt();
    } catch (retrainError) { setError(retrainError instanceof Error ? retrainError.message : t("review.retrainFailed")); }
    finally { setBusy(false); setWait("none"); }
  }

  function toggleSpeech() {
    prepareRouteNudgeElement({ setSession: false });
    suspendUiSoundContext();
    if (listening) { recognitionRef.current?.stop(); return; }
    const speechWindow = window as typeof window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
    const Constructor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Constructor) return;
    const recognition = new Constructor(); recognitionRef.current = recognition;
    const currentCard = cards.find((card) => card.id === currentItem?.cardId);
    recognition.lang = currentCard?.type === "target_to_native" || currentCard?.type === "listening" ? speechLocaleFor(nativeLanguageCode) : speechLocaleFor(languageCode as "en"); recognition.interimResults = true; recognition.continuous = false;
    recognition.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) transcript += event.results[i][0]?.transcript ?? "";
      setInput(transcript.trim()); setUsedSpeech(true);
    };
    // Como no chat: liberar o microfone devolve a rota de playback ao
    // alto-falante — sem isso o próximo TTS saía no auricular no iOS.
    recognition.onerror = () => { setListening(false); setError(t('wu.review.dictationFailed')); releaseMicForPlayback(); };
    recognition.onend = () => { setListening(false); recognitionRef.current = null; releaseMicForPlayback(); inputRef.current?.focus(); };
    setError(""); setListening(true); markMicActive(); recognition.start();
  }

  if (result) return <div className="flashcard-screen">
    <BackButton href="/palavras" label={t("review.backWords")} />
    <section className="flashcard-result">
      {nativeLanguageCode !== accountNativeLanguageCode ? <p role="status">{t('practice.originalLanguage', { language: t(`language.${nativeLanguageCode}`) })}</p> : null}
      <SessionCelebration eyebrow={t('review.completedTitle')} score={result.score} />
      <p className="subtitle">{t("review.attemptEffect")}</p>
      <div className="flashcard-result-grid"><div><strong>{result.uniqueCardCount}</strong><span>{t("review.uniqueCards")}</span></div><div><strong>{result.presentationCount}</strong><span>{t("review.presentations")}</span></div><div><strong>{result.recoveredCards}</strong><span>{t("review.recovered")}</span></div></div>
      <section className="flashcard-result-details" aria-label={t("review.resultDetails")}>
        <div><span>{t("review.firstAttempt")}</span><strong>{formatAccuracy(result.firstAttemptAccuracy)}</strong></div><div><span>{t("review.finalRecovery")}</span><strong>{formatAccuracy(result.eventualRecallAccuracy)}</strong></div><div><span>{t("review.bestCombo")}</span><strong>{combo.maxStreak}x</strong></div><div><span>{t("review.averageTime")}</span><strong>{formatResponseTime(result.averageResponseTimeMs)}</strong></div><div><span>{t("review.duration")}</span><strong>{formatDuration(result.durationSeconds)}</strong></div>
      </section>
      <section className="flashcard-retrain" aria-label={t("review.retrains")}>
        <strong>{t("review.practiceAgain")}</strong>
        <div><button className="outline-button" disabled={busy} onClick={() => void startRetraining("wrong")} type="button">{t("review.wrongOnly")}</button><button className="outline-button" disabled={busy} onClick={() => void startRetraining("difficult")} type="button">{t("review.difficultOnly")}</button></div>
      </section>
      <button className="green-button full-button" onClick={() => { setCards([]); setResult(null); void loadOverview(); }} type="button"><RotateCcw aria-hidden="true" size={18} /> {t("review.newPractice")}</button>
      <Link
        className="link-action plain-button"
        href={`/chat?flashcardSession=${encodeURIComponent(sessionId)}`}
        onClick={() => { void fetch("/api/events", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ event_name: "cta_clicked", payload: { cta: "chat_from_flashcards" } }) }).catch(() => undefined); }}
      >
        <TalkitoIcon name="listening-bubble" size={16} /> {t('review.wordsConversation')}
      </Link>
      {result.score >= 80 && (
        <Link href="/palavras/novas" className="outline-button full-button">
          <TalkitoIcon name="sparkles" size={18} /> {t('review.queueMastered')}
        </Link>
      )}
      <Link className="outline-button full-button" href="/palavras">{t("review.backWords")}</Link>
      {wait === "boot" ? <>
      <LoadingScene variant="overlay" moment="enter" palette="palavras" title={t("review.building")} />
      {bootCancellable ? <button className="overlay-cancel" onClick={() => { setWait("none"); setBusy(false); }} type="button">{t('common.cancel')}</button> : null}
    </> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
    </section>
  </div>;

  if (cards.length && currentItem) {
    const card = cards.find((candidate) => candidate.id === currentItem.cardId);
    if (!card) return null;
    const uniqueCompleted = new Set(answers.filter((answer) => answer.presentationNumber === 1).map((answer) => answer.cardId)).size;
    return <div className="flashcard-screen">
      <div className="top-row"><BackButton label={t("review.exit")} onClick={() => setExitConfirmationOpen(true)} /><Pill>{t('wu.review.cardProgress', { done: String(uniqueCompleted), total: String(cards.length), presentation: String(answers.length + 1) })}</Pill></div>
      {nativeLanguageCode !== accountNativeLanguageCode ? <p className="row-meta" role="status">{t('practice.originalLanguage', { language: t(`language.${nativeLanguageCode}`) })}</p> : null}
      <div className="progress-line"><span className="progress-fill" style={{ transform: `scaleX(${(uniqueCompleted + (currentItem.presentationNumber === 1 && revealed ? 1 : 0)) / Math.max(1, cards.length)})` }} /></div>
      {adapted ? <p className="flashcard-adapted">{t("review.adapted")}</p> : null}
      <div className="flashcard-kind">
        <Pill tone={card.type === "cloze" ? "info" : "primary"}>{cardTypeLabel(card.type, displayLanguageName, t(`language.${nativeLanguageCode}`), locale)}</Pill>
        {card.targetSenseId && card.senseOrder && card.senseCount && card.senseCount > 1 ? <Pill tone="info">{t('wu.review.senseOrder', { order: String(card.senseOrder), total: String(card.senseCount) })}</Pill> : null}
      </div>
      <section className={`active-recall-card${combo.onFire ? " on-fire" : ""}`} aria-label={card.type === "listening" ? t("review.listeningCard") : t("review.recallCard")}>
        {combo.streak >= 2 && (
          <div className={`combo-badge visible${combo.onFire ? " on-fire" : ""}`} aria-label={t('review.streakCount', { count: combo.streak })}>
            <TalkitoIcon name="streak-flame" size={20} className="inline-block mr-1" /> {combo.streak}x
          </div>
        )}
        <span>{card.type === "listening" ? t("review.listenFirst") : card.type === "cloze" ? t("review.completeSentence") : t("review.recallFirst")}</span>
        {card.type === "listening" ? <div className="flashcard-listening-controls">
          <VoiceButton languageCode={languageCode} label={t("review.listenAudio")} onAudioFailure={() => setAudioFailed(true)} onPlayback={(event) => { setAudioReplayCount((count) => count + 1); if (event.slow) setUsedSlowAudio(true); }} text={card.audioText ?? card.sentence ?? card.expectedAnswer} />
          <VoiceButton compact languageCode={languageCode} label={t("review.listenSlow")} onAudioFailure={() => setAudioFailed(true)} onPlayback={() => { setAudioReplayCount((count) => count + 1); setUsedSlowAudio(true); }} playbackRate={0.75} text={card.audioText ?? card.sentence ?? card.expectedAnswer} />
          {audioFailed ? <p className="flashcard-audio-fallback" role="status">{t('review.noAudioText')} <strong>{card.audioText ?? card.expectedAnswer}</strong></p> : null}
        </div> : <>
          <strong>{card.prompt}</strong>
          {card.type !== "native_to_target" ? <VoiceButton compact languageCode={languageCode} label={t("review.listenWord")} onAudioFailure={() => setAudioFailed(true)} onPlayback={(event) => { setAudioReplayCount((count) => count + 1); if (event.slow) setUsedSlowAudio(true); }} text={card.audioText ?? card.sentence ?? card.prompt} /> : null}
        </>}
      </section>
      {!revealed ? <form className="flashcard-attempt" onSubmit={submitAttempt}>
        <label htmlFor="flashcard-answer">{t('practice.answerLanguage', { language: card.type === 'target_to_native' || card.type === 'listening' ? t(`language.${nativeLanguageCode}`) : displayLanguageName })}</label>
        <div className="flashcard-input-row"><input autoComplete="off" id="flashcard-answer" maxLength={300} onChange={(event) => setInput(event.target.value)} placeholder={t("review.typeAnswer")} ref={inputRef} value={input} /><button aria-label={listening ? t("review.stopDictation") : t("review.speakAnswer")} className={listening ? "voice-icon-button listening" : "voice-icon-button"} disabled={!speechSupported} onClick={toggleSpeech} type="button">{listening ? <MicOff aria-hidden="true" size={20} /> : <Mic aria-hidden="true" size={20} />}</button></div>
        {usedSpeech ? <p className="speech-status">{t("review.dictationReady")}</p> : null}
        <div className="flashcard-attempt-actions"><button className="outline-button" onClick={(event) => void submitAttempt(event, true)} type="button">{t("review.forgot")}</button><button className="green-button" disabled={!input.trim()} type="submit">{t("review.answer")}</button></div>
      </form> : <section className="flashcard-reveal" aria-live="polite">
        <div><span>{t("review.expected")}</span><strong>{card.expectedAnswer}</strong></div>
        <div><span>{t("review.yourAttempt")}</span><strong>{revealed.forgot ? t("review.didNotRecall") : input}</strong></div>
        <p className={`answer-match ${revealed.match}`}>{matchLabel(revealed.match, locale)}</p>
        {isAutoForgot(revealed) ? <>
          <p>{t("review.repeatInSession")}</p>
          <div className="recall-rating-grid"><button className="suggested" disabled={busy} onClick={() => void grade(null)} type="button"><Check aria-hidden="true" size={16} /> {t("review.continue")}</button></div>
        </> : <div className="recall-rating-grid">
          <button disabled={busy} onClick={() => void grade("hard")} type="button">{t('review.hard')}{revealed.hardDays ? <span className="interval-hint">→ {t("practice.days", { count: revealed.hardDays })}</span> : null}</button>
          <button className="suggested" disabled={busy} onClick={() => void grade("easy")} type="button"><Check aria-hidden="true" size={16} /> {t('review.easy')}{revealed.easyDays ? <span className="interval-hint">→ {t("practice.days", { count: revealed.easyDays })}</span> : null}</button>
        </div>}
      </section>}
      {undoState ? <p className="speech-status">{t('review.savedRating')} <button className="outline-button" disabled={busy} onClick={() => void undoLast()} type="button">{t("review.undo")}</button></p> : null}
      {wait === "save" ? <LoadingScene variant="overlay" moment="save" palette="palavras" title={t("review.completing")} /> : null}{error ? <p className="inline-error" role="alert">{error}</p> : null}
      {exitConfirmationOpen ? (
        <ModalDialog busy={busy} onClose={() => setExitConfirmationOpen(false)} titleId="leave-training-title">
          <h2 className="section-title" id="leave-training-title">{t("review.exitQuestion")}</h2>
          <p className="row-meta">{t("review.savedPending")}</p>
          <div className="modal-actions">
            <button className="outline-button" data-autofocus disabled={busy} onClick={() => setExitConfirmationOpen(false)} type="button">{t("review.keepTraining")}</button>
            <button className="danger-button" disabled={busy} onClick={() => void abandonSession(sessionId)} type="button">{t("review.abandon")}</button>
          </div>
        </ModalDialog>
      ) : null}
    </div>;
  }

  return <div className="flashcard-screen">
    <BackButton href="/palavras" label={t("review.backWords")} />
    <section className="flashcard-intro"><div className="flashcard-brand"><TalkitoIcon name="brain" size={36} /></div><div><div className="eyebrow">{t("review.smartReview")}</div><h1 className="title">{t("review.cardPractice")}</h1><p className="subtitle">{t("review.recallBeforeCheck")}</p></div></section>
    {resumable?.currentItem ? (
      <ModalDialog busy={busy} onClose={continueSession} titleId="resume-training-title">
        <RotateCcw aria-hidden="true" size={28} />
        <h2 className="section-title" id="resume-training-title">{t("review.inProgress")}</h2>
        <p className="row-meta">{t('review.resumeCount', { count: resumable.attempts.length })}</p>
        <div className="flashcard-resume-actions">
          <button className="green-button" data-autofocus disabled={busy} onClick={continueSession} type="button">{t("review.resume")}</button>
          <button className="outline-button" disabled={busy} onClick={() => void restartSession()} type="button">{t("review.restart")}</button>
          <button className="danger-button" disabled={busy} onClick={() => void abandonSession(resumable.sessionId)} type="button">{t("review.abandonShort")}</button>
        </div>
      </ModalDialog>
    ) : null}
    {dailyQueue ? <section className="section flashcard-daily" aria-label={t("review.todayQueue")}>
      <h2 className="section-title">{t("review.todayQueue")}</h2>
      {dailyQueue.sessionCardCount > 0 ? <>
        <p className="row-meta">{t('wu.review.dailyQueue', { due: String(dailyQueue.dueCount), new: String(dailyQueue.newCount), session: String(dailyQueue.sessionCardCount), minutes: String(dailyQueue.estimatedMinutes) })}{dailyQueue.remainingCount > 0 ? ` · ${t('wu.review.remainingLater', { count: dailyQueue.remainingCount })}` : ''}</p>
        <button className="green-button full-button" disabled={busy} onClick={() => void start("daily")} type="button"><TalkitoIcon name="brain" size={22} className="inline-block mr-2" /> {t("review.startToday")}</button>
      </> : <EmptyState talkitoIcon="brain" mascotSrc="/mascot.png" title={dailyQueue.introducedToday > 0 ? t("review.todayDone") : t("review.nothingToday")} description={dailyQueue.introducedToday > 0 ? t("review.moreTomorrow") : t("review.chatOrCustom")} />}
    </section> : null}

    <div className="setup-advanced">
      <button
        aria-expanded={customOpen}
        className="setup-advanced-toggle"
        onClick={() => setCustomOpen((open) => !open)}
        type="button"
      >
        <span>Mais opções de revisão</span>
        <ChevronDown
          aria-hidden="true"
          size={18}
          style={{ transform: customOpen ? "rotate(180deg)" : "none", transition: "transform 160ms ease" }}
        />
      </button>

      {customOpen ? (
        <div className="setup-advanced-body">
          {dailyQueue ? (
            <>
              <div className="top-row row-meta">
                <span>{t("review.newPerDay")}</span>
                <span className="quota-stepper">
                  <button aria-label={t("review.decreaseNew")} className="stepper-button" disabled={dailyQueue.quota <= 0} onClick={() => changeQuota(-1)} type="button">−</button>
                  <strong>{dailyQueue.quota}</strong>
                  <button aria-label={t("review.increaseNew")} className="stepper-button" disabled={dailyQueue.quota >= 50} onClick={() => changeQuota(1)} type="button">+</button>
                </span>
              </div>
              <p className="row-meta">{t("review.dailyQuotaHelp")}</p>
            </>
          ) : null}
          {dailyQueue && dailyQueue.difficultCount > 0 ? (
            <button className="outline-button full-button" disabled={busy} onClick={() => void start("difficult")} type="button">
              {t('wu.review.difficultOnly', { count: dailyQueue.difficultCount })}
            </button>
          ) : null}
          <section className="section" style={{ marginTop: 8 }}>
            <h2 className="section-title">{t("review.whichWords")}</h2>
            <p className="row-meta">{t("review.dueFirst")}</p>
            <div className="flashcard-choice-grid">
              <button className={criterion === "least_used" ? "choice-card active" : "choice-card"} onClick={() => setCriterion("least_used")} type="button"><Layers aria-hidden="true" size={20} /><div><strong>{t("review.leastUsed")}</strong><span>{t("review.lessPractice")}</span></div></button>
              <button className={criterion === "oldest" ? "choice-card active" : "choice-card"} onClick={() => setCriterion("oldest")} type="button"><TalkitoIcon name="clock-timer" size={22} /><div><strong>{t("review.unusedLongest")}</strong><span>{t("review.recoverVocabulary")}</span></div></button>
            </div>
          </section>
          <section className="section" style={{ marginTop: 8 }}>
            <div className="top-row"><h2 className="section-title">{t("review.wordQuantity")}</h2><strong>{count}</strong></div>
            <input aria-label={t("review.wordQuantity")} className="flashcard-range" min="2" max="30" onChange={(event) => setCount(Number(event.target.value))} step="1" type="range" value={count} />
            <div className="top-row row-meta"><span>2</span><span>30</span></div>
          </section>
          <button className="green-button full-button" disabled={busy} onClick={() => void start("custom")} type="button"><TalkitoIcon name="brain" size={20} className="inline-block mr-2" /> {t('review.buildCount', { count })}</button>
        </div>
      ) : null}
    </div>
    {wait === "boot" ? <>
      <LoadingScene variant="overlay" moment="enter" palette="palavras" title={t("review.building")} />
      {bootCancellable ? <button className="overlay-cancel" onClick={() => { setWait("none"); setBusy(false); }} type="button">{t('common.cancel')}</button> : null}
    </> : null}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </div>;
}

function cardTypeLabel(type: Flashcard["type"], languageName: string, nativeName: string, locale: InterfaceLocale) {
  if (type === "native_to_target") return `${nativeName} → ${languageName}`;
  if (type === "cloze") return translateUi(locale, "review.gapSentence");
  if (type === "listening") return translateUi(locale, "review.listening");
  return `${languageName} → ${nativeName}`;
}

function matchLabel(match: AnswerMatch, locale: InterfaceLocale) {
  if (match === "exact") return translateUi(locale, "review.exact");
  if (match === "acceptable") return translateUi(locale, "review.accepted");
  if (match === "minor_error") return translateUi(locale, "review.minorError");
  if (match === "unknown") return translateUi(locale, "review.unrecognized");
  return translateUi(locale, "review.different");
}

function isAutoForgot(revealed: { forgot: boolean; match: AnswerMatch }) {
  return revealed.forgot || revealed.match === "incorrect" || revealed.match === "unknown";
}

// Feedback do veredito no reveal: errado/não lembro desce, quase acerta soa
// neutro, acerto sobe com vibração de sucesso. Falhas são silenciosas nas libs.
function celebrateMatch(revealed: { forgot: boolean; match: AnswerMatch }, currentCombo?: ComboState) {
  if (revealed.forgot || revealed.match === "incorrect" || revealed.match === "unknown") {
    playSound("wrong");
    vibrate("warn");
    return;
  }
  const soundToPlay = currentCombo ? comboSoundForStreak(currentCombo.streak) : "correct";
  if (revealed.match === "minor_error") {
    playSound(soundToPlay);
    return;
  }
  playSound(soundToPlay);
  vibrate("success");
}

function formatAccuracy(value: number | null | undefined) { return typeof value === "number" ? `${value}%` : "—"; }
function formatResponseTime(value: number | undefined) { return value ? `${(value / 1000).toFixed(1)}s` : "—"; }
function formatDuration(value: number | undefined) { return value ? `${Math.max(1, Math.round(value / 60))} min` : "—"; }
