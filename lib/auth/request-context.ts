export type RequestAuthentication =
  | { kind: "cookie" }
  | { kind: "bearer"; token: string }
  | { kind: "invalid" };

const BEARER_PATTERN = /^Bearer ([^\s]+)$/i;

export function parseRequestAuthentication(authorization: string | null): RequestAuthentication {
  if (authorization === null) return { kind: "cookie" };
  const match = BEARER_PATTERN.exec(authorization);
  if (!match) return { kind: "invalid" };
  return { kind: "bearer", token: match[1] };
}
