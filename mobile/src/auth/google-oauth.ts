// Expo Router and the browser session can receive the same single-use code.
export function createGoogleCodeExchange(exchange: (code: string, flowId?: string) => Promise<void>) {
  let last: { code: string; flowId?: string; result: Promise<void> } | null = null;
  return (code: string, flowId?: string) => {
    if (!code.trim()) return Promise.reject(new Error('Não foi possível validar o login com Google.'));
    if (last?.code === code && last.flowId === flowId) return last.result;
    const result = exchange(code, flowId);
    last = { code, flowId, result };
    return result;
  };
}

export function parseGoogleCallback(rawUrl: string, redirectUrl: string): string {
  const url = new URL(rawUrl);
  const expected = new URL(redirectUrl);
  if (url.protocol !== expected.protocol || url.host !== expected.host || url.pathname !== expected.pathname) {
    throw new Error('Retorno inválido do login com Google.');
  }
  if (url.searchParams.has('error')) throw new Error('O login com Google não foi autorizado. Tente novamente.');
  const code = url.searchParams.get('code');
  if (!code) throw new Error('Não foi possível validar o login com Google. Tente novamente.');
  return code;
}
