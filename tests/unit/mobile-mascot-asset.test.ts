import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

const mascotComponent = readFileSync('mobile/src/components/Mascot.tsx', 'utf8');
const consumers = [
  'mobile/src/components/LoadingArtwork.tsx',
  'mobile/src/features/auth/AuthScreen.tsx',
  'mobile/src/features/auth/ResetPasswordScreen.tsx',
  'mobile/src/features/home/HomeScreen.tsx',
];

describe('approved Talkito mascot artwork', () => {
  it('uses the approved transparent illustration in every in-app mascot placement', async () => {
    expect(mascotComponent).toContain("require('../../assets/images/mascot-illustrated-v4.png')");
    expect(mascotComponent).not.toContain("require('../../assets/images/mascot.png')");
    for (const file of consumers) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).toContain('mascotArtwork');
      expect(source, file).not.toMatch(/require\([^)]*(?:loading-)?mascot\.png/);
    }

    const image = await sharp('mobile/assets/images/mascot-illustrated-v4.png').metadata();
    expect(image.format).toBe('png');
    expect(image.hasAlpha).toBe(true);
    expect(image.width).toBe(image.height);
  });
});
