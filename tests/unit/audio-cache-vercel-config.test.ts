import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getKokoroConfig } from '@/lib/kokoro/config';
import { getDeepInfraChatterboxConfig } from '@/lib/tts/deepinfra/config';
import { getDeepInfraKokoroConfig } from '@/lib/tts/deepinfra-kokoro/config';

beforeEach(() => vi.stubEnv('AUDIO_CACHE_DIR', undefined));
afterEach(() => vi.unstubAllEnvs());

for (const [provider, config] of [
  ['kokoro', getKokoroConfig],
  ['deepinfra-chatterbox', getDeepInfraChatterboxConfig],
  ['deepinfra-kokoro', getDeepInfraKokoroConfig],
] as const) {
  describe(`${provider} cache location`, () => {
    it('defaults to the writable temporary directory on Vercel, outside the deployed application', () => {
      vi.stubEnv('VERCEL', '1');
      const directory = config().cacheDir;
      expect(isAbsolute(directory)).toBe(true);
      expect(directory).toBe(join(tmpdir(), '.audio-cache'));
      expect(relative(tmpdir(), directory)).toBe('.audio-cache');
    });

    it.each([undefined, '0'])('preserves the local default when VERCEL=%s', (value) => {
      vi.stubEnv('VERCEL', value);
      expect(config().cacheDir).toBe('.audio-cache');
    });

    it.each(['./explicit-cache', '/tmp/explicit-cache'])('keeps an explicit override %s in Vercel', (directory) => {
      vi.stubEnv('VERCEL', '1');
      vi.stubEnv('AUDIO_CACHE_DIR', directory);
      expect(config().cacheDir).toBe(directory);
    });
  });
}
