"use client";
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { nativeLanguages, type NativeLanguageCode } from '@talkito/contracts';
import { stopActiveVoice } from "./voice-shared";
import { useLearningFetch, useUiLanguage } from './LanguageProvider';

type ConfirmedLanguage = { nativeLanguageCode: NativeLanguageCode; languageSettingsVersion: number };
export function NativeLanguagePreferences({ available }: { available: NativeLanguageCode[] }) {
  const { t, nativeLanguageCode, languageSettingsVersion } = useUiLanguage();
  const fetch = useLearningFetch();
  const router = useRouter();
  const [draft, setDraft] = useState(nativeLanguageCode);
  const [committed, setCommitted] = useState<ConfirmedLanguage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDraft(committed?.nativeLanguageCode ?? nativeLanguageCode);
    if (committed?.nativeLanguageCode === nativeLanguageCode && committed.languageSettingsVersion === languageSettingsVersion) setCommitted(null);
  }, [nativeLanguageCode, languageSettingsVersion, committed]);
  async function confirm(saved: ConfirmedLanguage) {
    const response = await fetch('/api/profile');
    const data = await response.json() as { profile?: { user: ConfirmedLanguage } };
    if (!response.ok || data.profile?.user.nativeLanguageCode !== saved.nativeLanguageCode || data.profile.user.languageSettingsVersion !== saved.languageSettingsVersion) throw new Error(t('profile.savedPending'));
    router.refresh();
  }
  async function save() {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      if (committed) { await confirm(committed); return; }
      stopActiveVoice();
      const response = await fetch('/api/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nativeLanguageCode: draft, expectedLanguageSettingsVersion: languageSettingsVersion }) });
      const data = await response.json() as ConfirmedLanguage & { code?: string; error?: string };
      if (!response.ok) {
        if (data.code === 'language_settings_conflict') { setDraft(nativeLanguageCode); router.refresh(); throw new Error(t('profile.languageConflict')); }
        throw new Error(t('profile.nativeLanguageFailed'));
      }
      setCommitted(data);
      await confirm(data);
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('profile.nativeLanguageFailed')); }
    finally { setBusy(false); }
  }
  return <section className="section"><h2 className="section-title">{t('profile.nativeLanguage')}</h2><div className="choice-list" role="group" aria-label={t('profile.nativeLanguage')}>{nativeLanguages.map(option => <button key={option.code} type="button" className={draft === option.code ? 'choice-card active' : 'choice-card'} aria-pressed={draft === option.code} disabled={busy || Boolean(committed) || !available.includes(option.code)} onClick={() => setDraft(option.code)}>{option.name}</button>)}</div><p className="subtitle">{t('profile.languagePreservesProgress')}</p>{error ? <p role="alert" className="inline-error">{error}</p> : null}<button type="button" className="green-button" disabled={busy || (!committed && draft === nativeLanguageCode) || Boolean(committed && !error)} onClick={() => void save()}>{busy || (committed && !error) ? t('profile.confirmingBusy') : committed ? t('profile.confirmAgain') : t('common.save')}</button></section>;
}
