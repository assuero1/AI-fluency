"use client";
import { useNewWordsResponseTime } from "@/lib/client/use-new-words-response-time";
import { isTargetLanguageCode } from "@talkito/contracts";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";
import { speechLocaleFor, type NativeLanguageCode } from "@talkito/contracts";

import { applyAudioRate } from "@/lib/learning/audio-policy";
import { AudioSpeedControl, useAudioRate } from "./AudioSpeedControl";
import { preloadSpeechAudio } from "./voice-shared";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import {
  newWordsSessionSizes,
  SENTENCES_PER_WORD,
  splitSentenceAroundTarget,
  type ActiveNewWordsPractice,
  type JudgedTranslation,
  type NewWordPreview,
  type NewWordsSentence,
  type NewWordsSessionResult
} from "@/lib/learning/new-words-contracts";
import { unlockAudioForPlayback, requestSpeech, reportVoiceFailure } from "./voice-shared";
import { createAudioPrefetchQueue, type AudioPrefetchQueue } from "@/lib/learning/audio-prefetch";
import { compareFlashcardAnswer } from "@/lib/learning/flashcard-answer";
import { playSound } from "@/lib/client/ui-sound";
import { vibrate } from "@/lib/client/haptics";
import { classifyWordRarity } from "@/lib/learning/word-rarity";
import { AppShell } from "./AppShell";
import { BackButton } from "./BackButton";
import { LoadingScene } from "./LoadingScene";
import { ModalDialog } from "./ModalDialog";
import { TalkitoIcon } from "./TalkitoIcon";
import { Pill } from "./Pill";
import { SpiralSpinner } from "./SpiralSpinner";
import { SessionCelebration } from "./SessionCelebration";
import { ScreenHeader } from "./ScreenHeader";
import { StartFlashcardsWithWords } from "./StartFlashcardsWithWords";
import { VoiceButton } from "./VoiceButton";
import { UnboxingCard } from "./UnboxingCard";

type Recognition = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; abort(): void; onresult: ((event: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null; onerror: (() => void) | null; onend: (() => void) | null };
type RecognitionConstructor = new () => Recognition;

type ReadyNewWordsSession = Extract<ActiveNewWordsPractice, { preparing: false; failed?: false }>;

// Criação assíncrona: o POST devolve a sessão em "preparing" e o deck é gerado
// em background; o GET é consultado em ritmo fixo até ficar pronto (40 tentativas
// de 2,5s ≈ 100s cobrem a geração típica de 15–40s com folga).
const POLL_INTERVAL_MS = 1200;
const MAX_POLL_ATTEMPTS = 40;

// Auto-avanço: o julgamento fica visível 4s antes da próxima frase abrir
// sozinha (a barrinha animada acompanha a contagem).
const AUTO_ADVANCE_MS = 4000;

// Dicas rotativas da espera do preparo do deck (IA gera as frases em 15–40s).


// Esperas da sessão ativa que ganham tela própria: "judge" = IA avaliando a
// tradução (think), "save" = gravando tentativa/conclusão (save).
type SessionWait = "none" | "judge" | "save";

// Quando o proxy/deploy devolve HTML (página de erro, build antigo), o
// response.json() lança um erro cru do navegador ("Unexpected token '<'").
// Aqui convertemos isso numa mensagem acionável, com o código HTTP.
async function readJsonOrThrow(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`O servidor respondeu algo inesperado (HTTP ${response.status}). Atualize a página e, se persistir, aguarde alguns minutos — o deploy pode estar em andamento.`);
  }
}

type NewWordsTrainerProps = { initialLanguageName?: string };

export function NewWordsTrainer({ initialLanguageName = "idioma estudado" }: NewWordsTrainerProps) {
  const fetch = useLearningFetch();
  const router = useRouter();
  const { t, nativeLanguageCode: accountNativeLanguageCode } = useUiLanguage();
  const [size, setSize] = useState<number>(3);
  const [startingChat, setStartingChat] = useState(false);
  const [nativeLanguageCode, setNativeLanguageCode] = useState<NativeLanguageCode>("pt-BR");
  const [sessionId, setSessionId] = useState("");
  const [completionId, setCompletionId] = useState("");
  const [sentences, setSentences] = useState<NewWordsSentence[]>([]);
  const [words, setWords] = useState<NewWordPreview[]>([]);
  const [answeredIds, setAnsweredIds] = useState<Set<string>>(new Set());
  const [current, setCurrent] = useState<NewWordsSentence | null>(null);
  const [revealPhase, setRevealPhase] = useState(false);
  const [revealedWordIds, setRevealedWordIds] = useState<Set<string>>(new Set());
  const [input, setInput] = useState("");
  const [judgment, setJudgment] = useState<JudgedTranslation | null>(null);
  const [senseCreated, setSenseCreated] = useState(false);
  const [result, setResult] = useState<NewWordsSessionResult | null>(null);
  const [resumable, setResumable] = useState<{ sessionId: string; nextSentenceId: string; answeredCount: number; sentenceCount: number } | null>(null);
  const [exitOpen, setExitOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState<SessionWait>("none");
  const [error, setError] = useState("");
  const [audioFailed, setAudioFailed] = useState(false);
  const [audioReplayCount, setAudioReplayCount] = useState(0);
  const [usedSpeech, setUsedSpeech] = useState(false);
  const [languageCode, setLanguageCode] = useState("en");
  const [languageName, setLanguageName] = useState(initialLanguageName);
  const displayLanguageName = isTargetLanguageCode(languageCode) ? t(`language.${languageCode}`) : languageName;
  const responseTime = useNewWordsResponseTime(current?.id ?? null, Boolean(current && !judgment && !busy && !revealPhase && !result));
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const prefetchRef = useRef<AudioPrefetchQueue | null>(null);
  // Auto-avanço: 4s após o julgamento a próxima frase abre sozinha; tocar na
  // barrinha adianta. O ref permite cancelar em novo agendamento, reset,
  // abandono e unmount (sem avanço fantasma).
  const preferredAudioRate = useAudioRate();
  useEffect(() => { if (audioRef.current) applyAudioRate(audioRef.current, preferredAudioRate); }, [preferredAudioRate]);
  const autoAdvanceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // O timer dispara 4s depois do agendamento: precisa chamar a versão MAIS
  // RECENTE de continueToNext — a closure do render em que o timer foi criado
  // enxerga judgment/busy antigos (e a guarda !judgment abortaria o avanço).
  const continueToNextRef = useRef<() => void>(() => {});
  // Espera da criação assíncrona: enquanto "preparing", o GET é consultado em
  // ritmo fixo; cancelledRef para o polling no unmount (a tela não tem botão
  // Sair durante a preparação).
  const [preparing, setPreparing] = useState(false);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);
  const inflightJudgeRef = useRef<Promise<unknown> | null>(null);

  const cancelAutoAdvance = useCallback(() => {
    if (autoAdvanceRef.current) { clearTimeout(autoAdvanceRef.current); autoAdvanceRef.current = null; }
  }, []);

  const scheduleAutoAdvance = useCallback(() => {
    cancelAutoAdvance();
    autoAdvanceRef.current = setTimeout(function finishWhenAudioEnds() {
      const audio = audioRef.current;
      if (audio && !audio.paused && !audio.ended) {
        autoAdvanceRef.current = setTimeout(finishWhenAudioEnds, 100);
        return;
      }
      autoAdvanceRef.current = null;
      void continueToNextRef.current();
    }, AUTO_ADVANCE_MS);
  }, [cancelAutoAdvance]);

  const advanceNow = () => {
    cancelAutoAdvance();
    void continueToNext();
  };

  useEffect(() => cancelAutoAdvance, [cancelAutoAdvance]);
  // O trainer é o dono do próprio shell: cada tela alterna por estado, como o chat.
  // A navegação some só durante a sessão ativa e volta no resultado.
  const shell = (content: React.ReactNode, hideNav: boolean) => (
    <AppShell activeNav="novas" section="novas" noNav={hideNav}>{content}</AppShell>
  );

  useEffect(() => {
    let cancelled = false;
    cancelledRef.current = false; // StrictMode (dev) remonta o efeito: reabilita o polling
    const speechWindow = window as typeof window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
    setSpeechSupported(Boolean(speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition));
    void (async () => {
      try {
        const response = await fetch("/api/practice/new-words", { cache: "no-store" });
        const data = await readJsonOrThrow(response) as { ok?: boolean; activeSession?: ActiveNewWordsPractice | null };
        if (cancelled) return;
        const active = data.activeSession;
        // O modal é ofertado mesmo com nextSentenceId vazio: sessão com todas
        // as frases respondidas (último "Continuar" não dado, ou complete que
        // falhou) precisa de caminho para o complete/abandono — senão o
        // "Começar" viraria 409 permanente, sem saída pela UI.
        // Sessão "preparing" (app fechado durante a geração) e "failed"
        // recente são ignoradas aqui: o fluxo delas começa no "Começar" (409 → GET).
        if (response.ok && data.ok && active) {
          if (active.preparing) {
            setPreparing(true);
            pollTimerRef.current = setTimeout(() => { pollTimerRef.current = null; void pollForDeck(active.sessionId, 1); }, POLL_INTERVAL_MS);
          } else if (active.failed) {
            setError(active.failedReason || t('wu.newWords.preparingError'));
          } else {
            setResumable({ sessionId: active.sessionId, nextSentenceId: active.nextSentenceId, answeredCount: active.answeredCount, sentenceCount: active.sentences.length });
            setLanguageCode(active.languageCode ?? "en");
            setLanguageName(active.languageName ?? "idioma estudado");
          }
        }
      } catch { /* overview é best-effort */ }
    })();
    return () => {
      cancelled = true;
      cancelledRef.current = true;
      if (pollTimerRef.current) { clearTimeout(pollTimerRef.current); pollTimerRef.current = null; }
      recognitionRef.current?.abort(); recognitionRef.current = null;
      // O judge em background não é cancelável: só descarta a espera.
      inflightJudgeRef.current?.catch(() => undefined); inflightJudgeRef.current = null;
    };
  }, [fetch]);

  // Autoplay da frase corrente: um único <audio> destravado no gesto de iniciar.
  useEffect(() => {
    if (!current || judgment || audioFailed) return;
    let cancelled = false;
    setAudioReplayCount(0);
    (async () => {
      try {
        const audio = audioRef.current;
        if (!audio) return;
        // Prioriza a frase corrente na fila de prefetch: requestSpeech deduplica
        // por texto+idioma, então autoplay e fila compartilham a MESMA promessa.
        prefetchRef.current?.jumpTo(current.audioText);
        const url = await requestSpeech(current.audioText, languageCode);
        if (cancelled) return;
        if (audio.src !== url) audio.src = url;
        applyAudioRate(audio);
        await audio.play();
      } catch {
        if (!cancelled) { setAudioFailed(true); reportVoiceFailure(current.audioText, languageCode, "autoplay-rejected"); }
      }
    })();
    return () => { cancelled = true; };
  }, [current, judgment, audioFailed, languageCode]);

  // Prefetch do áudio das frases em background: sobe a fila quando a sessão
  // monta, em ritmo seguro para o rate limit de síntese (~27/min). O cleanup
  // cobre unmount, troca de lista e o fim/abandono (result muda as deps).
  useEffect(() => {
    if (!sentences.length || result) return;
    prefetchRef.current?.dispose();
    const start = Math.max(0, sentences.findIndex((sentence) => sentence.audioText === current?.audioText));
    const queue = createAudioPrefetchQueue({
      texts: sentences.slice(start, start + 3).map((sentence) => sentence.audioText),
      request: (text) => preloadSpeechAudio(text, languageCode)
    });
    prefetchRef.current = queue;
    queue.start();
    return () => queue.dispose();
  }, [sentences, result, languageCode, current?.audioText]);

  async function fetchActiveSession(): Promise<ActiveNewWordsPractice | null> {
    const response = await fetch("/api/practice/new-words", { cache: "no-store" });
    const data = await readJsonOrThrow(response) as { ok?: boolean; activeSession?: ActiveNewWordsPractice | null };
    return response.ok && data.ok ? data.activeSession ?? null : null;
  }

  function enterPreparation(targetSessionId: string) {
    setPreparing(true); setResumable(null); setResult(null);
    pollTimerRef.current = setTimeout(() => { pollTimerRef.current = null; void pollForDeck(targetSessionId, 1); }, POLL_INTERVAL_MS);
  }

  async function pollForDeck(targetSessionId: string, attempt: number): Promise<void> {
    if (cancelledRef.current) return;
    const giveUp = () => { setPreparing(false); setError(t('wu.newWords.preparingError')); };
    const scheduleNext = () => {
      pollTimerRef.current = setTimeout(() => { pollTimerRef.current = null; void pollForDeck(targetSessionId, attempt + 1); }, POLL_INTERVAL_MS);
    };
    try {
      const active = await fetchActiveSession();
      if (cancelledRef.current) return;
      if (active && active.sessionId === targetSessionId) {
        if ("failed" in active && active.failed) {
          setPreparing(false);
          setError(t('wu.newWords.preparingError'));
          return;
        }
        // Pronto: segue exatamente como o fluxo antigo (o burst de prefetch
        // sobe no effect existente ao setSentences).
        if (!active.preparing && active.sentences.length) { applyDeck(active); return; }
      }
      if (attempt >= MAX_POLL_ATTEMPTS) { giveUp(); return; }
      scheduleNext();
    } catch {
      // Erro transitório de rede/HTML durante a espera: continua tentando até esgotar.
      if (cancelledRef.current) return;
      if (attempt >= MAX_POLL_ATTEMPTS) { giveUp(); return; }
      scheduleNext();
    }
  }

  function applyDeck(active: ReadyNewWordsSession) {
    const next = active.sentences.find((sentence) => sentence.id === active.nextSentenceId) ?? active.sentences[0];
    setNativeLanguageCode(active.nativeLanguageCode ?? "pt-BR"); setSessionId(active.sessionId); setCompletionId(crypto.randomUUID());
    setSentences(active.sentences); setWords(active.words ?? []);
    setAnsweredIds(new Set(active.answeredSentenceIds));
    setLanguageCode(active.languageCode ?? "en"); setLanguageName(active.languageName ?? "idioma estudado");
    setResumable(null); setResult(null); setPreparing(false); resetAttempt();
    if (active.answeredSentenceIds.length === 0 && (active.words ?? []).length > 0) {
      setRevealPhase(true);
      setRevealedWordIds(new Set());
      setCurrent(null);
    } else {
      setRevealPhase(false);
      setCurrent(next);
    }
  }

  async function start() {
    setBusy(true); setError("");
    // Destrava o áudio ainda no gesto do clique (iOS): todo autoplay seguinte
    // acontece no mesmo elemento já destravado. O polling de preparação não
    // depende de gesto — o elemento permanece destravado para os plays futuros.
    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;
    unlockAudioForPlayback(audio);
    try {
      const response = await fetch("/api/practice/new-words", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ count: size }) });
      const data = await readJsonOrThrow(response) as { ok?: boolean; error?: string; sessionId?: string; status?: string };
      if (!response.ok) {
        // 409 = já existe sessão em andamento (ex.: app fechado durante a
        // preparação). Consulta o GET: se estiver "preparing", entra na espera
        // em vez de mostrar erro.
        if (response.status === 409 || /em andamento/i.test(data.error ?? "")) {
          const snapshot = await fetchActiveSession();
          if (snapshot?.preparing) {
            enterPreparation(snapshot.sessionId);
            return;
          }
        }
        throw new Error(data.error ?? t('wu.newWords.startedFailed'));
      }
      if (!data.ok || !data.sessionId || data.status !== "preparing") throw new Error(data.error ?? t('wu.newWords.startedFailed'));
      enterPreparation(data.sessionId);
    } catch (startError) { setError(startError instanceof Error ? startError.message : t('wu.newWords.startedFailed')); }
    finally { setBusy(false); }
  }

  async function resume() {
    if (!resumable) return;
    setBusy(true); setError("");
    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;
    unlockAudioForPlayback(audio);
    try {
      const response = await fetch("/api/practice/new-words", { cache: "no-store" });
      const data = await readJsonOrThrow(response) as { ok?: boolean; activeSession?: { nativeLanguageCode?: NativeLanguageCode; sessionId: string; sentences: NewWordsSentence[]; words: NewWordPreview[]; answeredSentenceIds: string[]; nextSentenceId: string; languageCode: string; languageName: string } | null };
      const active = data.activeSession;
      if (!response.ok || !data.ok || !active) throw new Error(t('wu.newWords.resumeFailed'));
      setLanguageCode(active.languageCode ?? "en"); setLanguageName(active.languageName ?? "idioma estudado");
      const next = active.sentences.find((sentence) => sentence.id === active.nextSentenceId);
      if (next) {
        setNativeLanguageCode(active.nativeLanguageCode ?? "pt-BR"); setSessionId(active.sessionId); setCompletionId(crypto.randomUUID());
        setSentences(active.sentences); setWords(active.words ?? []);
        setAnsweredIds(new Set(active.answeredSentenceIds));
        setCurrent(next);
        setResumable(null); setResult(null); resetAttempt();
        return;
      }
      // nextSentenceId vazio (ou ausente das frases): tudo já foi julgado e a
      // sessão só precisa do complete para mostrar o resultado. Se falhar, o
      // erro fica inline e o modal continua com Continuar/Abandonar.
      const completeResponse = await fetch("/api/practice/new-words/complete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: active.sessionId, clientCompletionId: crypto.randomUUID() }) });
      const completeData = await readJsonOrThrow(completeResponse) as { ok?: boolean; error?: string } & Partial<NewWordsSessionResult>;
      if (!completeResponse.ok || !completeData.ok || typeof completeData.score !== "number") throw new Error(completeData.error ?? t('wu.newWords.completeFailed'));
      prefetchRef.current?.dispose();
      setResult(completeData as NewWordsSessionResult); setCurrent(null); setResumable(null);
    } catch (resumeError) { setError(resumeError instanceof Error ? resumeError.message : t('wu.newWords.resumeFailed')); }
    finally { setBusy(false); }
  }

  async function submitTranslation(event?: FormEvent) {
    event?.preventDefault();
    // O clique do botão já toca via ButtonFeedback (global); o destravamento
    // do AudioContext acontece nesse mesmo gesto do usuário.
    if (!current || judgment || busy || !input.trim()) return;
    recognitionRef.current?.stop();
    const translation = input.trim();
    const clientAttemptId = crypto.randomUUID();
    const judgeBody = JSON.stringify({
      sessionId, clientAttemptId, sentenceId: current.id, userTranslation: translation,
      responseTimeMs: responseTime(), usedSpeech, audioReplayCount, audioFailed
    });
    // Match exato detectado no cliente (mesma regra do servidor): reveal
    // imediato, sem esperar o servidor. O POST do judge segue em background —
    // o registro persistido continua sendo o do servidor — e o continueToNext
    // espera essa promise antes de avançar/complete. Sem busy: nada a esperar.
    if (compareFlashcardAnswer(translation, current.translation) === "exact") {
      setJudgment({ verdict: "correct", feedback: "", correctedTranslation: current.translation });
      playSound("correct");
      vibrate("success");
      setAnsweredIds((previous) => new Set([...previous, current.id]));
      scheduleAutoAdvance();
      const backgroundJudge = fetch("/api/practice/new-words/judge", { method: "POST", headers: { "Content-Type": "application/json" }, body: judgeBody })
        .then(async (response) => {
          const data = await readJsonOrThrow(response) as { ok?: boolean; error?: string; attempt?: { judgment: JudgedTranslation; senseCreated: boolean } };
          if (!response.ok || !data.ok || !data.attempt) throw new Error(data.error ?? t('wu.newWords.judgeFailed'));
          return data;
        });
      inflightJudgeRef.current = backgroundJudge;
      // Falha do judge em background = tentativa NÃO persistida: volta para o
      // FORMULÁRIO da mesma frase (o texto digitado segue em `input`) para o
      // reenvio criar um judge novo e persistir. O timer é cancelado — não pode
      // avançar uma frase sem registro. Ignorado se abandon/unmount já
      // descartaram esta promise. O ref guarda a promise bruta (que rejeita):
      // o continueToNext suspenso no await precisa ver a falha para NÃO avançar.
      backgroundJudge.catch((judgeError) => {
        if (inflightJudgeRef.current !== backgroundJudge) return;
        inflightJudgeRef.current = null;
        cancelAutoAdvance();
        setJudgment(null);
        setError(judgeError instanceof Error ? judgeError.message : t('wu.newWords.judgeFailed'));
      });
      return;
    }
    // Demais traduções: aguarda o julgamento da IA (tela própria de espera).
    setBusy(true); setWait("judge"); setError("");
    try {
      const response = await fetch("/api/practice/new-words/judge", { method: "POST", headers: { "Content-Type": "application/json" }, body: judgeBody });
      const data = await readJsonOrThrow(response) as { ok?: boolean; error?: string; attempt?: { judgment: JudgedTranslation; senseCreated: boolean } };
      if (!response.ok || !data.ok || !data.attempt) throw new Error(data.error ?? t('wu.newWords.judgeFailed'));
      setJudgment(data.attempt.judgment); setSenseCreated(Boolean(data.attempt.senseCreated));
      const verdict = data.attempt.judgment.verdict;
      if (verdict === "correct" || verdict === "acceptable") { playSound("correct"); vibrate("success"); }
      else if (verdict === "minor_error") playSound("neutral");
      else { playSound("wrong"); vibrate("warn"); }
      if (data.attempt.senseCreated) playSound("achievement");
      setAnsweredIds((previous) => new Set([...previous, current.id]));
      // O julgamento fica visível 4s (a barrinha dá o feedback visual do tempo)
      // e a próxima frase abre sozinha; tocar na barrinha adianta.
      scheduleAutoAdvance();
    } catch (submitError) { setError(submitError instanceof Error ? submitError.message : t('wu.newWords.judgeFailed')); }
    finally { setBusy(false); setWait("none"); }
  }

  async function continueToNext() {
    // Judge em background (reveal otimista): espera a tentativa ser persistida
    // ANTES de avançar/complete — sem isso o complete pode rodar com frases
    // pendentes e o avanço pode pedir frase já julgada (409). Se o judge
    // falhou, mostra o mesmo erro inline e não avança.
    if (inflightJudgeRef.current) {
      try { await inflightJudgeRef.current; }
      catch (judgeError) {
        inflightJudgeRef.current = null;
        setError(judgeError instanceof Error ? judgeError.message : t('wu.newWords.judgeFailed'));
        return;
      }
      inflightJudgeRef.current = null;
    }
    // Guardas: busy (sem botão Continuar, a barrinha e o timer precisam dela
    // para não disparar dois avanços/complete em paralelo) e judgment (nunca
    // avançar sem julgamento visível — cinto e suspensório contra stale
    // closure; o cancel do timer na falha do judge em background é a proteção
    // real, pois o `judgment` aqui pode ser o valor da renderização antiga).
    if (!current || busy || !judgment) return;
    const index = sentences.findIndex((sentence) => sentence.id === current.id);
    const next = sentences[index + 1];
    if (next) { setCurrent(next); resetAttempt(); return; }
    setBusy(true); setWait("save"); setError("");
    try {
      const response = await fetch("/api/practice/new-words/complete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, clientCompletionId: completionId }) });
      const data = await readJsonOrThrow(response) as { ok?: boolean; error?: string } & Partial<NewWordsSessionResult>;
      if (!response.ok || !data.ok || typeof data.score !== "number") throw new Error(data.error ?? t('wu.newWords.completeFailed'));
      if (Array.isArray(data.achievementsUnlocked) && data.achievementsUnlocked.length) {
        sessionStorage.setItem("ai-fluency:unlocked-achievements", JSON.stringify(data.achievementsUnlocked));
      }
      prefetchRef.current?.dispose();
      setResult(data as NewWordsSessionResult); setCurrent(null); setResumable(null);
    } catch (finishError) { setError(finishError instanceof Error ? finishError.message : t('wu.newWords.completeFailed')); }
    finally { setBusy(false); setWait("none"); }
  }

  // Mantém o ref sempre apontando para a continueToNext da última renderização:
  // é o que o timer do auto-avanço (criado num render antigo) executa.
  useEffect(() => { continueToNextRef.current = continueToNext; });

  async function abandonSession() {
    // Cancela ANTES do fetch: com "Sair" no meio da contagem de 4s, um timer
    // armado poderia disparar POST /complete concorrente ao abandon.
    cancelAutoAdvance();
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/practice/new-words/abandon", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId }) });
      if (!response.ok) throw new Error(t('wu.newWords.abandonFailed'));
      // O judge em background (reveal otimista) deixou de ser esperado: a sessão
      // foi abandonada — apenas evita rejeição não tratada (o fetch não é cancelável).
      inflightJudgeRef.current?.catch(() => undefined); inflightJudgeRef.current = null;
      prefetchRef.current?.dispose();
      setSessionId(""); setSentences([]); setCurrent(null); setJudgment(null); setResumable(null); setRevealPhase(false); setRevealedWordIds(new Set()); resetAttempt();
    } catch (abandonError) { setError(abandonError instanceof Error ? abandonError.message : t('wu.newWords.abandonFailed')); }
    finally { setBusy(false); }
  }

  function resetAttempt() {
    cancelAutoAdvance();
    setInput(""); setJudgment(null); setSenseCreated(false); setAudioFailed(false); setUsedSpeech(false); setAudioReplayCount(0);
    setError("");
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function toggleSpeech() {
    if (listening) { recognitionRef.current?.stop(); return; }
    const speechWindow = window as typeof window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
    const Constructor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Constructor) return;
    const recognition = new Constructor();
    recognitionRef.current = recognition;
    recognition.lang = speechLocaleFor(nativeLanguageCode); recognition.interimResults = true; recognition.continuous = false;
    recognition.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) transcript += event.results[i][0]?.transcript ?? "";
      setInput(transcript.trim()); setUsedSpeech(true);
    };
    recognition.onend = () => { setListening(false); recognitionRef.current = null; inputRef.current?.focus(); };
    recognition.onerror = () => { setListening(false); setError(t('wu.newWords.dictationFailed')); };
    setError(""); setListening(true); recognition.start();
  }

  if (result) return shell(<div className="flashcard-screen">
    <audio ref={audioRef} className="sr-only" preload="auto" />
    <BackButton href="/palavras" label={t('wu.words.back')} />
    <section className="flashcard-result">
      <SessionCelebration eyebrow={t('wu.newWords.adopted', { count: result.wordCount })} score={result.score} />
      {nativeLanguageCode !== accountNativeLanguageCode ? <p className="row-meta" role="status">{t('practice.originalLanguage', { language: t(`language.${nativeLanguageCode}`) })}</p> : null}
      <div className="flashcard-result-grid">
        <div><strong>{result.wordCount}</strong><span>{t('wu.newWords.newWords')}</span></div>
        <div><strong>{result.correctSentences}/{result.sentenceCount}</strong><span>{t('wu.newWords.correctSentences')}</span></div>
      </div>
      <section className="flashcard-result-details" aria-label={t('wu.newWords.learned')}>
        {result.words.map((word) => (
          <div key={word.wordId} className="word-adoption-item">
            <div className="word-adoption-left">
              <strong>{word.lemma}</strong>
              <span className="row-meta">{word.translation}</span>
            </div>
          </div>
        ))}
      </section>
      <button className="green-button full-button" onClick={() => { setResult(null); setSentences([]); setWords([]); setAnsweredIds(new Set()); setRevealPhase(false); setRevealedWordIds(new Set()); }} type="button"><TalkitoIcon name="sparkles" size={18} /> {t('wu.newWords.learnMore')}</button>
      <StartFlashcardsWithWords label={t('wu.newWords.reviewCards')} wordIds={result.words.map((word) => word.wordId)} />
      <button
        className="outline-button full-button"
        disabled={startingChat}
        onClick={async () => {
          setStartingChat(true);
          setError("");
          try {
            const response = await fetch("/api/conversations/start", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                mode: "review_words",
                source: "new_words",
                title: `Praticar: ${result.words.slice(0, 3).map((w) => w.lemma).join(", ")}`,
                interactionMode: "conversation",
                targetUserMessageCount: 0,
                huntWordIds: result.words.map((w) => w.wordId),
                vocabularyModel: "surface-v1",
                vocabularyPolicy: "hunt-words-only-v1"
              })
            });
            const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; redirectTo?: string } | null;
            if (!response.ok || !data?.ok || !data.redirectTo) throw new Error(data?.error ?? t("home.startFailed"));
            router.push(data.redirectTo);
          } catch (chatError) {
            setError(chatError instanceof Error ? chatError.message : t("home.startFailed"));
            setStartingChat(false);
          }
        }}
        type="button"
      >
        {startingChat ? <SpiralSpinner label={t('wu.setup.preparing')} size={20} /> : <TalkitoIcon name="listening-bubble" size={18} />} {t('wu.newWords.testInChat', { count: result.wordCount })}
      </button>
      <Link className="outline-button full-button" href="/palavras">{t('wu.words.back')}</Link>
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
    </section>
  </div>, false);

  if (revealPhase && !result && words.length > 0) {
    const allRevealed = words.every((w) => revealedWordIds.has(w.wordId));
    return shell(
      <div className="flashcard-screen">
        <audio ref={audioRef} className="sr-only" preload="auto" />
        <AudioSpeedControl />
        <div className="top-row">
          <BackButton label={t('review.exit')} onClick={() => setExitOpen(true)} />
          <Pill>{revealedWordIds.size === 0 ? t('wu.newWords.noneRevealed') : t('wu.newWords.revealed', { count: revealedWordIds.size })}/{words.length}</Pill>
        </div>
        <div className="progress-line">
          <span
            className="progress-fill"
            style={{ transform: `scaleX(${revealedWordIds.size / Math.max(1, words.length)})` }}
          />
        </div>
        <section className="unboxing-phase">
          <ScreenHeader
            centered
            subtitle={t('wu.newWords.discover', { count: words.length })}
            title={t('wu.newWords.newTitle')}
          />
          <div className="unboxing-grid">
            {words.map((word, i) => (
              <UnboxingCard
                flipped={revealedWordIds.has(word.wordId)}
                index={i}
                key={word.wordId}
                languageCode={languageCode}
                onFlip={() => {
                  setRevealedWordIds((prev) => new Set(prev).add(word.wordId));
                }}
                rarity={classifyWordRarity(word)}
                word={word}
              />
            ))}
          </div>
          {allRevealed ? (
            <button
              className="green-button full-button pop-in"
              onClick={() => {
                setRevealPhase(false);
                const first = sentences[0];
                if (first) setCurrent(first);
              }}
              type="button"
            >
              {t('wu.newWords.startPractice')}
            </button>
          ) : (
            <div className="choice-list">
              <p className="row-meta text-center">
                {t('wu.newWords.revealAll')}
              </p>
              <button
                className="outline-button full-button"
                onClick={() => setRevealedWordIds(new Set(words.map((w) => w.wordId)))}
                type="button"
              >
                Revelar todas
              </button>
              <button
                className="green-button full-button"
                onClick={() => {
                  setRevealPhase(false);
                  const first = sentences[0];
                  if (first) setCurrent(first);
                }}
                type="button"
              >
                Ir direto para a prática
              </button>
            </div>
          )}
        </section>
      </div>,
      false
    );
  }

  if (current) {
    const wordIndex = words.findIndex((word) => word.wordId === current.targetWordId);
    return shell(<div className="flashcard-screen">
      <audio ref={audioRef} className="sr-only" preload="auto" />
      <AudioSpeedControl />
      <div className="top-row">
        <BackButton label={t('review.exit')} onClick={() => setExitOpen(true)} />
        <Pill>{t('practice.sentencesProgress', { done: String(answeredIds.size), total: String(sentences.length) })}{wordIndex >= 0 ? ` · ${t('practice.wordProgress', { index: String(wordIndex + 1), total: String(words.length) })}` : ''}</Pill>
      </div>
      {nativeLanguageCode !== accountNativeLanguageCode ? <p className="row-meta" role="status">{t('practice.originalLanguage', { language: t(`language.${nativeLanguageCode}`) })}</p> : null}
      <div className="progress-line"><span className="progress-fill" style={{ transform: `scaleX(${answeredIds.size / Math.max(1, sentences.length)})` }} /></div>
      <section className="active-recall-card" aria-label={t('practice.sentenceLabel')}>
        <span>{t('practice.translate', { language: t(`language.${nativeLanguageCode}`) })}</span>
        <strong>
          {(() => {
            const word = words.find((candidate) => candidate.wordId === current.targetWordId);
            const parts = word ? splitSentenceAroundTarget(current.sentence, word.lemma) : null;
            if (!parts) return current.sentence;
            return <>{parts.before}<mark className="sentence-target-word">{parts.match}</mark>{parts.after}</>;
          })()}
        </strong>
        <p className="sentence-target-translation">
          {(() => {
            const word = words.find((candidate) => candidate.wordId === current.targetWordId);
            return word ? `${word.lemma} · ${word.translation}` : "";
          })()}
        </p>
        {!audioFailed ? <span onClickCapture={cancelAutoAdvance}><VoiceButton compact languageCode={languageCode} label={t('practice.listenAgain')} text={current.audioText} onPlayback={() => { audioRef.current?.pause(); cancelAutoAdvance(); setAudioReplayCount((count) => count + 1); }} onPlaybackEnd={scheduleAutoAdvance} onAudioFailure={() => { setAudioFailed(true); scheduleAutoAdvance(); }} /></span> : <p className="flashcard-audio-fallback" role="status">{t('wu.newWords.audioUnavailable')}</p>}
      </section>
      {current.supportWords?.length ? <section className="active-recall-card" aria-label={t('wu.newWords.supportHelp')}>
        <p className="eyebrow">{t('practice.support')}</p>
        <p className="row-meta">{t('practice.supportDescription')}</p>
        {current.supportWords.map((hint) => <p className="row-meta" key={hint.text}>{hint.text} · {hint.translation}</p>)}
      </section> : null}
      {!judgment ? <form className="flashcard-attempt" onSubmit={submitTranslation}>
        <label htmlFor="new-words-translation">{t('practice.yourTranslation', { language: t(`language.${nativeLanguageCode}`) })}</label>
        <div className="flashcard-input-row">
          <input autoComplete="off" id="new-words-translation" maxLength={300} onChange={(event) => setInput(event.target.value)} placeholder={t('wu.newWords.typeTranslation')} ref={inputRef} value={input} />
          <button aria-label={listening ? t('review.stopDictation') : t('wu.newWords.speakTranslation')} className={listening ? "voice-icon-button listening" : "voice-icon-button"} disabled={!speechSupported} onClick={toggleSpeech} type="button">{listening ? <MicOff aria-hidden="true" size={20} /> : <Mic aria-hidden="true" size={20} />}</button>
        </div>
        <div className="flashcard-attempt-actions">
          <button className="green-button" disabled={!input.trim() || busy} type="submit">
            {wait === "judge" ? <SpiralSpinner label={t('wu.newWords.evaluatingTranslation')} size={20} /> : null}
            {wait === 'judge' ? t('practice.evaluating') : t('practice.submitTranslation')}
          </button>
        </div>
      </form> : <section className="flashcard-reveal" aria-live="polite">
        <div><span>{t('practice.expectedTranslation')}</span><strong>{judgment.correctedTranslation}</strong></div>
        <div><span>{t('practice.yourTranslationLabel')}</span><strong>{input}</strong></div>
        <p className={`answer-match ${judgment.verdict === "correct" ? "exact" : judgment.verdict === "acceptable" ? "acceptable" : judgment.verdict}`}>{t(({ correct: 'practice.correct', acceptable: 'practice.acceptable', minor_error: 'practice.minorError', incorrect: 'practice.incorrect' } as const)[judgment.verdict])}</p>
        {judgment.feedback ? <p className="card-copy mt-2">{judgment.feedback}</p> : null}
        {judgment.newSenseTranslation ? <p className="speech-status">{senseCreated ? t('practice.senseAdded', { meaning: judgment.newSenseTranslation }) : t('practice.senseExisting')}</p> : null}
        <button aria-label={t('practice.nextSentence')} className="auto-advance" onClick={advanceNow} type="button">
          <span className="auto-advance-bar" />
        </button>
      </section>}
      {wait === "save" ? <LoadingScene variant="overlay" moment="save" palette="palavras" title={t('wu.newWords.savingSession')} /> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {exitOpen ? (
        <ModalDialog busy={busy} onClose={() => setExitOpen(false)} titleId="leave-new-words-title">
          <h2 className="section-title" id="leave-new-words-title">{t('practice.exitQuestion')}</h2>
          <p className="row-meta">{t('practice.exitDescription')}</p>
          <div className="modal-actions">
            <button className="outline-button" data-autofocus disabled={busy} onClick={() => setExitOpen(false)} type="button">{t('practice.keepTranslating')}</button>
            <button className="danger-button" disabled={busy} onClick={() => { setExitOpen(false); void abandonSession(); }} type="button">{t('practice.abandon')}</button>
          </div>
        </ModalDialog>
      ) : null}
    </div>, true);
  }

  return shell(<div className="flashcard-screen">
    {/* O MESMO elemento <audio> precisa existir em todas as telas: é ele que é
        destravado no gesto de "Começar" e reusado pelo autoplay de cada frase. */}
    <audio ref={audioRef} className="sr-only" preload="auto" />
    {preparing ? <LoadingScene moment="enter" palette="palavras" title={t('wu.newWords.preparingSentences')} note={t('wu.newWords.preparingNote', { language: displayLanguageName })} tips={[t('wu.newWords.tip1'), t('wu.newWords.tip2'), t('wu.newWords.tip3'), t('wu.newWords.tip4'), t('wu.newWords.tip5')]} /> : <>
    <BackButton href="/palavras" label={t('wu.words.back')} />
    <section className="flashcard-intro">
      <div className="flashcard-brand"><TalkitoIcon name="sparkles" size={32} /></div>
      <div><div className="eyebrow">{t('wu.newWords.eyebrow')}</div><h1 className="title">{t('wu.newWords.title')}</h1><p className="subtitle">{t('wu.newWords.subtitle')}</p></div>
    </section>
    {resumable ? (
      <ModalDialog busy={busy} onClose={() => void resume()} titleId="resume-new-words">
        <h2 className="section-title" id="resume-new-words">{t('wu.newWords.inProgress')}</h2>
        <p className="row-meta">{resumable.answeredCount >= resumable.sentenceCount ? t('wu.newWords.allTranslated') : t('wu.newWords.translated', { count: resumable.answeredCount })}</p>
        <div className="flashcard-resume-actions">
          <button className="green-button" data-autofocus disabled={busy} onClick={() => void resume()} type="button">{t('wu.newWords.continueSession')}</button>
          <button className="danger-button" disabled={busy} onClick={() => { setResumable(null); void abandonResumable(resumable.sessionId); }} type="button">{t('review.abandonShort')}</button>
        </div>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
      </ModalDialog>
    ) : null}
    <section className="section">
      <h2 className="section-title">{t('wu.newWords.howMany')}</h2>
      <div className="flashcard-choice-grid">
        {newWordsSessionSizes.map((option) => (
          <button key={option} className={size === option ? "choice-card active" : "choice-card"} disabled={busy || preparing} onClick={() => setSize(option)} type="button">
            <div><strong>{option}</strong><span>{t('wu.newWords.sizeOption', { count: option, sentences: String(option * SENTENCES_PER_WORD) })}</span></div>
          </button>
        ))}
      </div>
      <button className="green-button full-button" disabled={busy || preparing} onClick={() => void start()} type="button">
        {busy || preparing ? t('wu.newWords.preparingSentences') : <><TalkitoIcon name="sparkles" size={20} /> {t('wu.newWords.startCount', { count: size })}</>}
      </button>
      <p className="row-meta">{t('wu.newWords.startHint', { count: SENTENCES_PER_WORD })}</p>
    </section>
    </>}
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
  </div>, false);

  async function abandonResumable(targetSessionId: string) {
    setBusy(true);
    try {
      await fetch("/api/practice/new-words/abandon", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: targetSessionId }) });
    } finally { setBusy(false); }
  }
}
