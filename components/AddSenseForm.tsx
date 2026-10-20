"use client";
import { useLearningFetch, useUiLanguage } from "./LanguageProvider";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useRef, useState } from "react";
import { Loader2, Plus } from "lucide-react";

type AddSenseFormProps = {
  wordId: string;
};

export function AddSenseForm({ wordId }: AddSenseFormProps) {
  const { t, nativeLanguageCode } = useUiLanguage();
  const fetch = useLearningFetch();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [translation, setTranslation] = useState("");
  const [partOfSpeech, setPartOfSpeech] = useState("");
  const [exampleSentence, setExampleSentence] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const translationRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) translationRef.current?.focus();
  }, [open]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !translation.trim()) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/words/${wordId}/senses`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          translation: translation.trim(),
          partOfSpeech: partOfSpeech.trim() || undefined,
          exampleSentence: exampleSentence.trim() || undefined
        })
      });
      const data = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !data.ok) throw new Error(data.error ?? t('wu.senses.saveFailed'));
      setTranslation("");
      setPartOfSpeech("");
      setExampleSentence("");
      setOpen(false);
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t('wu.senses.saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button className="outline-button full-button" onClick={() => setOpen(true)} type="button">
        <Plus aria-hidden="true" size={18} /> {t('wu.senses.add')}
      </button>
    );
  }

  return (
    <form className="add-sense-form" onSubmit={submit}>
      <div>
        <label className="field-label" htmlFor="add-sense-translation">{t('wu.senses.newInNative', { language: t(`language.${nativeLanguageCode}`) })}</label>
        <input
          autoComplete="off"
          className="field-input"
          id="add-sense-translation"
          maxLength={200}
          onChange={(event) => setTranslation(event.target.value)}
          placeholder={t('wu.senses.exampleNative')}
          ref={translationRef}
          required
          value={translation}
        />
      </div>
      <div>
        <label className="field-label" htmlFor="add-sense-pos">{t('wu.senses.partOfSpeech')}</label>
        <input
          autoComplete="off"
          className="field-input"
          id="add-sense-pos"
          maxLength={60}
          onChange={(event) => setPartOfSpeech(event.target.value)}
          placeholder={t('wu.senses.examplePos')}
          value={partOfSpeech}
        />
      </div>
      <div>
        <label className="field-label" htmlFor="add-sense-example">{t('wu.senses.exampleSentence')}</label>
        <input
          autoComplete="off"
          className="field-input"
          id="add-sense-example"
          maxLength={300}
          onChange={(event) => setExampleSentence(event.target.value)}
          placeholder={t('wu.senses.examplePhrase')}
          value={exampleSentence}
        />
      </div>
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      <div className="modal-actions">
        <button className="outline-button" disabled={busy} onClick={() => { setOpen(false); setError(""); }} type="button">{t('common.cancel')}</button>
        <button className="green-button" disabled={busy || !translation.trim()} type="submit">
          {busy ? <Loader2 aria-hidden="true" className="animate-spin" size={18} /> : <Plus aria-hidden="true" size={18} />} {t('wu.senses.save')}
        </button>
      </div>
    </form>
  );
}
