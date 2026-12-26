import {
  generateSuggestion,
  isProfile,
  safeProviderFailure,
  validModel,
  workerErrorMessages,
} from '../_shared/assistant-core.js';

// This function handles only Vault-backed requests. It repeats authentication,
// confirmation, provider policy and quota checks even when called directly.
// Never log request bodies, provider errors, credentials, or responses.
const MAX_BODY_BYTES = 40_000;
const profileProviders = Object.freeze({
  'gemini-primary': 'gemini',
  'gemini-alternate': 'gemini',
  openai: 'openai',
  anthropic: 'anthropic',
});

function reply(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extraHeaders },
  });
}

function fail(status, error) {
  return reply(status, { error });
}

async function boundedJson(request) {
  const announced = Number(request.headers.get('content-length') || 0);
  if (!Number.isFinite(announced) || announced < 0 || announced > MAX_BODY_BYTES || !request.body) {
    throw new Error('invalid body');
  }
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error('body too large');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function validBody(body) {
  return (
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    Object.keys(body).every((key) =>
      ['question', 'context', 'consent', 'profile', 'expectedModel'].includes(key),
    ) &&
    body.consent === true &&
    typeof body.question === 'string' &&
    !!body.question.trim() &&
    body.question.length <= 2000 &&
    typeof body.context === 'string' &&
    body.context.length <= 6500 &&
    isProfile(body.profile) &&
    validModel(null, body.expectedModel)
  );
}

function readConfiguration(env) {
  const url = new URL(env.url);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('invalid service origin');
  if (!env.publicKey || !env.serviceKey) throw new Error('missing server configuration');
  return { ...env, origin: url.origin };
}

class DatabaseFailure extends Error {}

async function rpc(origin, key, bearer, name, payload) {
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  try {
    const response = await fetch(`${origin}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json();
    if (response.status >= 500) throw new DatabaseFailure();
    return { ok: response.ok, data };
  } catch {
    throw new DatabaseFailure();
  }
}

export function createHandler(rawEnvironment) {
  return async (request) => {
    if (request.method !== 'POST') return fail(405, 'Use POST for assistant requests.');
    const token = /^Bearer ([^\s]{1,8192})$/.exec(request.headers.get('authorization') || '')?.[1];
    if (!token) return fail(401, 'Sign in to use the assistant.');
    let body;
    try {
      body = await boundedJson(request);
      if (!validBody(body)) throw new Error('invalid fields');
    } catch {
      return fail(400, 'Choose a model and provide a question, optional excerpt, and explicit consent.');
    }
    try {
      let configuration;
      try {
        configuration = readConfiguration(rawEnvironment);
      } catch {
        return fail(503, workerErrorMessages.configuration);
      }
      const { origin, publicKey, serviceKey } = configuration;
      let identity;
      try {
        const user = await fetch(`${origin}/auth/v1/user`, {
          headers: { apikey: publicKey, Authorization: `Bearer ${token}` },
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        });
        if (user.status >= 500) return fail(502, workerErrorMessages.account);
        if (!user.ok) return fail(401, 'Your session is no longer valid. Please sign in again.');
        identity = await user.json();
      } catch {
        return fail(502, workerErrorMessages.account);
      }
      if (typeof identity?.id !== 'string' || !identity.id) {
        return fail(401, 'Your session is no longer valid. Please sign in again.');
      }
      const provider = profileProviders[body.profile];
      const available = await rpc(origin, publicKey, token, 'mythos_ai_availability', {});
      if (!available.ok) return fail(403, 'A confirmed account and available AI access are required.');
      const policy = available.data;
      const slot = policy?.slots?.[provider];
      if (typeof policy?.ai_enabled !== 'boolean' || typeof policy?.providers?.[provider] !== 'boolean') {
        return fail(503, 'The assistant is unavailable right now. Please try again later.');
      }
      if (!policy.ai_enabled) return fail(503, 'AI requests are currently paused by the administrator.');
      if (!policy.providers[provider])
        return fail(503, 'This AI provider is currently paused by the administrator.');
      const expectedModel = body.profile === 'gemini-alternate' ? slot?.alternate_model : slot?.model;
      if (slot?.has_key !== true || !validModel(provider, expectedModel)) {
        return fail(503, 'This AI model is not configured on the server yet.');
      }
      // Recheck independently of the Vercel endpoint: direct worker calls and
      // changes between the endpoint's lookup and this one must fail closed.
      if (body.expectedModel !== expectedModel) return fail(409, workerErrorMessages.modelChanged);

      // The database atomically enforces both per-account and global limits.
      const claim = await rpc(origin, publicKey, token, 'mythos_claim_ai_request_for_provider', {
        p_provider: provider,
      });
      if (!claim.ok) {
        if (claim.data?.message === 'AI requests are paused by the administrator') {
          return fail(503, 'AI requests are currently paused by the administrator.');
        }
        if (claim.data?.message === 'AI provider is paused by the administrator') {
          return fail(503, 'This AI provider is currently paused by the administrator.');
        }
        if (claim.data?.code === 'P0001') return fail(429, 'The daily AI request limit has been reached.');
        return fail(403, 'A confirmed account and available AI access are required.');
      }
      if (!Number.isInteger(claim.data?.remaining) || claim.data.remaining < 0 || claim.data.remaining > 9) {
        return fail(503, 'The assistant is unavailable right now. Please try again later.');
      }
      // Legacy service-role JWTs require Authorization; new sb_secret keys are
      // sent only as apikey and are mapped to the service role by the gateway.
      const serviceBearer = serviceKey.startsWith('sb_secret_') ? null : serviceKey;
      const stored = await rpc(origin, serviceKey, serviceBearer, 'mythos_server_read_ai_slot', {
        p_profile: body.profile,
      });
      const config = stored.data;
      if (
        !stored.ok ||
        config?.provider !== provider ||
        config?.model !== expectedModel ||
        !validModel(provider, config.model) ||
        typeof config.key !== 'string' ||
        config.key.length < 8 ||
        config.key.length > 2048 ||
        !/^[!-~]+$/.test(config.key)
      )
        return fail(503, workerErrorMessages.slot);
      const answer = await generateSuggestion(config, body.question, body.context);
      return reply(200, {
        answer,
        remaining: claim.data.remaining,
        profile: body.profile,
        model: config.model,
      });
    } catch (error) {
      const providerFailure = safeProviderFailure(error);
      if (providerFailure) return fail(providerFailure.status, providerFailure.message);
      if (error instanceof DatabaseFailure) return fail(502, workerErrorMessages.database);
      return fail(502, 'The assistant is unavailable right now. Please try again later.');
    }
  };
}

function environment() {
  function defaultKey(name) {
    try {
      return JSON.parse(Deno.env.get(name) || '{}').default || '';
    } catch {
      return '';
    }
  }
  return {
    url: Deno.env.get('SUPABASE_URL') || '',
    publicKey: defaultKey('SUPABASE_PUBLISHABLE_KEYS') || Deno.env.get('SUPABASE_ANON_KEY') || '',
    serviceKey: defaultKey('SUPABASE_SECRET_KEYS') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
  };
}

if (typeof Deno !== 'undefined') Deno.serve(createHandler(environment()));
