import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
import handler from '../../api/assistant.js';
import { createHandler as createWorker } from '../../supabase/functions/mythos-ai/index.js';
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
      expectedModel: 'gemini-test-flash',
    },
    ...overrides,
  };
}
function requestFor(expectedModel: string) {
  const value = request();
  value.body.expectedModel = expectedModel;
  return value;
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
    const valid = {
      question: 'hello',
      context: '',
      consent: true,
      profile: 'gemini-primary',
      expectedModel: 'gemini-test-flash',
    };
    for (const body of [
      { ...valid, consent: false },
      { question: 'hello', context: '', consent: true }, // older OpenAI-only client
      { question: 'hello', context: '', consent: true, profile: 'gemini-primary' }, // no reviewed model
      { ...valid, profile: '__proto__' },
      { ...valid, profile: 'https://evil.invalid' },
      { ...valid, expectedModel: '../unsafe' },
      { ...valid, expectedModel: 'sk-secret' },
      { ...valid, wholeArchive: 'no' },
      { ...valid, question: 'x'.repeat(2001) },
      { ...valid, context: 'x'.repeat(6501) },
      { ...valid, question: ' ' },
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

  it('rejects a changed reviewed model before claiming quota or sending any content', async () => {
    const res = response();
    await handler(requestFor('gemini-previous-model'), res);
    expect(res.code).toBe(409);
    expect(res.body.error).toMatch(/selected AI model changed/);
    expect(mocks.rpc).toHaveBeenCalledWith('mythos_ai_availability');
    expect(mocks.rpc).not.toHaveBeenCalledWith('mythos_claim_ai_request_for_provider', expect.anything());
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
            expectedModel: model,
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
      request({
        body: {
          question: 'hello',
          context: '',
          consent: true,
          profile: 'gemini-alternate',
          expectedModel: 'gemini-test-pro',
        },
      }),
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
    await handler(requestFor('gemini-vault'), res);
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
    await handler(requestFor('gemini-vault'), res);
    expect(res.code).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({ data: { ...policy, slots }, error: null });
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: 'secret provider detail' }),
    } as Response);
    res = response();
    await handler(requestFor('gemini-vault'), res);
    expect(res.code).toBe(502);
    expect(res.body.error).toContain('worker could not complete');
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
    await handler(requestFor('gemini-vault'), res);
    expect(res.code).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain('Unexpected model');
  });

  it.each([
    [409, 'The selected AI model changed. Review its updated configuration and consent again.'],
    [422, 'The AI provider declined this request. Try rephrasing it.'],
    [
      429,
      'The AI provider reached a rate or usage limit. Try later or ask an administrator to check provider quota and billing.',
    ],
    [
      502,
      'The AI provider rejected the request. Ask an administrator to check the model, API key, access, and billing.',
    ],
    [503, 'The AI provider is temporarily unavailable. Please try again later.'],
    [504, 'The AI provider took too long to respond. Please try again later.'],
  ])('relays only the worker’s allowlisted diagnostic for status %s', async (status, message) => {
    const slots = {
      gemini: { has_key: true, model: 'gemini-vault', alternate_model: null },
      openai: { has_key: false, model: null, alternate_model: null },
      anthropic: { has_key: false, model: null, alternate_model: null },
    };
    mocks.rpc.mockResolvedValue({ data: { ...policy, slots }, error: null });
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status,
      json: async () => ({ error: message }),
    } as Response);
    const res = response();
    await handler(requestFor('gemini-vault'), res);
    expect(res.code).toBe(status);
    expect(res.body).toEqual({ error: message });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).not.toHaveBeenCalledWith('mythos_claim_ai_request_for_provider', expect.anything());
  });

  it('connects the Vercel and Vault worker paths without forwarding credentials or masking a provider limit', async () => {
    const slots = {
      gemini: { has_key: true, model: 'gemini-3.5-flash', alternate_model: null },
      openai: { has_key: false, model: null, alternate_model: null },
      anthropic: { has_key: false, model: null, alternate_model: null },
    };
    const storedPolicy = { ...policy, slots };
    mocks.rpc.mockResolvedValue({ data: storedPolicy, error: null });
    const worker = createWorker({
      url: 'https://example.supabase.co',
      publicKey: 'sb_publishable_example',
      serviceKey: 'sb_secret_worker_only',
    });
    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    let failProvider = false;
    let claims = 0;
    let providerCalls = 0;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/functions/v1/mythos-ai')) {
        return worker(new Request(url, init));
      }
      if (url.endsWith('/auth/v1/user')) return reply({ id: 'user-id' });
      if (url.endsWith('/rpc/mythos_ai_availability')) return reply(storedPolicy);
      if (url.endsWith('/rpc/mythos_claim_ai_request_for_provider')) {
        claims += 1;
        return reply({ remaining: 9 });
      }
      if (url.endsWith('/rpc/mythos_server_read_ai_slot')) {
        return reply({ provider: 'gemini', model: 'gemini-3.5-flash', key: 'private-vault-provider-key' });
      }
      if (url.startsWith('https://generativelanguage.googleapis.com/')) {
        providerCalls += 1;
        const payload = JSON.parse(init?.body as string);
        expect(payload.generationConfig).toEqual({
          maxOutputTokens: 4096,
          thinkingConfig: { thinkingLevel: 'low' },
        });
        return failProvider
          ? reply({ error: 'private provider response' }, 429)
          : reply({ candidates: [{ content: { parts: [{ text: 'A safe test suggestion.' }] } }] });
      }
      throw new Error('Unexpected network request');
    });
    let res = response();
    await handler(requestFor('gemini-3.5-flash'), res);
    expect(res.code).toBe(200);
    expect(res.body.answer).toBe('A safe test suggestion.');
    expect(res.body.model).toBe('gemini-3.5-flash');
    expect(JSON.stringify(res.body)).not.toMatch(
      /private-vault-provider-key|sb_secret_worker_only|valid-user-token/,
    );

    failProvider = true;
    res = response();
    await handler(requestFor('gemini-3.5-flash'), res);
    expect(res.code).toBe(429);
    expect(res.body.error).toMatch(/provider.*rate or usage limit/i);
    expect(JSON.stringify(res.body)).not.toMatch(
      /private provider response|private-vault-provider-key|sb_secret_worker_only/,
    );
    expect(claims).toBe(2);
    expect(providerCalls).toBe(2);
    expect(mocks.rpc).not.toHaveBeenCalledWith('mythos_claim_ai_request_for_provider', expect.anything());
  });

  it('propagates a Vault model change between the gateway and worker without a quota claim', async () => {
    const slots = {
      gemini: { has_key: true, model: 'gemini-old', alternate_model: null },
      openai: { has_key: false, model: null, alternate_model: null },
      anthropic: { has_key: false, model: null, alternate_model: null },
    };
    mocks.rpc.mockResolvedValue({ data: { ...policy, slots }, error: null });
    const worker = createWorker({
      url: 'https://example.supabase.co',
      publicKey: 'sb_publishable_example',
      serviceKey: 'sb_secret_worker_only',
    });
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/functions/v1/mythos-ai')) return worker(new Request(url, init));
      if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id: 'user-id' }));
      if (url.endsWith('/rpc/mythos_ai_availability')) {
        return new Response(
          JSON.stringify({
            ...policy,
            slots: { ...slots, gemini: { ...slots.gemini, model: 'gemini-new' } },
          }),
        );
      }
      throw new Error('Unexpected quota or provider call');
    });
    const res = response();
    await handler(requestFor('gemini-old'), res);
    expect(res.code).toBe(409);
    expect(res.body.error).toMatch(/selected AI model changed/);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(mocks.rpc).not.toHaveBeenCalledWith('mythos_claim_ai_request_for_provider', expect.anything());
  });

  it('does not relay provider errors or automatically try another provider', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      text: async () => 'secret provider detail',
    } as Response);
    const res = response();
    await handler(request(), res);
    expect(res.code).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(res.body)).not.toMatch(/secret provider detail|server-only-key|valid-user-token/);
  });

  it('uses a bounded reasoning allowance for Gemini 3 and newer, without changing older model parameters', async () => {
    for (const [model, generationConfig] of [
      ['gemini-3.5-flash', { maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: 'low' } }],
      ['gemini-4-argon', { maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: 'low' } }],
      ['gemini-2.5-flash', { maxOutputTokens: 1200 }],
    ] as const) {
      vi.stubEnv('GEMINI_MODEL', model);
      vi.mocked(fetch).mockClear();
      const res = response();
      await handler(requestFor(model), res);
      expect(res.code).toBe(200);
      const payload = JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string);
      expect(payload.generationConfig).toEqual(generationConfig);
    }
  });

  it.each([
    [400, 502, /check the model, API key, access, and billing/],
    [401, 502, /check the model, API key, access, and billing/],
    [403, 502, /check the model, API key, access, and billing/],
    [404, 502, /check the model, API key, access, and billing/],
    [408, 504, /took too long/],
    [429, 429, /rate or usage limit/],
    [500, 503, /temporarily unavailable/],
    [504, 504, /took too long/],
  ])('classifies provider HTTP %s safely', async (providerStatus, clientStatus, message) => {
    const json = vi.fn().mockResolvedValue({ error: 'secret provider body' });
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: providerStatus,
      json,
    } as unknown as Response);
    const res = response();
    await handler(request(), res);
    expect(res.code).toBe(clientStatus);
    expect(res.body.error).toMatch(message);
    expect(json).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(res.body)).not.toMatch(/secret provider body|server-only-key|valid-user-token/);
  });

  it('reports timeouts, unreachable providers, and blocked or exhausted responses without revealing raw content', async () => {
    for (const [failure, status, message] of [
      [Object.assign(new Error('private timeout detail'), { name: 'TimeoutError' }), 504, /took too long/],
      [new Error('private network detail'), 502, /could not reach/],
    ] as const) {
      vi.mocked(fetch).mockRejectedValueOnce(failure);
      const res = response();
      await handler(request(), res);
      expect(res.code).toBe(status);
      expect(res.body.error).toMatch(message);
      expect(JSON.stringify(res.body)).not.toMatch(/private|server-only-key/);
    }
    for (const [providerResponse, status, message] of [
      [
        {
          candidates: [
            { finishReason: 'MAX_TOKENS', content: { parts: [{ thought: true, text: 'private thought' }] } },
          ],
        },
        502,
        /response limit/,
      ],
      [{ promptFeedback: { blockReason: 'SAFETY' } }, 422, /declined this request/],
      [{ candidates: [{ finishReason: 'SAFETY' }] }, 422, /declined this request/],
      [{ candidates: [] }, 502, /no usable answer/],
    ] as const) {
      vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => providerResponse } as Response);
      const res = response();
      await handler(request(), res);
      expect(res.code).toBe(status);
      expect(res.body.error).toMatch(message);
      expect(JSON.stringify(res.body)).not.toMatch(/private thought|SAFETY|server-only-key/);
    }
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
