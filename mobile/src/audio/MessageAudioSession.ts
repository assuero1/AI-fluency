import type { SegmentedSpeechPlayer } from './SegmentedSpeechPlayer';

/** Owns voice controllers independently of recycled message cells. */
export class MessageAudioSession {
  private entries = new Map<string, { player: SegmentedSpeechPlayer; bindings: number }>();
  constructor(private readonly limit = 18, readonly sessionId = 'standalone') {}

  get(identity: string, create: () => SegmentedSpeechPlayer) {
    const existing = this.entries.get(identity);
    if (existing) return existing.player;
    this.trim();
    const player = create();
    this.entries.set(identity, { player, bindings: 0 });
    return player;
  }

  bind(identity: string) {
    const entry = this.entries.get(identity);
    if (entry) { entry.bindings += 1; entry.player.mount(); }
    return () => {
      if (entry) entry.bindings = Math.max(0, entry.bindings - 1);
      this.trim();
    };
  }

  async dispose() {
    const entries = [...this.entries.values()];
    this.entries.clear();
    await Promise.all(entries.map(({ player }) => player.dispose()));
  }

  private trim() {
    for (const [id, entry] of this.entries) {
      if (this.entries.size < this.limit) break;
      if (entry.bindings || ['playing', 'loading', 'buffering'].includes(entry.player.getSnapshot().status)) continue;
      this.entries.delete(id);
      void entry.player.dispose();
    }
  }
}
