import { describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
vi.mock('@/lib/supabase/middleware', () => ({ updateSession: vi.fn(async (request: NextRequest) => NextResponse.next({ request })) }));
import { middleware } from '@/middleware';
describe('web learning contract during client navigation', () => {
  it('marks a page refresh without Flight headers visible to server components', async () => {
    const request = new NextRequest('https://example.test/perfil', { headers: { accept: '*/*' } });
    await middleware(request);
    expect(request.headers.get('X-Talkito-Learning-Contract')).toBe('2');
  });
  it('keeps legacy API requests without an implicit new contract', async () => {
    const request = new NextRequest('https://example.test/api/progress');
    await middleware(request);
    expect(request.headers.get('X-Talkito-Learning-Contract')).toBeNull();
  });
});
