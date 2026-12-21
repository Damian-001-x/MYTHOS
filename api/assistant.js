import { createClient } from '@supabase/supabase-js';
import {
  availableProfiles,
  generateSuggestion,
  isProfile,
  selectedConfiguration,
} from '../server/assistant-providers.js';

// This endpoint has no archive or administrative write capability. Only a
// specifically chosen provider receives the user's question and displayed
// excerpt. Never log prompts, responses, tokens, provider errors, or keys.
const MAX_BODY_BYTES = 40_000;

function reply(res, status, message) {
  return res.status(status).json({ error: message });
}

function validPolicy(policy) {
  return (
    policy &&
    typeof policy === 'object' &&
    typeof policy.ai_enabled === 'boolean' &&
    Number.isInteger(policy.account_limit) &&
    policy.account_limit >= 1 &&
    policy.account_limit <= 10 &&
    Number.isInteger(policy.global_limit) &&
    policy.global_limit >= 1 &&
    policy.global_limit <= 100 &&
    policy.providers &&
    ['gemini', 'openai', 'anthropic'].every((provider) => typeof policy.providers[provider] === 'boolean')
  );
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
      if (Object.keys(body).some((key) => !['question', 'context', 'consent', 'profile'].includes(key))) {
        throw new Error('unexpected fields');
      }
      if (
        body.consent !== true ||
        typeof body.question !== 'string' ||
        !body.question.trim() ||
        body.question.length > 2000 ||
        typeof body.context !== 'string' ||
        body.context.length > 6500 ||
        !isProfile(body.profile)
      ) {
        throw new Error('invalid fields');
      }
    } catch {
      // An older client did not specify a provider. Never silently redirect its
      // OpenAI-specific consent to Gemini: require a refresh and fresh consent.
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

    if (req.method === 'GET') {
      const { data: policy, error: policyError } = await client.rpc('mythos_ai_availability');
      if (policyError) return reply(res, 403, 'A confirmed account is required to check AI availability.');
      if (!validPolicy(policy)) return reply(res, 503, 'AI availability is temporarily unavailable.');
      // This reports configuration and policy only. It makes no provider call
      // and does not assert that credentials, billing, or provider uptime work.
      return res.status(200).json({
        ai_enabled: policy.ai_enabled,
        account_limit: policy.account_limit,
        global_limit: policy.global_limit,
        profiles: availableProfiles(policy),
      });
    }

    const config = selectedConfiguration(body.profile);
    if (!config) return reply(res, 503, 'This AI model is not configured on the server yet.');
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
    const answer = await generateSuggestion(config, body.question, body.context);
    return res.status(200).json({
      answer,
      remaining: Number.isInteger(quota?.remaining) ? quota.remaining : null,
      profile: body.profile,
      model: config.model,
    });
  } catch {
    // Do not expose or log network errors: they may include URLs or credentials.
    return reply(res, 502, 'The assistant is unavailable right now. Please try again later.');
  }
}
