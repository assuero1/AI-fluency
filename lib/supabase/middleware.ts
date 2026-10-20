import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit, matchApiRateLimitRule } from "@/lib/api/rate-limit";
import { parseRequestAuthentication } from "@/lib/auth/request-context";

const PUBLIC_PAGES = ["/login", "/auth/callback", "/reset-password", "/offline", "/privacidade", "/excluir-conta"];
const PUBLIC_FILES = ["/sw.js", "/icon.svg", "/icon-192.png", "/icon-512.png", "/icon-maskable-192.png", "/icon-maskable-512.png", "/apple-touch-icon.png", "/mascot.png", "/logo-talkito.png", "/manifest.webmanifest"];

export function isPublicPath(pathname: string) {
  return PUBLIC_FILES.includes(pathname) || PUBLIC_PAGES.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export async function updateSession(request: NextRequest) {
  const url = process.env.SUPABASE_URL?.trim();
  const anonKey = process.env.SUPABASE_ANON_KEY?.trim();
  let response = NextResponse.next({ request });

  // Fail-closed: sem config do Supabase nenhuma rota protegida passa —
  // páginas redirecionam para /login e APIs recebem 401 com a causa.
  if (!url || !anonKey) {
    const { pathname } = request.nextUrl;
    if (isPublicPath(pathname)) return response;
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { ok: false, error: "Supabase não configurado. Defina SUPABASE_URL e SUPABASE_ANON_KEY." },
        { status: 401 }
      );
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    return NextResponse.redirect(loginUrl);
  }

  const authentication = parseRequestAuthentication(request.headers.get("authorization"));
  const { pathname } = request.nextUrl;
  if (authentication.kind === "invalid") {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ ok: false, error: "Autorização inválida." }, { status: 401 });
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    return NextResponse.redirect(loginUrl);
  }

  const supabase = authentication.kind === "bearer"
    ? createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { headers: { Authorization: `Bearer ${authentication.token}` } }
      })
    : createServerClient(url, anonKey, {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
            response = NextResponse.next({ request });
            cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
          }
        }
      });

  const {
    data: { user }
  } = authentication.kind === "bearer"
    ? await supabase.auth.getUser(authentication.token)
    : await supabase.auth.getUser();

  if (!user && !isPublicPath(pathname)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ ok: false, error: "Não autenticado." }, { status: 401 });
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    return NextResponse.redirect(loginUrl);
  }
  if (user && pathname === "/login") {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    return NextResponse.redirect(homeUrl);
  }

  // Freio de custo para as rotas caras (TTS/LLM): 429 antes de qualquer
  // handler rodar. Rodo depois da verificação de auth, então a chave é o id
  // do usuário já validado — clientes não autenticados já levaram 401 acima.
  if (user && pathname.startsWith("/api/")) {
    const rule = matchApiRateLimitRule(pathname, request.method);
    if (rule) {
      const verdict = checkRateLimit(`${user.id}:${rule.name}`, rule.limitPerMinute);
      if (!verdict.allowed) {
        const limited = NextResponse.json(
          { ok: false, error: "Muitas solicitações em pouco tempo. Aguarde alguns segundos e tente novamente." },
          { status: 429 }
        );
        limited.headers.set("Retry-After", String(verdict.retryAfterSeconds));
        limited.headers.set("Cache-Control", "no-store, max-age=0");
        return limited;
      }
    }
  }

  return response;
}
