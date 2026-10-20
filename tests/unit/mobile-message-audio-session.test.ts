import { describe, expect, it, vi } from 'vitest';
import { MessageAudioSession } from '../../mobile/src/audio/MessageAudioSession';
import type { SegmentedSpeechPlayer } from '../../mobile/src/audio/SegmentedSpeechPlayer';
const player = (status = 'idle') => ({ getSnapshot: () => ({ status }), mount: vi.fn(), dispose: vi.fn().mockResolvedValue(undefined) }) as unknown as SegmentedSpeechPlayer;
describe('message voice lifetime', () => {
  it('keeps a playing voice when its cell scrolls offscreen', async () => {
    const session = new MessageAudioSession(2); const voice = player('playing');
    session.get('one', () => voice); session.bind('one')();
    session.get('two', () => player()); session.get('three', () => player());
    expect(voice.dispose).not.toHaveBeenCalled();
    expect(session.get('one', () => { throw new Error('must reuse'); })).toBe(voice);
    await session.dispose(); expect(voice.dispose).toHaveBeenCalledOnce();
  });
  it('evicts idle controllers but protects mounted cells', async () => {
    const session = new MessageAudioSession(2); const first = player(); const second = player();
    session.get('one', () => first); const release = session.bind('one');
    session.get('two', () => second); session.get('three', () => player());
    expect(first.dispose).not.toHaveBeenCalled(); expect(second.dispose).toHaveBeenCalledOnce();
    release(); await session.dispose(); expect(first.dispose).toHaveBeenCalledOnce();
  });
});
