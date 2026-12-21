import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
import handler from '../../api/assistant.js';
import { assistantInstruction } from '../../src/lib/assistant-instruction';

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
    body: {
      question: 'Brainstorm a sky city.',
      context: 'Title: The private city',
      consent: true,
      profile: 'gemini-primary',
    },
    ...overrides,
  };
}
const policy = {
  ai_enabled: true,
  account_limit: 10,
  global_limit: 100,
  providers: { gemini: true, openai: true, anthropic: true },
};

describe('multi-model AI server endpoint', () => {
  beforeEach(() => {
    vi.stubEnv('GEMINI_API_KEY', 'gemini-server-only-key');
    vi.stubEnv('GEMINI_MODEL', 'gemini-test-flash');
    vi.stubEnv('GEMINI_ALT_MODEL', 'gemini-test-pro');
    vi.stubEnv('OPENAI_API_KEY', 'openai-server-only-key');
    vi.stubEnv('OPENAI_MODEL', 'gpt-test');
    vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-server-only-key');
    vi.stubEnv('ANTHROPIC_MODEL', 'claude-test');
    vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_example');
    mocks.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'user-id' } }, error: null });
    mocks.rpc
      .mockReset()
      .mockImplementation(async (name: string) =>
        name === 'mythos_ai_availability'
          ? { data: policy, error: null }
          : { data: { remaining: 9 }, error: null },
      );
    mocks.createClient.mockReset().mockReturnValue({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => ({
        ok: true,
        json: async () =>
          url.includes('generativelanguage.googleapis.com')
            ? {
                candidates: [
                  {
                    content: {
                      parts: [
                        { text: 'private thought', thought: true },
                        { text: 'A city held aloft by old promises.' },
                      ],
                    },
                  },
                ],
              }
            : url.includes('anthropic.com')
              ? {
                  content: [
                    { type: 'thinking', thinking: 'private thought' },
                    { type: 'text', text: 'A city held aloft by old promises.' },
                  ],
                }
              : { choices: [{ message: { content: 'A city held aloft by old promises.' } }] },
      })),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('rejects missing authentication, consent, model selection, unknown fields, and oversized inputs', async () => {
    let res = response();
    await handler(request({ method: 'PUT' }), res);
    expect(res.code).toBe(405);
    expect(res.headers.Allow).toBe('GET, POST');
    res = response();
    await handler(request({ headers: {} }), res);
    expect(res.code).toBe(401);
    for (const body of [
      { question: 'hello', context: '', consent: false, profile: 'gemini-primary' },
      { question: 'hello', context: '', consent: true }, // older OpenAI-only client
      { question: 'hello', context: '', consent: true, profile: '__proto__' },
      { question: 'hello', context: '', consent: true, profile: 'https://evil.invalid' },
      { question: 'hello', context: '', consent: true, profile: 'gemini-primary', wholeArchive: 'no' },
      { question: 'x'.repeat(2001), context: '', consent: true, profile: 'gemini-primary' },
      { question: 'hello', context: 'x'.repeat(6501), consent: true, profile: 'gemini-primary' },
      { question: ' ', context: '', consent: true, profile: 'gemini-primary' },
    ]) {
      res = response();
      await handler(request({ body }), res);
      expect(res.code).toBe(400);
    }
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports configuration and policy to confirmed users without calling providers or exposing keys', async () => {
    vi.stubEnv('GEMINI_ALT_MODEL', '');
    const res = response();
    await handler(request({ method: 'GET' }), res);
    expect(res.code).toBe(200);
    expect(res.headers['Cache-Control']).toBe('no-store');
    expect(res.body).toMatchObject({
      ai_enabled: true,
      account_limit: 10,
      profiles: [
        { id: 'gemini-primary', model: 'gemini-test-flash', configured: true, enabled: true },
        { id: 'gemini-alternate', model: null, configured: false, enabled: true },
        { id: 'openai', model: 'gpt-test', configured: true, enabled: true },
        { id: 'anthropic', model: 'claude-test', configured: true, enabled: true },
      ],
    });
    expect(JSON.stringify(res.body)).not.toMatch(/server-only-key|valid-user-token/);
    expect(mocks.rpc).toHaveBeenCalledWith('mythos_ai_availability');
    expect(mocks.rpc).not.toHaveBeenCalledWith('mythos_claim_ai_request_for_provider', expect.anything());
    expect(fetch).not.toHaveBeenCalled();

    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
    const denied = response();
    await handler(request({ method: 'GET' }), denied);
    expect(denied.code).toBe(403);
  });

  it('does not claim quota or contact a provider with missing or unsafe server configuration', async () => {
    for (const value of ['', '../../unsafe', 'gemini-test?key=secret', 'sk-secret']) {
      vi.stubEnv('GEMINI_MODEL', value);
      const res = response();
      await handler(request(), res);
      expect(res.code).toBe(503);
    }
    expect(mocks.rpc).not.toHaveBeenCalledWith('mythos_claim_ai_request_for_provider', expect.anything());
    expect(fetch).not.toHaveBeenCalled();
  });

  it('validates the session, provider policy, and quota before contacting any model', async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: 'invalid' } });
    let res = response();
    await handler(request(), res);
    expect(res.code).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
    for (const [message, code] of [
      ['budget reached', 429],
      ['AI requests are paused by the administrator', 503],
      ['AI provider is paused by the administrator', 503],
    ] as const) {
      mocks.rpc.mockImplementation(async (name: string) =>
        name === 'mythos_ai_availability'
          ? { data: policy, error: null }
          : { data: null, error: { code: 'P0001', message } },
      );
      res = response();
      await handler(request(), res);
      expect(res.code).toBe(code);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails closed if the quota claim returns a malformed success', async () => {
    for (const remaining of [null, -1, 10, '9']) {
      mocks.rpc.mockImplementation(async (name: string) =>
        name === 'mythos_ai_availability'
          ? { data: policy, error: null }
          : { data: { remaining }, error: null },
      );
      const res = response();
      await handler(request(), res);
      expect(res.code).toBe(503);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [
      'gemini-primary',
      'gemini',
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-test-flash:generateContent',
      'gemini-test-flash',
    ],
    [
      'gemini-alternate',
      'gemini',
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-test-pro:generateContent',
      'gemini-test-pro',
    ],
    ['openai', 'openai', 'https://api.openai.com/v1/chat/completions', 'gpt-test'],
    ['anthropic', 'anthropic', 'https://api.anthropic.com/v1/messages', 'claude-test'],
  ])(
    'sends only explicit context to %s, with no hidden fallback',
    async (profile, provider, expectedUrl, model) => {
      const res = response();
      await handler(
        request({
          body: {
            question: 'Brainstorm a sky city.',
            context: 'Title: The private city',
            consent: true,
            profile,
          },
        }),
        res,
      );
      expect(res.code).toBe(200);
      expect(res.body).toEqual({
        answer: 'A city held aloft by old promises.',
        remaining: 9,
        profile,
        model,
      });
      expect(mocks.getUser).toHaveBeenCalledWith('valid-user-token');
      expect(mocks.rpc).toHaveBeenCalledWith('mythos_claim_ai_request_for_provider', {
        p_provider: provider,
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, options] = vi.mocked(fetch).mock.calls[0];
      expect(url).toBe(expectedUrl);
      expect((options as RequestInit).redirect).toBe('error');
      const payload = JSON.parse((options as RequestInit).body as string);
      const fixedInstruction =
        provider === 'gemini'
          ? payload.systemInstruction.parts[0].text
          : provider === 'openai'
            ? payload.messages[0].content
            : payload.system;
      expect(fixedInstruction).toBe(assistantInstruction);
      const sent =
        provider === 'gemini'
          ? payload.contents[0].parts[0].text
          : payload.messages[payload.messages.length - 1].content;
      expect(JSON.parse(sent)).toEqual({
        question: 'Brainstorm a sky city.',
        context: 'Title: The private city',
      });
      if (provider === 'gemini') {
        expect((options as RequestInit).headers).toMatchObject({
          'x-goog-api-key': 'gemini-server-only-key',
        });
        expect(String(url)).not.toContain('key');
      }
      expect(JSON.stringify(res.body)).not.toMatch(/server-only-key|valid-user-token|private thought/);
    },
  );

  it('prioritizes Vault slots, never falls back to environment for an unconfigured alternate, and forwards no key', async () => {
    const storedPolicy = {
      ...policy,
      slots: {
        gemini: { has_key: true, model: 'gemini-vault', alternate_model: null },
        openai: { has_key: false, model: null, alternate_model: null },
        anthropic: { has_key: false, model: null, alternate_model: null },
      },
    };
    mocks.rpc.mockResolvedValue({ data: storedPolicy, error: null });
    let res = response();
    await handler(request({ method: 'GET' }), res);
    expect(res.body.profiles).toMatchObject([
      { id: 'gemini-primary', configured: true, model: 'gemini-vault', source: 'vault' },
      { id: 'gemini-alternate', configured: false, model: null, source: 'vault' },
      { id: 'openai', configured: true, source: 'environment' },
      { id: 'anthropic', configured: true, source: 'environment' },
    ]);
    res = response();
    await handler(
      request({ body: { question: 'hello', context: '', consent: true, profile: 'gemini-alternate' } }),
      res,
    );
    expect(res.code).toBe(503);
    expect(fetch).not.toHaveBeenCalled();

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        answer: 'A vaulted response',
        remaining: 8,
        profile: 'gemini-primary',
        model: 'gemini-vault',
      }),
    } as Response);
    res = response();
    await handler(request(), res);
    expect(res.code).toBe(200);
    expect(res.body).toMatchObject({ answer: 'A vaulted response', model: 'gemini-vault', remaining: 8 });
    expect(mocks.rpc).not.toHaveBeenCalledWith('mythos_claim_ai_request_for_provider', expect.anything());
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('https://example.supabase.co/functions/v1/mythos-ai');
    expect((options as RequestInit).headers).toMatchObject({ Authorization: 'Bearer valid-user-token' });
    expect((options as RequestInit).redirect).toBe('error');
    expect((options as RequestInit).body).not.toContain('server-only-key');
    expect(JSON.stringify(res.body)).not.toMatch(/server-only-key|valid-user-token/);
  });

  it('fails closed for malformed slots and worker errors without environment fallback', async () => {
    const slots = {
      gemini: { has_key: true, model: 'gemini-vault', alternate_model: null },
      openai: { has_key: false, model: null, alternate_model: null },
      anthropic: { has_key: false, model: null, alternate_model: null },
    };
    mocks.rpc.mockResolvedValue({
      data: { ...policy, slots: { ...slots, gemini: { ...slots.gemini, model: '../unsafe' } } },
      error: null,
    });
    let res = response();
    await handler(request(), res);
    expect(res.code).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({ data: { ...policy, slots }, error: null });
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: 'secret provider detail' }),
    } as Response);
    res = response();
    await handler(request(), res);
    expect(res.code).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(res.body)).not.toMatch(/secret provider detail|server-only-key/);
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        answer: 'Unexpected model',
        remaining: 8,
        profile: 'gemini-primary',
        model: 'gemini-changed',
      }),
    } as Response);
    res = response();
    await handler(request(), res);
    expect(res.code).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain('Unexpected model');
  });

  it('does not relay provider errors or automatically try another provider', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      text: async () => 'secret provider detail',
    } as Response);
    const res = response();
    await handler(request(), res);
    expect(res.code).toBe(502);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(res.body)).not.toMatch(/secret provider detail|server-only-key|valid-user-token/);
  });

  it('rejects empty, thought-only, or oversized model output', async () => {
    for (const parts of [[{ text: 'private thought', thought: true }], [{ text: 'x'.repeat(12001) }], []]) {
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: true,
        json: async () => ({ candidates: [{ content: { parts } }] }),
      } as Response);
      const res = response();
      await handler(request(), res);
      expect(res.code).toBe(502);
      expect(JSON.stringify(res.body)).not.toContain('private thought');
    }
  });
});
