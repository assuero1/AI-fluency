"use client";
import { useUiLanguage } from './LanguageProvider';

export function SkipLink() {
  const { t } = useUiLanguage();
  return <a className="skip-link" href="#main-content">{t('wu.misc.skip')}</a>;
}
