import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHandler } from '../../supabase/functions/mythos-ai/index.js';
import { assistantInstruction } from '../../src/lib/assistant-instruction';

const env = {
  url: 'https://example.supabase.co',
  publicKey: 'sb_publishable_example',
  serviceKey: 'sb_secret_example',
};
const policy = {
  ai_enabled: true,
  providers: { gemini: true, openai: true, anthropic: true },
  slots: {
    gemini: { has_key: true, model: 'gemini-example', alternate_model: null },
    openai: { has_key: false, model: null, alternate_model: null },
    anthropic: { has_key: false, model: null, alternate_model: null },
  },
};
const requestBody = {
  question: 'A sky city?',
  context: 'Selected excerpt',
  consent: true,
  profile: 'gemini-primary',
  expectedModel: 'gemini-example',
};
const mockReply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function makeRequest(body: unknown = requestBody, authorization = 'Bearer user-token') {
  return new Request('https://edge.example.invalid/mythos-ai', {
    method: 'POST',
    headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('Vault-backed AI worker', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input: string) => {
        const url = String(input);
        if (url.endsWith('/auth/v1/user')) return mockReply({ id: 'user-id' });
        if (url.endsWith('/rpc/mythos_ai_availability')) return mockReply(policy);
        if (url.endsWith('/rpc/mythos_claim_ai_request_for_provider')) return mockReply({ remaining: 8 });
        if (url.endsWith('/rpc/mythos_server_read_ai_slot')) {
          return mockReply({ provider: 'gemini', model: 'gemini-example', key: 'private-provider-key' });
        }
        if (url.startsWith('https://generativelanguage.googleapis.com/')) {
          return mockReply({ candidates: [{ content: { parts: [{ text: 'A floating city.' }] } }] });
        }
        return mockReply({ error: 'unexpected request' }, 500);
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('rejects missing authorization, malformed bodies, and unsupported methods before contacting services', async () => {
    const handler = createHandler(env);
    expect((await handler(new Request('https://edge.example.invalid/', { method: 'GET' }))).status).toBe(405);
    expect((await handler(makeRequest(requestBody, ''))).status).toBe(401);
    for (const body of [
      { ...requestBody, consent: false },
      { ...requestBody, profile: '__proto__' },
      { ...requestBody, expectedModel: undefined },
      { ...requestBody, expectedModel: '../unsafe' },
      { ...requestBody, key: 'not-allowed' },
      { ...requestBody, context: 'x'.repeat(6501) },
      { ...requestBody, question: ' ' },
      { ...requestBody, question: 'x'.repeat(45_000) },
    ])
      expect((await handler(makeRequest(body))).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rechecks the user, confirmed policy, provider pause, and quota before reading a secret', async () => {
    const handler = createHandler(env);
    vi.mocked(fetch).mockResolvedValueOnce(mockReply({}, 401));
    expect((await handler(makeRequest())).status).toBe(401);
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.mocked(fetch).mockClear();
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockReply({ id: 'user-id' }))
      .mockResolvedValueOnce(mockReply({}, 403));
    expect((await handler(makeRequest())).status).toBe(403);
    expect(fetch).toHaveBeenCalledTimes(2);
    vi.mocked(fetch).mockClear();
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockReply({ id: 'user-id' }))
      .mockResolvedValueOnce(mockReply({ ...policy, providers: { ...policy.providers, gemini: false } }));
    expect((await handler(makeRequest())).status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(2);
    vi.mocked(fetch).mockClear();
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockReply({ id: 'user-id' }))
      .mockResolvedValueOnce(mockReply(policy))
      .mockResolvedValueOnce(mockReply({ code: 'P0001', message: 'daily limit' }, 400));
    expect((await handler(makeRequest())).status).toBe(429);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('server_read_ai_slot'))).toBe(
      false,
    );
    vi.mocked(fetch).mockClear();
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockReply({ id: 'user-id' }))
      .mockResolvedValueOnce(mockReply(policy))
      .mockResolvedValueOnce(mockReply({ remaining: null }));
    expect((await handler(makeRequest())).status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('rejects a model change between the gateway and worker before claiming quota', async () => {
    const response = await createHandler(env)(makeRequest({ ...requestBody, expectedModel: 'gemini-old' }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/selected AI model changed/);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('mythos_claim_ai_request'))).toBe(
      false,
    );
  });

  it('distinguishes worker configuration, auth, database, and slot failures without exposing details', async () => {
    let response = await createHandler({ ...env, serviceKey: '' })(makeRequest());
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain('worker is not configured');
    expect(fetch).not.toHaveBeenCalled();

    vi.mocked(fetch).mockRejectedValueOnce(new Error('private auth failure'));
    response = await createHandler(env)(makeRequest());
    expect(response.status).toBe(502);
    expect((await response.json()).error).toContain('account service');

    vi.mocked(fetch).mockClear();
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockReply({ id: 'user-id' }))
      .mockRejectedValueOnce(new Error('private database failure'));
    response = await createHandler(env)(makeRequest());
    expect(response.status).toBe(502);
    const databaseError = await response.json();
    expect(databaseError.error).toContain('could not reach the database');
    expect(JSON.stringify(databaseError)).not.toMatch(/private|sb_secret_example|user-token/);

    vi.mocked(fetch).mockClear();
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockReply({ id: 'user-id' }))
      .mockResolvedValueOnce(mockReply(policy))
      .mockResolvedValueOnce(mockReply({ remaining: 8 }))
      .mockResolvedValueOnce(mockReply({ error: 'private service detail' }, 403));
    response = await createHandler(env)(makeRequest());
    expect(response.status).toBe(503);
    const slotError = await response.json();
    expect(slotError.error).toContain('configuration changed or could not be read');
    expect(JSON.stringify(slotError)).not.toMatch(/private|sb_secret_example|user-token/);
  });

  it('uses the server-only key after a successful quota claim and returns no credentials', async () => {
    const response = await createHandler(env)(makeRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const result = await response.json();
    expect(result).toEqual({
      answer: 'A floating city.',
      remaining: 8,
      profile: 'gemini-primary',
      model: 'gemini-example',
    });
    expect(JSON.stringify(result)).not.toMatch(/private-provider-key|sb_secret_example|user-token/);
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls).toHaveLength(5);
    const service = calls.find(([url]) => String(url).endsWith('/rpc/mythos_server_read_ai_slot'))!;
    expect((service[1] as RequestInit).headers).toEqual({
      apikey: 'sb_secret_example',
      'Content-Type': 'application/json',
    });
    expect(calls.every(([, options]) => (options as RequestInit).redirect === 'error')).toBe(true);
    expect(calls[2][0]).toBe('https://example.supabase.co/rest/v1/rpc/mythos_claim_ai_request_for_provider');
    const provider = calls[4];
    expect(provider[0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-example:generateContent',
    );
    expect((provider[1] as RequestInit).headers).toMatchObject({ 'x-goog-api-key': 'private-provider-key' });
    const providerBody = JSON.parse((provider[1] as RequestInit).body as string);
    expect(providerBody.systemInstruction.parts[0].text).toBe(assistantInstruction);
    expect(JSON.stringify((provider[1] as RequestInit).body)).not.toContain('sb_secret_example');
  });

  it('fails closed on configuration races, unsafe secrets, and provider errors', async () => {
    for (const value of [
      { provider: 'gemini', model: 'gemini-other', key: 'private-provider-key' },
      { provider: 'openai', model: 'gemini-example', key: 'private-provider-key' },
      { provider: 'gemini', model: 'gemini-example', key: 'bad\r\nheader' },
    ]) {
      vi.mocked(fetch).mockClear();
      vi.mocked(fetch)
        .mockResolvedValueOnce(mockReply({ id: 'user-id' }))
        .mockResolvedValueOnce(mockReply(policy))
        .mockResolvedValueOnce(mockReply({ remaining: 8 }))
        .mockResolvedValueOnce(mockReply(value));
      const response = await createHandler(env)(makeRequest());
      expect(response.status).toBe(503);
      expect(fetch).toHaveBeenCalledTimes(4);
      expect(JSON.stringify(await response.json())).not.toContain('private-provider-key');
    }
    vi.mocked(fetch).mockClear();
    vi.mocked(fetch)
      .mockResolvedValueOnce(mockReply({ id: 'user-id' }))
      .mockResolvedValueOnce(mockReply(policy))
      .mockResolvedValueOnce(mockReply({ remaining: 8 }))
      .mockResolvedValueOnce(
        mockReply({ provider: 'gemini', model: 'gemini-example', key: 'private-provider-key' }),
      )
      .mockResolvedValueOnce(mockReply({ error: 'secret provider detail' }, 500));
    const response = await createHandler(env)(makeRequest());
    expect(response.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(JSON.stringify(await response.json())).not.toMatch(/private-provider-key|secret provider detail/);
  });

  it.each([
    [400, 502, /check the model, API key, access, and billing/],
    [429, 429, /rate or usage limit/],
    [503, 503, /temporarily unavailable/],
    [504, 504, /took too long/],
  ])(
    'classifies provider HTTP %s without reading or forwarding the response body',
    async (providerStatus, status, message) => {
      const json = vi.fn().mockResolvedValue({ error: 'secret provider detail' });
      vi.mocked(fetch)
        .mockResolvedValueOnce(mockReply({ id: 'user-id' }))
        .mockResolvedValueOnce(mockReply(policy))
        .mockResolvedValueOnce(mockReply({ remaining: 8 }))
        .mockResolvedValueOnce(
          mockReply({ provider: 'gemini', model: 'gemini-example', key: 'private-provider-key' }),
        )
        .mockResolvedValueOnce({ ok: false, status: providerStatus, json } as unknown as Response);
      const response = await createHandler(env)(makeRequest());
      const result = await response.json();
      expect(response.status).toBe(status);
      expect(result.error).toMatch(message);
      expect(json).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(5);
      expect(JSON.stringify(result)).not.toMatch(/private-provider-key|secret provider detail|user-token/);
    },
  );
});
