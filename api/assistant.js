import { createClient } from '@supabase/supabase-js';
import {
  availableProfiles,
  generateSuggestion,
  isProfile,
  providerErrorMessages,
  safeProviderFailure,
  selectedConfiguration,
  validModel,
  workerErrorMessages,
} from '../server/assistant-providers.js';

// This endpoint has no archive or administrative write capability. Only a
// specifically chosen provider receives the user's question and displayed
// excerpt. Never log prompts, responses, tokens, provider errors, or keys.
const MAX_BODY_BYTES = 40_000;

function reply(res, status, message) {
  return res.status(status).json({ error: message });
}

const providers = ['gemini', 'openai', 'anthropic'];

function validPolicy(policy) {
  if (
    !policy ||
    typeof policy !== 'object' ||
    typeof policy.ai_enabled !== 'boolean' ||
    !Number.isInteger(policy.account_limit) ||
    policy.account_limit < 1 ||
    policy.account_limit > 10 ||
    !Number.isInteger(policy.global_limit) ||
    policy.global_limit < 1 ||
    policy.global_limit > 100 ||
    !policy.providers ||
    !providers.every((provider) => typeof policy.providers[provider] === 'boolean')
  )
    return false;
  // An older database has no slots and continues to use environment config.
  if (policy.slots === undefined) return true;
  return (
    policy.slots &&
    typeof policy.slots === 'object' &&
    providers.every((provider) => {
      const slot = policy.slots[provider];
      if (!slot || typeof slot.has_key !== 'boolean') return false;
      if (!slot.has_key) return slot.model === null && slot.alternate_model === null;
      return (
        validModel(provider, slot.model) &&
        (slot.alternate_model === null ||
          (provider === 'gemini' && validModel(provider, slot.alternate_model)))
      );
    })
  );
}

const edgeErrors = new Set([
  'Your session is no longer valid. Please sign in again.',
  'A confirmed account and available AI access are required.',
  'The daily AI request limit has been reached.',
  'AI requests are currently paused by the administrator.',
  'This AI provider is currently paused by the administrator.',
  'This AI model is not configured on the server yet.',
  'The assistant is unavailable right now. Please try again later.',
  ...providerErrorMessages,
  ...Object.values(workerErrorMessages),
]);

async function requestVaultAssistant(origin, publicKey, token, body, expectedModel) {
  const gatewayFailure = () => ({ status: 502, payload: { error: workerErrorMessages.gateway } });
  let response;
  let payload;
  try {
    response = await fetch(`${origin}/functions/v1/mythos-ai`, {
      method: 'POST',
      headers: {
        apikey: publicKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      // The worker performs four bounded auth/database checks before its
      // provider call. Leave enough time for those checks and the provider's
      // own timeout, without keeping this request open indefinitely.
      signal: AbortSignal.timeout(75_000),
    });
    payload = await response.json();
  } catch {
    return gatewayFailure();
  }
  if (!response.ok) {
    if (!edgeErrors.has(payload?.error)) return gatewayFailure();
    const status = [401, 403, 409, 422, 429, 502, 503, 504].includes(response.status) ? response.status : 502;
    return { status, payload: { error: payload.error } };
  }
  if (
    typeof payload?.answer !== 'string' ||
    !payload.answer.trim() ||
    payload.answer.length > 12_000 ||
    payload.profile !== body.profile ||
    payload.model !== expectedModel ||
    !Number.isInteger(payload.remaining) ||
    payload.remaining < 0 ||
    payload.remaining > 9
  )
    return gatewayFailure();
  return {
    status: 200,
    payload: {
      answer: payload.answer,
      remaining: payload.remaining,
      profile: payload.profile,
      model: payload.model,
    },
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' && req.method !== 'GET') {
    res.setHeader('Allow', 'GET, POST');
    return reply(res, 405, 'Use GET or POST for assistant requests.');
  }
  const authorization = req.headers.authorization || '';
  const token = /^Bearer ([^\s]{1,8192})$/.exec(authorization)?.[1];
  if (!token) return reply(res, 401, 'Sign in to use the assistant.');

  let body;
  if (req.method === 'POST') {
    try {
      if (Number(req.headers['content-length'] || 0) > MAX_BODY_BYTES) throw new Error('too large');
      body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid');
      if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_BODY_BYTES) throw new Error('too large');
      if (
        Object.keys(body).some(
          (key) => !['question', 'context', 'consent', 'profile', 'expectedModel'].includes(key),
        )
      ) {
        throw new Error('unexpected fields');
      }
      if (
        body.consent !== true ||
        typeof body.question !== 'string' ||
        !body.question.trim() ||
        body.question.length > 2000 ||
        typeof body.context !== 'string' ||
        body.context.length > 6500 ||
        !isProfile(body.profile) ||
        !validModel(null, body.expectedModel)
      ) {
        throw new Error('invalid fields');
      }
    } catch {
      // Older clients do not bind consent to the displayed model. Require a
      // refresh rather than silently sending to a changed configuration.
      return reply(
        res,
        400,
        'Choose a model and provide a question, optional excerpt, and explicit consent. Refresh an older page and review your request again.',
      );
    }
  }

  const serviceUrl = process.env.VITE_SUPABASE_URL;
  const publicKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  let url;
  try {
    url = new URL(serviceUrl);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      !publicKey?.startsWith('sb_publishable_')
    ) {
      throw new Error('invalid configuration');
    }
  } catch {
    return reply(res, 503, 'AI assistance is not configured on this server yet.');
  }

  try {
    const client = createClient(url.origin, publicKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    // Validate the token with the authentication service, not merely by parsing it.
    const { data, error: authError } = await client.auth.getUser(token);
    if (authError || !data.user)
      return reply(res, 401, 'Your session is no longer valid. Please sign in again.');

    const { data: policy, error: policyError } = await client.rpc('mythos_ai_availability');
    if (policyError) return reply(res, 403, 'A confirmed account is required to check AI availability.');
    if (!validPolicy(policy)) return reply(res, 503, 'AI availability is temporarily unavailable.');

    if (req.method === 'GET') {
      // This reports configuration and policy only. It makes no provider call
      // and does not assert that credentials, billing, or provider uptime work.
      return res.status(200).json({
        ai_enabled: policy.ai_enabled,
        account_limit: policy.account_limit,
        global_limit: policy.global_limit,
        profiles: availableProfiles(policy),
      });
    }

    const config = selectedConfiguration(body.profile, policy.slots);
    if (!config) return reply(res, 503, 'This AI model is not configured on the server yet.');
    // A profile is an administrator-controlled alias, not a fixed model. Do
    // not claim quota or send user content if the reviewed model has changed.
    if (body.expectedModel !== config.model) return reply(res, 409, workerErrorMessages.modelChanged);
    if (config.source === 'vault') {
      // The worker repeats authentication, policy, and quota checks and never
      // returns the stored key. Never fall back if the selected worker fails.
      const result = await requestVaultAssistant(url.origin, publicKey, token, body, config.model);
      return res.status(result.status).json(result.payload);
    }
    const { data: quota, error: quotaError } = await client.rpc('mythos_claim_ai_request_for_provider', {
      p_provider: config.provider,
    });
    if (quotaError) {
      if (
        quotaError.code === 'P0001' &&
        quotaError.message === 'AI requests are paused by the administrator'
      ) {
        return reply(res, 503, 'AI requests are currently paused by the administrator.');
      }
      if (
        quotaError.code === 'P0001' &&
        quotaError.message === 'AI provider is paused by the administrator'
      ) {
        return reply(res, 503, 'This AI provider is currently paused by the administrator.');
      }
      if (quotaError.code === 'P0001') return reply(res, 429, 'The daily AI request limit has been reached.');
      return reply(res, 403, 'A confirmed account and available AI access are required.');
    }
    if (!Number.isInteger(quota?.remaining) || quota.remaining < 0 || quota.remaining > 9) {
      return reply(res, 503, 'The assistant is unavailable right now. Please try again later.');
    }
    const answer = await generateSuggestion(config, body.question, body.context);
    return res.status(200).json({
      answer,
      remaining: quota.remaining,
      profile: body.profile,
      model: config.model,
    });
  } catch (error) {
    // A provider failure maps only to a fixed, sanitized message. Never log or
    // relay raw network exceptions, which can contain URLs or credentials.
    const providerFailure = safeProviderFailure(error);
    if (providerFailure) return reply(res, providerFailure.status, providerFailure.message);
    return reply(res, 502, 'The assistant is unavailable right now. Please try again later.');
  }
}
