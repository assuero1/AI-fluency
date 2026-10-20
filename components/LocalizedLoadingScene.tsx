"use client";
import type { ComponentProps } from 'react';
import type { UiMessageKey } from '@talkito/contracts';
import { useUiLanguage } from './LanguageProvider';
import { LoadingScene } from './LoadingScene';

export function LocalizedLoadingScene({ message, ...props }: Omit<ComponentProps<typeof LoadingScene>, 'title'> & { message: UiMessageKey }) {
  const { t } = useUiLanguage();
  return <LoadingScene {...props} title={t(message)} />;
}
