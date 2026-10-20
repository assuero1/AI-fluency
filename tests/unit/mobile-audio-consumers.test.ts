import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('mobile audio consumers', () => {
  it('does not report refused legacy playback as success', () => {
    const speech = read('mobile/src/api/speech.ts');
    const words = read('mobile/src/features/words/WordsScreen.tsx');
    const flashcards = read('mobile/src/features/flashcards/FlashcardsScreen.tsx');
    const probe = read('mobile/src/features/probe/VoiceProbe.tsx');
    expect(speech).toContain('}, ownerId, signal, 0, undefined, releasePriority);');
    expect(words).toMatch(/play: async \(accessToken\) =>[\s\S]*return playSynthesizedSpeech/);
    expect(flashcards).toMatch(/subscribeForOwner[\s\S]*const played = await playReviewSpeech[\s\S]*if \(!played\)/);
    expect(flashcards).not.toMatch(/if \(!played\)[\s\S]{0,200}setAudioReplayCount/);
    expect(probe).toMatch(/const played = await playSynthesizedSpeech[\s\S]*setNotice\(\s*played\s*\?/);
  });

  it('uses the illustrated speaker on idle audio actions', () => {
    for (const path of [
      'mobile/src/components/NativeMessageAudioPlayer.tsx',
      'mobile/src/features/words/WordPronunciationButton.tsx',
      'mobile/src/features/words/NewWordsPractice.tsx',
    ]) {
      expect(read(path), path).toMatch(/state\.status === 'ended' \? 'rotate-ccw' : 'volume'/);
    }
    expect(read('mobile/src/features/words/WordRow.tsx')).toContain('<TalkitoIcon name="volume"');
    expect(read('mobile/src/features/flashcards/FlashcardsScreen.tsx')).toContain('<TalkitoIcon name="volume"');
  });
});
