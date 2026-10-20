import { createContext, useEffect, useMemo, type ReactNode } from 'react';
import { MessageAudioSession } from './MessageAudioSession';

export const MessageAudioSessionContext = createContext<MessageAudioSession | null>(null);
export function MessageAudioSessionProvider({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const session = useMemo(() => new MessageAudioSession(18, sessionId), [sessionId]);
  useEffect(() => () => { void session.dispose(); }, [session]);
  return <MessageAudioSessionContext.Provider value={session}>{children}</MessageAudioSessionContext.Provider>;
}
