import { TTSRequestError } from "@/lib/tts/types";

/** OpenRouter PCM is signed 16-bit little-endian; wrap it without transcoding. */
export function pcmToWav(pcm: Buffer, contentType: string) {
  const rate = Number(contentType.match(/(?:^|;)\s*rate=(\d+)/i)?.[1] ?? 24000);
  const channels = Number(contentType.match(/(?:^|;)\s*channels=(\d+)/i)?.[1] ?? 1);
  const blockAlign = channels * 2;
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000 || ![1, 2].includes(channels)
    || !pcm.length || pcm.length % blockAlign !== 0) {
    throw new TTSRequestError("OpenRouter TTS returned invalid PCM audio.", 502);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22); header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * blockAlign, 28); header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34); header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
