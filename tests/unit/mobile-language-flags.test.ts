import { existsSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { languageFlagFor } from '../../mobile/src/components/language-flags';
import { onboardingLanguages } from '../../mobile/src/features/onboarding/form';

describe('mobile language flags', () => {
  it('uses a matching illustrated PNG for every selectable language', async () => {
    const component = readFileSync('mobile/src/components/LanguageFlag.tsx', 'utf8');
    for (const language of onboardingLanguages) {
      const flag = languageFlagFor(language.code);
      expect(flag?.country, language.title).toBeTruthy();
      expect(flag?.asset, language.title).toBe(language.code.toLowerCase());
      const path = `mobile/assets/icons/talkito/language-flags-v1/${flag?.asset}.png`;
      expect(existsSync(path), language.title).toBe(true);
      expect(component, language.title).toContain(`language-flags-v1/${flag?.asset}.png`);
      const metadata = await sharp(path).metadata();
      expect(metadata.width, language.title).toBe(512);
      expect(metadata.height, language.title).toBe(512);
      expect(metadata.hasAlpha, language.title).toBe(true);
    }
    expect(component).not.toContain('SvgXml');
  });

  it('accepts saved lowercase language codes', () => {
    expect(languageFlagFor('en')?.country).toBe('Estados Unidos');
    expect(languageFlagFor('hi')?.country).toBe('Índia');
    expect(languageFlagFor('xx')).toBeNull();
  });

  it('shows flags in the icon gallery and beside saved languages in the profile', () => {
    const gallery = readFileSync('mobile/src/features/probe/VisualFoundationGallery.tsx', 'utf8');
    const profile = readFileSync('mobile/src/features/profile/ProfileScreen.tsx', 'utf8');
    expect(gallery).toContain('onboardingLanguages.map');
    expect(gallery).toContain('<LanguageFlag code={language.code}');
    expect(gallery).toContain('<IconCell name="volume" />');
    expect(profile).toContain('languageCode={language.languageCode}');
    expect(profile).toContain('<LanguageFlag code={languageCode}');
  });
});
