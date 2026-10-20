"use client";
import { nativeLanguages, interfaceLocaleFor, translateUi, type NativeLanguageCode, type UiMessageKey, type UiTranslationArgs } from "@talkito/contracts";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check } from "lucide-react";
import { TalkitoIcon } from "./TalkitoIcon";
import { languages } from "@/data/mock";
import { DEFAULT_LANGUAGE_LEVEL, LANGUAGE_LEVELS, LanguageLevel } from "@/lib/learning/levels";
import { BackButton } from "./BackButton";
import { SpiralSpinner } from "./SpiralSpinner";
import { LevelPills } from "./LevelPills";
import { Pill } from "./Pill";
import { burstConfetti } from "@/lib/client/confetti";
import { playSound } from "@/lib/client/ui-sound";
import { vibrate } from "@/lib/client/haptics";

const correctionOptions = ["Corrigir sempre", "Corrigir no final", "Só quando eu pedir"];
const goals = [
  "Falar com mais naturalidade em situações reais.",
  "Melhorar conversas de trabalho e reuniões.",
  "Viajar com mais confiança.",
  "Aumentar vocabulário e corrigir erros recorrentes."
];

type InitialProfile = {
  languageCode: string;
  languageName: string;
  level: string;
  learningGoal: string;
  correctionStyle: string;
  audioEnabled: boolean;
  transcriptEnabled: boolean;
  calendarMemoryEnabled: boolean;
  weeklyConversationGoal: number;
  weeklyWordGoal: number;
};

function languageCode(label: string) {
  const map: Record<string, string> = {
    EN: "en",
    ES: "es",
    FR: "fr",
    IT: "it",
    JA: "ja",
    ZH: "zh",
    HI: "hi"
  };
  return map[label] ?? label.toLowerCase();
}

function languageIndexFromCode(code?: string) {
  const index = languages.findIndex((language) => languageCode(language.code) === code?.toLowerCase());
  return index >= 0 ? index : 0;
}

function LanguageChoices({ languageIndex, onSelect, native, previewLocale, preserveExisting = false }: { languageIndex: number; onSelect: (index: number) => void; native: NativeLanguageCode; previewLocale: ReturnType<typeof interfaceLocaleFor>; preserveExisting?: boolean }) {
  return (
    <div aria-label={translateUi(previewLocale, "wu.onboarding.studyLanguage")} className="choice-list" role="group">
      {languages.map((language, index) => !preserveExisting && languageCode(language.code) === native ? null : (
        <button
          className={index === languageIndex ? "choice-card active" : "choice-card"}
          aria-pressed={index === languageIndex}
          key={language.code}
          onClick={() => onSelect(index)}
          type="button"
        >
          <span className="selector-item">
            <span className="flag">{language.code}</span>
          </span>
          <span className="row-copy">
            <span className="row-title">{translateUi(previewLocale, `language.${languageCode(language.code)}` as 'language.en')}</span>
            <span className="row-meta">{translateUi(previewLocale, `language.meta.${languageCode(language.code)}` as 'language.meta.en')}</span>
          </span>
          {index === languageIndex ? <Check aria-hidden="true" size={20} /> : null}
        </button>
      ))}
    </div>
  );
}

export function OnboardingForm({
  initialProfile = null,
  initialCompleted = false,
  initialName = "",
  languageSelectionOnly = false,
  profileLevels = [],
  nativeCapabilities = ["pt-BR"]
}: {
  initialCompleted?: boolean;
  initialName?: string;
  nativeCapabilities?: NativeLanguageCode[];
  initialProfile?: InitialProfile | null;
  languageSelectionOnly?: boolean;
  profileLevels?: Array<{ languageCode: string; level: string }>;
}) {
  const router = useRouter();
  const accountLanguage = useUiLanguage();
  const fetch = useLearningFetch();
  const [native, setNative] = useState(accountLanguage.nativeLanguageCode);
  const previewLocale = interfaceLocaleFor(native);
  const t = <K extends UiMessageKey>(key: K, ...args: UiTranslationArgs<K>) => translateUi(previewLocale, key, ...args);
  const [name, setName] = useState(initialName);
  const [languageIndex, setLanguageIndex] = useState(() => languageIndexFromCode(initialProfile?.languageCode ?? (native === "en" ? "es" : "en")));
  const [level, setLevel] = useState(initialProfile?.level ?? DEFAULT_LANGUAGE_LEVEL);
  const [goal, setGoal] = useState(initialProfile?.learningGoal ?? goals[0]);
  const [correctionStyle, setCorrectionStyle] = useState(initialProfile?.correctionStyle ?? "Corrigir sempre");
  const [audioEnabled, setAudioEnabled] = useState(initialProfile?.audioEnabled ?? true);
  const [transcriptEnabled, setTranscriptEnabled] = useState(initialProfile?.transcriptEnabled ?? true);
  const [calendarMemoryEnabled, setCalendarMemoryEnabled] = useState(initialProfile?.calendarMemoryEnabled ?? true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Wizard: 3 passos + tela de celebração (só no onboarding completo).
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [confirmedSettingsVersion, setConfirmedSettingsVersion] = useState<number | null>(null);
  const [done, setDone] = useState(initialCompleted);
  const [startingChat, setStartingChat] = useState(false);

  const selectedLanguage = languages[languageIndex];

  function selectLanguage(index: number) {
    setLanguageIndex(index);
    const code = languageCode(languages[index].code);
    const saved = profileLevels.find((item) => item.languageCode.toLowerCase() === code);
    if (saved && (LANGUAGE_LEVELS as readonly string[]).includes(saved.level) && level !== saved.level) setLevel(saved.level);
  }

  async function submit() {
    setIsSaving(true);
    setError(null);

    try {
      const response = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // Só envia nome no onboarding completo; ao trocar de idioma o nome
          // existente é preservado (antes era reescrito com um valor fixo).
          ...(!languageSelectionOnly && native !== accountLanguage.nativeLanguageCode ? { native_language_code: native, expectedLanguageSettingsVersion: accountLanguage.languageSettingsVersion } : {}),
          name: languageSelectionOnly ? undefined : name.trim(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          language_code: languageCode(selectedLanguage.code),
          language_name: selectedLanguage.title,
          level,
          learning_goal: goal,
          correction_style: correctionStyle,
          audio_enabled: audioEnabled,
          transcript_enabled: transcriptEnabled,
          calendar_memory_enabled: calendarMemoryEnabled,
          weekly_conversation_goal: initialProfile?.weeklyConversationGoal ?? 7,
          weekly_word_goal: initialProfile?.weeklyWordGoal ?? 500,
          mode: languageSelectionOnly ? "language" : "onboarding"
        })
      });

      const data = (await response.json()) as { ok?: boolean; error?: string; redirectTo?: string; user?: { fields?: { language_settings_version?: number } } };
      if (!response.ok || !data.ok) throw new Error(data.error ?? t('profile.saveFailed'));

      if (languageSelectionOnly) {
        router.push(data.redirectTo ?? "/");
        router.refresh();
        return;
      }
      // Onboarding completo: celebra antes de navegar — o CTA final cria a
      // primeira conversa (time-to-aha rápido) ou leva à Home.
      setConfirmedSettingsVersion(data.user?.fields?.language_settings_version ?? accountLanguage.languageSettingsVersion);
      setDone(true);
      playSound("achievement");
      vibrate("celebrate");
      burstConfetti({ particles: 130 });
      router.replace("/onboarding?completed=1");
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t('common.unexpectedSave'));
    } finally {
      setIsSaving(false);
    }
  }

  async function startFirstConversation() {
    setStartingChat(true);
    try {
      const response = await fetch("/api/conversations/start", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Talkito-Language-Settings-Version": String(confirmedSettingsVersion ?? accountLanguage.languageSettingsVersion) },
        body: JSON.stringify({ mode: "free_conversation", title: t("server.home.freeConversation") })
      });
      const data = (await response.json()) as { ok?: boolean; error?: string; redirectTo?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? t("home.startFailed"));
      router.push(data.redirectTo ?? "/chat");
    } catch {
      router.push("/");
    } finally {
      setStartingChat(false);
    }
  }

  if (languageSelectionOnly) {
    return (
      <>
        <BackButton href="/" label={t('common.homeBack')} />

        <section className="section">
          <h1 className="title">{t('onboarding.targetLanguage')}</h1>
          <p className="subtitle">{t('onboarding.switchDescription')}</p>
        </section>

        <section className="section">
          <LanguageChoices languageIndex={languageIndex} onSelect={selectLanguage} native={native} previewLocale={previewLocale} preserveExisting={languageSelectionOnly && profileLevels.some(profile => profile.languageCode === native)} />
        </section>

        <section className="section">
          <h2 className="section-title">{t('onboarding.levelPrompt')}</h2>
          <LevelPills locale={previewLocale} level={level} onChange={(option: LanguageLevel) => setLevel(option)} />
        </section>

        {error ? <div className="inline-error" role="alert">{error}</div> : null}

        <div className="section">
          <button className="green-button full-button" disabled={isSaving} onClick={submit} type="button">
            {isSaving ? <SpiralSpinner label={t('onboarding.switching')} size={20} /> : null}
            {isSaving ? t('onboarding.switching') : t('onboarding.useLanguage', { language: t(`language.${languageCode(selectedLanguage.code)}` as 'language.en') })}
          </button>
        </div>
      </>
    );
  }

  const firstName = name.trim().split(/\s+/)[0] || t("wu.onboarding.readyName");

  if (done) {
    return (
      <section className="section onboarding-celebration">
        <div className="flashcard-trophy celebrate"><TalkitoIcon name="party-popper" size={32} /></div>
        <h1 className="title">{t('onboarding.saved', { name: firstName })}</h1>
        <p className="subtitle">{t('onboarding.firstConversationDescription')}</p>
        <button className="green-button full-button" disabled={startingChat} onClick={() => void startFirstConversation()} type="button">
          {startingChat ? (
            <SpiralSpinner label={t("onboarding.preparingConversation")} size={20} />
          ) : (
            <TalkitoIcon name="microphone" size={20} className="inline-block mr-2" />
          )}
          {startingChat ? t('onboarding.preparingConversation') : t('onboarding.firstConversation')}
        </button>
        <Link className="outline-button full-button" href="/">{t('onboarding.explore')}</Link>
      </section>
    );
  }

  const canContinue = step === 1 ? Boolean(name.trim()) : true;

  return (
    <>
      <div className="top-row">
        <Pill>{t('onboarding.step', { step: String(step) })}</Pill>
        <Pill tone="primary">
          <TalkitoIcon name="sparkles" size={16} />{t('onboarding.adaptiveAi')}
        </Pill>
      </div>
      <div className="progress-line" role="progressbar" aria-valuemin={1} aria-valuemax={3} aria-valuenow={step} aria-label={t('onboarding.step', { step: String(step) })}>
        <span className="progress-fill" style={{ transform: `scaleX(${Math.round((step / 3) * 100) / 100})` }} />
      </div>

      <section className="section">
        <h1 className="title">{t('onboarding.title')}</h1>
        <p className="subtitle">{t('onboarding.subtitle')}</p>
      </section>

      {step === 1 ? (
        <>
          <section className="section">
            <h2 className="section-title">{t('onboarding.nativeLanguage')}</h2><div className="choice-list" role="group" aria-label={t('onboarding.nativeLanguage')}>{nativeLanguages.map(option => <button key={option.code} type="button" className={native === option.code ? 'choice-card active' : 'choice-card'} aria-pressed={native === option.code} disabled={!nativeCapabilities.includes(option.code)} onClick={() => { setNative(option.code); if (languageCode(selectedLanguage.code) === option.code) selectLanguage(languages.findIndex(language => languageCode(language.code) !== option.code)); }}>{option.name}</button>)}</div>
                <h2 className="section-title">{t('onboarding.namePrompt')}</h2>
            <input
              autoComplete="name"
              className="field-input"
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('onboarding.name')}
              value={name}
            />
          </section>

          <section className="section">
            <h2 className="section-title">{t('onboarding.targetLanguage')}</h2>
            <LanguageChoices languageIndex={languageIndex} onSelect={selectLanguage} native={native} previewLocale={previewLocale} preserveExisting={languageSelectionOnly && profileLevels.some(profile => profile.languageCode === native)} />
          </section>

          <section className="section">
            <h2 className="section-title">{t('onboarding.levelPrompt')}</h2>
            <LevelPills locale={previewLocale} level={level} onChange={(option: LanguageLevel) => setLevel(option)} />
          </section>
        </>
      ) : null}

      {step === 2 ? (
        <>
          <section className="section">
            <h2 className="section-title">{t('onboarding.focus')}</h2>
            <div aria-label={t('onboarding.goalGroup')} className="choice-list compact" role="group">
              {goals.map((option, index) => (
                <button
                  className={option === goal ? "choice-card active" : "choice-card"}
                  aria-pressed={option === goal}
                  key={option}
                  onClick={() => setGoal(option)}
                  type="button"
                >
                  <span className="row-copy">
                    <span className="row-title">{t((['choice.goal.natural','choice.goal.work','choice.goal.travel','choice.goal.vocabulary'] as const)[index])}</span>
                  </span>
                  {option === goal ? <Check aria-hidden="true" size={20} /> : null}
                </button>
              ))}
            </div>
          </section>

          <section className="section">
            <h2 className="section-title">{t('onboarding.correctionPrompt')}</h2>
            <div aria-label={t('onboarding.correctionGroup')} className="choice-list compact" role="group">
              {correctionOptions.map((option, index) => (
                <button
                  aria-pressed={option === correctionStyle}
                  className={option === correctionStyle ? "choice-card active" : "choice-card"}
                  key={option}
                  onClick={() => setCorrectionStyle(option)}
                  type="button"
                >
                  <span className="row-copy">
                    <span className="row-title">{t((['choice.correction.always','choice.correction.end','choice.correction.request'] as const)[index])}</span>
                  </span>
                  {option === correctionStyle ? <Check aria-hidden="true" size={20} /> : null}
                </button>
              ))}
            </div>
          </section>
        </>
      ) : null}

      {step === 3 ? (
        <section className="section">
          <h2 className="section-title">{t('onboarding.preferences')}</h2>
          <div className="settings-card">
            <label className="switch-row">
              <span>
                <strong>{t('preferences.audio')}</strong>
                <small>{t('preferences.audioDescription')}</small>
              </span>
              <input checked={audioEnabled} onChange={(event) => setAudioEnabled(event.target.checked)} type="checkbox" />
            </label>
            <label className="switch-row">
              <span>
                <strong>{t('preferences.transcript')}</strong>
                <small>{t('preferences.transcriptDescription')}</small>
              </span>
              <input
                checked={transcriptEnabled}
                onChange={(event) => setTranscriptEnabled(event.target.checked)}
                type="checkbox"
              />
            </label>
            <label className="switch-row">
              <span>
                <strong>{t('preferences.memory')}</strong>
                <small>{t('preferences.memoryDescription')}</small>
              </span>
              <input
                checked={calendarMemoryEnabled}
                onChange={(event) => setCalendarMemoryEnabled(event.target.checked)}
                type="checkbox"
              />
            </label>
          </div>
        </section>
      ) : null}

      {error ? <div className="inline-error" role="alert">{error}</div> : null}

      <div className="section">
        <div className="choice-actions">
          {step > 1 ? (
            <button className="outline-button" disabled={isSaving} onClick={() => setStep((current) => (current - 1) as 1 | 2)} type="button">
              {t('common.back')}
            </button>
          ) : null}
          {step < 3 ? (
            <button className="green-button full-button" disabled={!canContinue} onClick={() => setStep((current) => (current + 1) as 2 | 3)} type="button">
              {t('common.continue')}
            </button>
          ) : (
            <button className="green-button full-button" disabled={isSaving || !name.trim()} onClick={submit} type="button">
              {isSaving ? <SpiralSpinner label={t('onboarding.saving')} size={20} /> : null}
              {isSaving ? t('onboarding.saving') : t('onboarding.saveContinue')}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
