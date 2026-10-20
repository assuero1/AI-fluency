import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AUDIO_RATE, translateUi } from '@talkito/contracts';
import { SegmentedSpeechPlayer, type SegmentedAdapterState, type SegmentedAudioAdapter } from '../../mobile/src/audio/SegmentedSpeechPlayer';

import {
  initialWordDetailActions,
  senseLastUsedLabel,
  reduceWordDetailActions,
  saveWordSense,
  stopWordDetailAudio,
} from '../../mobile/src/features/words/word-detail-contract';
import { wordPronunciationLabel } from '../../mobile/src/features/words/word-pronunciation-contract';

describe('mobile word detail contract', () => {
  it('mantém salvar sentido, áudio e prática em estados independentes', () => {
    const saving = reduceWordDetailActions(initialWordDetailActions, { type: 'sense', pending: true });
    expect(saving).toEqual({ senseSaving: true, audioLoading: false, practiceBusy: false });
    const speaking = reduceWordDetailActions(saving, { type: 'audio', pending: true });
    expect(speaking).toEqual({ senseSaving: true, audioLoading: true, practiceBusy: false });
  });

  it('cancela síntese pendente e encerra somente o áudio da palavra ao sair', async () => {
    const stop = vi.fn(async () => undefined);
    await stopWordDetailAudio('word-detail:u:p:w1', { stop });
    expect(stop).toHaveBeenCalledWith('word-detail:u:p:w1');
  });

  it('salva um significado novo e atualiza detalhe e lista de palavras', async () => {
    const request = vi.fn(async () => ({ ok: true }));
    const refetch = vi.fn(async () => ({ data: { senses: ['novo'] } }));
    const invalidateWords = vi.fn(async () => undefined);

    await expect(saveWordSense('word/id', {
      translation: ' banco ',
      partOfSpeech: ' substantivo ',
      exampleSentence: ' El banco abre temprano. ',
    }, { request, refetch, invalidateWords })).resolves.toBe(true);

    expect(request).toHaveBeenCalledWith('/api/words/word%2Fid/senses', {
      method: 'POST',
      body: JSON.stringify({ translation: 'banco', partOfSpeech: 'substantivo', exampleSentence: 'El banco abre temprano.' }),
    });
    expect(refetch).toHaveBeenCalledOnce();
    expect(invalidateWords).toHaveBeenCalledOnce();
  });

  it('expõe labels de play, pause, resume, replay e erro do VoiceButton de W', () => {
    expect(wordPronunciationLabel('idle', 'Ouvir pronúncia')).toBe('Ouvir pronúncia');
    expect(wordPronunciationLabel('loading', 'Ouvir pronúncia')).toBe('Preparando áudio');
    expect(wordPronunciationLabel('playing', 'Ouvir pronúncia')).toBe('Pausar áudio');
    expect(wordPronunciationLabel('paused', 'Ouvir pronúncia')).toBe('Continuar áudio');
    expect(wordPronunciationLabel('ended', 'Ouvir pronúncia')).toBe('Reproduzir áudio novamente');
    expect(wordPronunciationLabel('error', 'Ouvir pronúncia')).toBe('Voz indisponível. Tentar novamente');
  });

  it('uses the approved segmented owner player without a second synthesis stack', () => {
    const source = readFileSync(new URL('../../mobile/src/features/words/WordPronunciationButton.tsx', import.meta.url), 'utf8');
    const screen = readFileSync(new URL('../../mobile/src/features/words/WordDetailScreen.tsx', import.meta.url), 'utf8');
    expect(source).toMatch(/SegmentedSpeechPlayer/);
    expect(source).toMatch(/createSegmentedAudioAdapter/);
    expect(source).toMatch(/requestCaptionedSpeech/);
    expect(screen).not.toMatch(/playSynthesizedSpeech|speechGenerationCoordinator|audioCoordinator/);
  });

  it('keeps W meaning count and recent-forgetting singular/plural vocabulary', () => {
    const screen = readFileSync(new URL('../../mobile/src/features/words/WordDetailScreen.tsx', import.meta.url), 'utf8');
    expect(screen).toContain("t('ml.detail.meaningCount'");
    expect(screen).toContain('senseStats(sense, locale)');
    expect(translateUi('pt-BR', 'ml.detail.meaningCount', { count: 1 })).toBe('1 significado');
    expect(translateUi('pt-BR', 'ml.detail.meaningCount', { count: 2 })).toBe('2 significados');
    expect(translateUi('pt-BR', 'ml.detail.stats.111', { uses: '1', streak: '1', lapses: '1' })).toBe('1 uso · 1 acerto seguido · 1 esquecimento recente');
    expect(translateUi('pt-BR', 'ml.detail.stats.000', { uses: '2', streak: '2', lapses: '2' })).toBe('2 usos · 2 acertos seguidos · 2 esquecimentos recentes');
  });

  it('plays, pauses, resumes, replays, reports error and stops the word owner', async () => {
    let listener: ((state: SegmentedAdapterState) => void) | undefined;
    const adapter: SegmentedAudioAdapter = {
      play: vi.fn(async () => true), pause: vi.fn(), resume: vi.fn(), stop: vi.fn(async () => undefined),
      seekTo: vi.fn(async () => undefined), setRate: vi.fn(),
      subscribeForOwner: vi.fn((_owner, next) => { listener = next; return () => undefined; }),
    };
    const request = vi.fn(async () => ({ audioUrl: '/word.mp3', words: [] as [] }));
    const player = new SegmentedSpeechPlayer({ text: 'Hola.', languageCode: 'es', ownerId: 'word-detail:u:p:w1', request, adapter });
    player.mount();
    await player.toggle();
    const playback = vi.mocked(adapter.play).mock.calls.at(-1)?.[1];
    listener?.({ status: 'playing', currentTime: .1, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: playback?.ownerId, playbackId: playback?.playbackId });
    expect(player.getSnapshot().status).toBe('playing');
    await player.toggle();
    expect(player.getSnapshot().status).toBe('paused');
    await player.toggle();
    expect(adapter.resume).toHaveBeenCalledWith('word-detail:u:p:w1');
    listener?.({ status: 'ended', currentTime: 1, duration: 1, rate: DEFAULT_AUDIO_RATE, ownerId: playback?.ownerId, playbackId: playback?.playbackId });
    await vi.waitFor(() => expect(player.getSnapshot().status).toBe('ended'));
    await player.toggle();
    expect(adapter.play).toHaveBeenCalledTimes(2);
    await player.stop();
    expect(adapter.stop).toHaveBeenCalledWith('word-detail:u:p:w1');

    const failed = new SegmentedSpeechPlayer({ text: 'Hola.', languageCode: 'es', ownerId: 'word-detail:u:p:w2', request: async () => { throw new Error('voz offline'); }, adapter });
    failed.mount();
    await failed.toggle();
    expect(failed.getSnapshot()).toMatchObject({ status: 'error', error: 'voz offline' });
    await Promise.all([player.dispose(), failed.dispose()]);
  });
});


it('omits absent or invalid sense dates instead of borrowing the word timestamp', () => {
  for (const value of [undefined, null, '', 'not-a-date']) expect(senseLastUsedLabel(value, 'pt-BR')).toBeNull();
});
it.each(['pt-BR', 'en', 'es'] as const)('formats the own sense usage date in %s', locale => {
  const first = senseLastUsedLabel('2026-09-15T10:00:00.000Z', locale);
  const second = senseLastUsedLabel('2026-10-16T15:00:00.000Z', locale);
  expect(first).toBeTruthy();
  expect(first).not.toEqual(second);
  expect(first).not.toContain('ml.detail.lastUsedAt');
});
it('explicitly requests opt-in sense dates and renders only the sense field', () => {
  const source = readFileSync(new URL('../../mobile/src/features/words/WordDetailScreen.tsx', import.meta.url), 'utf8');
  expect(source).toContain('?includeSenseUsageDates=1');
  expect(source).toContain('senseLastUsedLabel(sense.lastUsedAt, locale)');
  expect(source).not.toContain('data.word.lastUsedAt');
});
