export const AUDIO_REVISION = 'balão-4';
type Event = { at: number; event: string; detail?: Record<string, string | number | boolean | undefined> };
const events: Event[] = [];
export function tracePlayback(event: string, detail?: Event['detail']) {
  events.push({ at: Date.now(), event, detail });
  if (events.length > 80) events.shift();
  if (process.env.NODE_ENV !== 'production' || process.env.EXPO_PUBLIC_AUDIO_DIAGNOSTICS === '1') console.log(`[speech-trace] ${event}`, detail ? JSON.stringify(detail) : '');
}
export function playbackDiagnosticReport() { return JSON.stringify({ revision: AUDIO_REVISION, events }, null, 2); }
