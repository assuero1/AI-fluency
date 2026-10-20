"use client";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";
import { translateUi, type InterfaceLocale } from '@talkito/contracts';

import { BookOpen, Check } from "lucide-react";
import { SpiralSpinner } from "./SpiralSpinner";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { VocabularyCandidateGroup } from "@/lib/learning/vocabulary-selection";
import { Pill } from "./Pill";

export function VocabularyPicker({ conversationId }: {
  conversationId: string;
}) {
  const fetch = useLearningFetch();
  const { t, locale } = useUiLanguage();
  const router = useRouter();
  const [candidateGroups, setCandidateGroups] = useState<VocabularyCandidateGroup[] | null>(null);
  const groupsById = useMemo(() => new Map((candidateGroups ?? []).map((group) => [group.id, group])), [candidateGroups]);
  const [selected, setSelected] = useState(() => new Set<string>());
  const [savedWords, setSavedWords] = useState<{ wordId: string; displayText: string; translation: string; candidateIds: string[] }[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function loadGroups() {
      try {
        const response = await fetch(`/api/conversations/${conversationId}/vocabulary/candidates`, { cache: "no-store" });
        const data = await response.json() as { ok?: boolean; error?: string; groups?: VocabularyCandidateGroup[] };
        if (!response.ok || !data.ok || !data.groups) throw new Error(data.error ?? t('wu.vocab.analyzeFailed'));
        if (!cancelled) setCandidateGroups(data.groups);
      } catch (error) {
        if (!cancelled) {
          setCandidateGroups([]);
          setMessage(error instanceof Error ? error.message : t('wu.vocab.analyzeFailed'));
        }
      }
    }
    void loadGroups();
    return () => { cancelled = true; };
  }, [conversationId, fetch, t]);

  function toggle(id: string) {
    if (saving || !groupsById.get(id)?.eligible) return;
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save() {
    if (saving || selected.size === 0) return;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(`/api/conversations/${conversationId}/vocabulary`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidateIds: [...selected].flatMap((id) => groupsById.get(id)?.candidateIds ?? []) })
      });
      const data = await response.json() as { ok?: boolean; error?: string; savedCount?: number; newWordCount?: number; updatedWordCount?: number; rejectedCount?: number; savedWords?: { wordId: string; displayText: string; translation: string; candidateIds: string[] }[] };
      if (!response.ok || !data.ok) throw new Error(data.error ?? t('wu.vocab.saveFailed'));
      setMessage(formatVocabularySaveResult(data, locale));
      const confirmed = data.savedWords ?? [];
      const confirmedIds = new Set(confirmed.flatMap(word => word.candidateIds));
      const confirmedGroups = new Set((candidateGroups ?? []).filter(group => group.candidateIds.every(id => confirmedIds.has(id))).map(group => group.id));
      setSavedWords(current => {
        const merged = new Map(current.map(word => [JSON.stringify([word.wordId, word.translation]), word]));
        for (const word of confirmed) {
          const key = JSON.stringify([word.wordId, word.translation]);
          const previous = merged.get(key);
          merged.set(key, { ...word, candidateIds: [...new Set([...(previous?.candidateIds ?? []), ...word.candidateIds])] });
        }
        return [...merged.values()];
      });
      setCandidateGroups(current => current?.filter(group => !confirmedGroups.has(group.id)) ?? []);
      setSelected(current => new Set([...current].filter(id => !confirmedGroups.has(id))));
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('wu.vocab.saveFailed'));
    } finally { setSaving(false); }
  }

  return <section className="section vocabulary-picker">
    <h2 className="section-title">{t('wu.vocab.title')}</h2>
    <p className="row-meta">{t('wu.vocab.hint')}</p>
    {candidateGroups === null ? (
      <div className="empty-state">
        <SpiralSpinner label={t('wu.vocab.analyzing')} size={24} />
        <p className="row-meta">{t('wu.vocab.analyzing')}</p>
      </div>
    ) : null}
    {candidateGroups?.length === 0 && !message ? <div className="empty-state">{t('wu.vocab.empty')}</div> : null}
    {(() => {
      const items = candidateGroups ?? [];
      if (candidateGroups === null || items.length === 0) return null;
      const eligibleItems = items.filter((item) => item.eligible);
      const allSelected = eligibleItems.length > 0 && eligibleItems.every((item) => selected.has(item.id));
      return <div className="vocabulary-group">
        <div className="top-row"><h3 className="row-title">{t('wu.vocab.used')}</h3>
          <button className="text-button" disabled={saving} type="button" onClick={() => setSelected((current) => {
            const next = new Set(current); eligibleItems.forEach((item) => allSelected ? next.delete(item.id) : next.add(item.id)); return next;
          })}>{allSelected ? t('wu.vocab.unselectAll') : t('wu.vocab.selectAll')}</button>
        </div>
        <div className="vocabulary-options">
          {items.map((item) => <label className={selected.has(item.id) ? "vocabulary-option selected" : "vocabulary-option"} key={item.id}>
            <input checked={selected.has(item.id)} disabled={saving || !item.eligible} onChange={() => toggle(item.id)} type="checkbox" />
            <span>
              {item.displayText}{item.occurrenceCount > 1 ? ` (${item.occurrenceCount}×)` : ""}
              {item.kind === 'new_sense_of_existing' ? <>{" "}<Pill tone="info">{t('wu.vocab.newSense')}</Pill></> : null}
              <small>{formatRelatedForms(item, locale)}{getCandidateStatus(item, locale)}</small>
              {item.kind === 'new_sense_of_existing' && item.existingTranslation ? <small>{t('wu.vocab.alreadyKnown', { translation: item.existingTranslation })}</small> : null}
            </span>{selected.has(item.id) ? <Check aria-hidden="true" size={16} /> : null}
          </label>)}
        </div>
      </div>;
    })()}
    <button className="green-button full-button" disabled={candidateGroups === null || saving || selected.size === 0} onClick={save} type="button">
      {saving ? <SpiralSpinner label={t('wu.vocab.saving')} size={20} /> : <BookOpen aria-hidden="true" size={20} />}
      {saving ? t('wu.vocab.saving') : t('wu.vocab.saveSelected', { count: selected.size })}
    </button>
    {savedWords.length ? <div aria-live="polite"><h3 className="row-title">{t('ml.summary.savedFromConversation')}</h3>{savedWords.map(word => <p className="row-meta" key={JSON.stringify([word.wordId, word.translation])}><Check aria-hidden="true" size={16} /> {word.displayText} · {word.translation}</p>)}</div> : null}
    {message ? <p className="row-meta" aria-live="polite">{message}</p> : null}
  </section>;
}

function formatRelatedForms(group: VocabularyCandidateGroup, locale: InterfaceLocale) {
  const distinctForms = group.forms.filter((form) => form.toLocaleLowerCase() !== group.lemma);
  return distinctForms.length ? translateUi(locale, 'wu.vocab.forms', { forms: distinctForms.join(', ') }) : '';
}

function getCandidateStatus(candidate: VocabularyCandidateGroup, locale: InterfaceLocale) {
  if (!candidate.eligible) return translateUi(locale, 'wu.vocab.correctedNotSaved');
  if (candidate.incorrectOccurrenceCount > 0) return `${translateUi(locale, 'wu.vocab.correctUses', { count: candidate.correctOccurrenceCount })}; ${translateUi(locale, 'wu.vocab.correctedIgnored')}`;
  return translateUi(locale, 'wu.vocab.newUse');
}

export function formatVocabularySaveResult(result: {
  savedCount?: number;
  newWordCount?: number;
  updatedWordCount?: number;
  rejectedCount?: number;
}, locale: InterfaceLocale = 'pt-BR') {
  const saved = result.savedCount ?? 0;
  if (saved === 0) return result.rejectedCount ? translateUi(locale, 'wu.vocab.noneSaved') : translateUi(locale, 'wu.vocab.noChange');
  const parts = [
    result.newWordCount ? translateUi(locale, 'wu.vocab.newCount', { count: result.newWordCount }) : "",
    result.updatedWordCount ? translateUi(locale, 'wu.vocab.updatedCount', { count: result.updatedWordCount }) : "",
    translateUi(locale, 'wu.vocab.savedUses', { count: saved }),
    result.rejectedCount ? translateUi(locale, 'wu.vocab.ignoredUses', { count: result.rejectedCount }) : ""
  ].filter(Boolean);
  return parts.join(" · ");
}
