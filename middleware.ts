import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  // Next.js strips Flight headers before exposing headers() to server pages.
  // Every page is this v2 web client; API callers still declare their contract.
  if (!request.nextUrl.pathname.startsWith('/api/')) {
    request.headers.set('X-Talkito-Learning-Contract', '2');
  }
  const response = await updateSession(request);
  const isAudioRoute = request.method === "GET" && /^\/api\/voice\/[a-f0-9]{64}$/.test(request.nextUrl.pathname);
  if (request.nextUrl.pathname.startsWith("/api/") && !isAudioRoute) {
    response.headers.set("Cache-Control", "no-store, max-age=0");
  }
  if (process.env.APP_ENV === "qa") response.headers.set("X-AI-Fluency-Environment", "qa");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"]
};
