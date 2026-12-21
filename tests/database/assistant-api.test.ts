import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
import handler from '../../api/assistant.js';

function response() {
  const result = {
    code: 0,
    headers: {} as Record<string, string>,
    body: {} as Record<string, unknown>,
    setHeader(name: string, value: string) {
      this.headers[name] = value;
      return this;
    },
    status(code: number) {
      this.code = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      this.body = body;
      return this;
    },
  };
  return result;
}
function request(overrides: Record<string, unknown> = {}) {
  return {
    method: 'POST',
    headers: { authorization: 'Bearer valid-user-token' },
    body: { question: 'Brainstorm a sky city.', context: 'Title: The private city', consent: true },
    ...overrides,
  };
}

describe('AI server endpoint', () => {
  beforeEach(() => {
    vi.stubEnv('OPENAI_API_KEY', 'server-only-key');
    vi.stubEnv('OPENAI_MODEL', 'gpt-4o-mini');
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_example');
    mocks.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'user-id' } }, error: null });
    mocks.rpc.mockReset().mockResolvedValue({ data: { remaining: 9 }, error: null });
    mocks.createClient.mockReset().mockReturnValue({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'A city held aloft by old promises.' } }] }),
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('rejects requests without authentication, explicit consent, and bounded inputs', async () => {
    let res = response();
    await handler(request({ method: 'GET' }), res);
    expect(res.code).toBe(405);
    res = response();
    await handler(request({ headers: {} }), res);
    expect(res.code).toBe(401);
    for (const body of [
      { question: 'hello', context: '', consent: false },
      { question: 'hello', context: '', consent: true, wholeArchive: 'should not be accepted' },
      { question: 'x'.repeat(2001), context: '', consent: true },
      { question: 'hello', context: 'x'.repeat(6501), consent: true },
      { question: ' ', context: '', consent: true },
    ]) {
      res = response();
      await handler(request({ body }), res);
      expect(res.code).toBe(400);
    }
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not claim quota or contact a provider when the server is unconfigured', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    const res = response();
    await handler(request(), res);
    expect(res.code).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('verifies the session and server-enforced quota before contacting the provider', async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: 'invalid' } });
    let res = response();
    await handler(request(), res);
    expect(res.code).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'budget reached' } });
    res = response();
    await handler(request(), res);
    expect(res.code).toBe(429);
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0001', message: 'AI requests are paused by the administrator' },
    });
    res = response();
    await handler(request(), res);
    expect(res.code).toBe(503);
    expect(res.body.error).toMatch(/paused/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends only the explicitly submitted question and excerpt and returns a plain suggestion', async () => {
    const res = response();
    await handler(request(), res);
    expect(res.code).toBe(200);
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(res.body).toEqual({ answer: 'A city held aloft by old promises.', remaining: 9 });
    expect(mocks.getUser).toHaveBeenCalledWith('valid-user-token');
    expect(mocks.rpc).toHaveBeenCalledWith('mythos_claim_ai_request');
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    const payload = JSON.parse((options as RequestInit).body as string);
    expect(payload.model).toBe('gpt-4o-mini');
    expect(JSON.parse(payload.messages[1].content)).toEqual({
      question: 'Brainstorm a sky city.',
      context: 'Title: The private city',
    });
    expect(JSON.stringify(res.body)).not.toContain('server-only-key');
    expect(JSON.stringify(res.body)).not.toContain('valid-user-token');
  });

  it('does not relay provider errors or credentials', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      text: async () => 'secret provider detail',
    } as Response);
    const res = response();
    await handler(request(), res);
    expect(res.code).toBe(502);
    expect(JSON.stringify(res.body)).not.toMatch(/secret provider detail|server-only-key|valid-user-token/);
  });
});
