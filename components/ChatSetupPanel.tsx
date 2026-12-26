"use client";

import { useState } from "react";
import { ChevronDown, PenLine } from "lucide-react";
import { SpiralSpinner } from "./SpiralSpinner";
import { TalkitoIcon } from "./TalkitoIcon";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";
import type { HomeSuggestion } from "@/lib/learning/home";

export type ConversationStartDraft = {
  title?: string;
  topicId?: string;
  mode?: string;
  source?: string;
  reason?: string;
};

export type ConfirmedConversationStart = ConversationStartDraft & {
  interactionMode: "conversation" | "simulation";
  targetUserMessageCount: number;
  huntWordCount?: number;
};

type ChatSetupPanelProps = {
  availablePracticeWords?: number;
  busy: boolean;
  draft?: ConversationStartDraft;
  suggestions?: HomeSuggestion[];
  onCancel?: () => void;
  onConfirm: (input: ConfirmedConversationStart) => Promise<void> | void;
};

const MODES = ["conversation", "simulation"] as const;
type InteractionMode = (typeof MODES)[number];

export function ChatSetupPanel({
  availablePracticeWords = 0,
  busy,
  draft,
  suggestions: initialSuggestions = [],
  onCancel,
  onConfirm
}: ChatSetupPanelProps) {
  const { t } = useUiLanguage();
  const fetch = useLearningFetch();

  const initialCustomTopic = draft?.mode && draft.mode !== "free_conversation" ? (draft.title ?? "") : "";
  const [topicText, setTopicText] = useState(initialCustomTopic);
  const [selectedSuggestion, setSelectedSuggestion] = useState<ConversationStartDraft | null>(
    draft?.mode && draft.mode !== "free_conversation" ? draft : null
  );
  const [suggestions, setSuggestions] = useState<HomeSuggestion[]>(initialSuggestions);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);

  const freeConversation = topicText.trim().length === 0;
  const [interactionMode, setInteractionMode] = useState<InteractionMode>("conversation");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [goalEnabled, setGoalEnabled] = useState(false);
  const [goalInput, setGoalInput] = useState("");
  const [goalTouched, setGoalTouched] = useState(false);
  const maxHuntWords = Math.min(5, Math.max(0, availablePracticeWords));
  const [huntEnabled, setHuntEnabled] = useState(false);
  const [huntCount, setHuntCount] = useState(() => Math.min(3, Math.max(1, maxHuntWords)));

  const effectiveMode: InteractionMode = freeConversation ? "conversation" : interactionMode;
  const parsedTarget = goalEnabled ? Number(goalInput) : 0;
  const targetIsValid = !goalEnabled || (Number.isInteger(parsedTarget) && parsedTarget >= 1 && parsedTarget <= 50);
  const showGoalError = goalEnabled && goalTouched && !targetIsValid;

  function selectMode(mode: InteractionMode) {
    if (freeConversation) return;
    setInteractionMode(mode);
  }

  function handleModeKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1;
    const next = MODES[(index + direction + MODES.length) % MODES.length];
    selectMode(next);
  }

  function applySuggestion(item: HomeSuggestion) {
    setTopicText(item.title);
    setSelectedSuggestion({
      topicId: item.id,
      title: item.title,
      mode: item.source === "calendar_based" ? "calendar_focus" : item.source === "weak_words" ? "review_words" : "suggested_topic",
      source: item.source,
      reason: item.reason
    });
    setSuggestError(null);
  }

  function clearTopic() {
    setTopicText("");
    setSelectedSuggestion(null);
    setInteractionMode("conversation");
  }

  async function suggestTopicWithAi() {
    setSuggesting(true);
    setSuggestError(null);
    try {
      const response = await fetch("/api/topics/suggest", { method: "POST" });
      const data = (await response.json()) as { ok?: boolean; error?: string; suggestion?: HomeSuggestion };
      if (!response.ok || !data.ok || !data.suggestion) throw new Error(data.error ?? t("home.suggestFailed"));
      const suggested = data.suggestion;
      setSuggestions((current) => [suggested, ...current.filter((item) => item.title !== suggested.title)].slice(0, 3));
      applySuggestion(suggested);
    } catch (err) {
      setSuggestError(err instanceof Error ? err.message : t("home.suggestUnexpected"));
    } finally {
      setSuggesting(false);
    }
  }

  function confirm() {
    setGoalTouched(true);
    if (!targetIsValid) return;
    const effectiveHuntCount = huntEnabled && maxHuntWords > 0 ? Math.max(1, Math.min(maxHuntWords, huntCount)) : 0;
    const cleanTopic = topicText.trim();
    const baseDraft: ConversationStartDraft = cleanTopic
      ? selectedSuggestion && selectedSuggestion.title?.trim() === cleanTopic
        ? selectedSuggestion
        : { title: cleanTopic, mode: "custom_topic", source: "user_custom" }
      : { mode: "free_conversation", title: t("home.freeConversation") };

    void onConfirm({
      ...baseDraft,
      interactionMode: effectiveMode,
      targetUserMessageCount: parsedTarget,
      ...(effectiveHuntCount > 0 ? { huntWordCount: effectiveHuntCount } : {})
    });
  }

  const activeOptionsCount = (goalEnabled ? 1 : 0) + (huntEnabled && maxHuntWords > 0 ? 1 : 0);

  return (
    <div className="conversation-setup">
      <div className="setup-topic-block">
        <div className="top-row">
          <label className="field-label" htmlFor="chat-setup-topic" style={{ margin: 0 }}>
            {t("home.whichTopic")}
          </label>
          <button
            className={freeConversation ? "pill primary" : "pill"}
            disabled={busy}
            onClick={clearTopic}
            type="button"
          >
            {t("home.freeConversation")}
          </button>
        </div>

        <label className="topic-placeholder">
          <input
            aria-label={t("home.practiceTopic")}
            disabled={busy}
            id="chat-setup-topic"
            onChange={(event) => {
              setTopicText(event.target.value);
              if (selectedSuggestion && selectedSuggestion.title !== event.target.value) {
                setSelectedSuggestion(null);
              }
            }}
            placeholder={t("home.topicExample")}
            value={topicText}
          />
          <PenLine aria-hidden="true" size={18} />
        </label>

        <div className="setup-suggest-row">
          <button
            className="outline-button"
            disabled={busy || suggesting}
            onClick={() => void suggestTopicWithAi()}
            type="button"
          >
            {suggesting ? <SpiralSpinner label={t("home.thinkingTopic")} size={16} /> : <TalkitoIcon name="sparkles" size={18} />}
            {suggesting ? t("home.thinking") : t("home.suggestTopic")}
          </button>
        </div>

        {suggestions.length > 0 ? (
          <div className="setup-suggestion-chips" aria-label={t("home.suggestions")}>
            {suggestions.slice(0, 3).map((item, index) => {
              const isSelected = topicText.trim() === item.title.trim();
              return (
                <button
                  aria-pressed={isSelected}
                  className={isSelected ? "setup-chip selected" : "setup-chip"}
                  disabled={busy}
                  key={`${item.id ?? item.title}-${index}`}
                  onClick={() => (isSelected ? clearTopic() : applySuggestion(item))}
                  type="button"
                >
                  <span className="setup-chip-title">{item.title}</span>
                  {item.badge ? <span className="setup-chip-badge">{item.badge}</span> : null}
                </button>
              );
            })}
          </div>
        ) : null}

        {suggestError ? <div className="inline-error" role="alert">{suggestError}</div> : null}
      </div>

      <div>
        <div className="field-label">{t("wu.setup.how")}</div>
        {freeConversation ? <p className="row-meta">{t("wu.setup.freeMode")}</p> : null}
        <div className="interaction-choice-grid">
          {MODES.map((mode, index) => {
            const selected = effectiveMode === mode;
            const disabled = freeConversation && mode === "simulation";
            return (
              <button
                aria-checked={selected}
                className={`interaction-choice${selected ? " selected" : ""}`}
                disabled={disabled || busy}
                key={mode}
                onClick={() => selectMode(mode)}
                onKeyDown={(event) => handleModeKeyDown(event, index)}
                role="radio"
                tabIndex={selected ? 0 : -1}
                type="button"
              >
                {mode === "conversation" ? <TalkitoIcon name="listening-bubble" size={24} /> : <TalkitoIcon name="users" size={24} />}
                <span className="interaction-choice-title">{mode === "conversation" ? t("wu.setup.conversation") : t("chat.roleplay")}</span>
                <span className="interaction-choice-help">
                  {mode === "conversation"
                    ? t("chat.conversationModeDescription")
                    : t("chat.roleplayModeDescription")}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="setup-advanced">
        <button
          aria-expanded={advancedOpen}
          className="setup-advanced-toggle"
          disabled={busy}
          onClick={() => setAdvancedOpen((open) => !open)}
          type="button"
        >
          <span>
            Personalizar prática{activeOptionsCount > 0 ? ` (${activeOptionsCount})` : ""}
          </span>
          <ChevronDown
            aria-hidden="true"
            size={18}
            style={{ transform: advancedOpen ? "rotate(180deg)" : "none", transition: "transform 160ms ease" }}
          />
        </button>

        {advancedOpen ? (
          <div className="setup-advanced-body">
            <label className="goal-setting">
              <input
                checked={goalEnabled}
                disabled={busy}
                onChange={(event) => {
                  setGoalEnabled(event.target.checked);
                  setGoalTouched(false);
                }}
                type="checkbox"
              />
              <span>
                <TalkitoIcon name="target" size={20} />
                {t("wu.setup.goal")}
              </span>
            </label>

            {goalEnabled ? (
              <div className="goal-input-row">
                <label className="field-label" htmlFor="conversation-goal">{t("wu.setup.howMany")}</label>
                <input
                  aria-invalid={showGoalError}
                  className="field-input"
                  disabled={busy}
                  id="conversation-goal"
                  max={50}
                  min={1}
                  onChange={(event) => {
                    setGoalInput(event.target.value);
                    setGoalTouched(false);
                  }}
                  onBlur={() => setGoalTouched(true)}
                  placeholder={t("wu.setup.range")}
                  step={1}
                  type="number"
                  value={goalInput}
                />
              </div>
            ) : null}
            {showGoalError ? <div className="inline-error" role="alert">{t("wu.setup.invalid")}</div> : null}

            {maxHuntWords > 0 ? (
              <>
                <label className="goal-setting">
                  <input
                    checked={huntEnabled}
                    disabled={busy}
                    onChange={(event) => setHuntEnabled(event.target.checked)}
                    type="checkbox"
                  />
                  <span>
                    <TalkitoIcon name="book-open" size={20} />
                    Praticar palavras do meu banco ({availablePracticeWords} disponíveis)
                  </span>
                </label>
                {huntEnabled ? (
                  <div className="goal-input-row">
                    <label className="field-label" htmlFor="conversation-hunt-count">Quantas palavras tentar usar?</label>
                    <div className="level-pills" id="conversation-hunt-count">
                      {Array.from({ length: maxHuntWords }, (_, index) => index + 1).map((value) => (
                        <button
                          aria-pressed={huntCount === value}
                          className={huntCount === value ? "pill primary" : "pill"}
                          disabled={busy}
                          key={value}
                          onClick={() => setHuntCount(value)}
                          type="button"
                        >
                          {value} {value === 1 ? "palavra" : "palavras"}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="modal-actions">
        {onCancel ? (
          <button className="outline-button" disabled={busy} onClick={onCancel} type="button">
            {t("common.cancel")}
          </button>
        ) : null}
        <button
          className={onCancel ? "green-button" : "green-button full-button"}
          disabled={busy || (goalEnabled && !targetIsValid)}
          onClick={confirm}
          type="button"
        >
          {busy ? <SpiralSpinner label={t("wu.setup.preparing")} size={16} /> : <TalkitoIcon name="listening-bubble" size={20} />}
          {busy ? t("wu.setup.preparing") : t("wu.setup.start")}
        </button>
      </div>
    </div>
  );
}
