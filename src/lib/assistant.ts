import { z } from 'zod';
import { cloudClient } from './cloud';

export const aiProfiles = [
  { id: 'gemini-primary', provider: 'gemini', title: 'Gemini', subtitle: 'Primary', company: 'Google' },
  { id: 'gemini-alternate', provider: 'gemini', title: 'Gemini', subtitle: 'Alternate', company: 'Google' },
  { id: 'openai', provider: 'openai', title: 'OpenAI', subtitle: 'Alternative', company: 'OpenAI' },
  { id: 'anthropic', provider: 'anthropic', title: 'Claude', subtitle: 'Alternative', company: 'Anthropic' },
] as const;
export type AiProfileId = (typeof aiProfiles)[number]['id'];
export type AiProvider = (typeof aiProfiles)[number]['provider'];

// Match both API implementations, including JSON escaping and the UTF-8 body cap.
export function assistantRequestFits(
  question: string,
  context: string,
  profile: AiProfileId,
  expectedModel: string,
): boolean {
  if (question.length > 2000 || context.length > 6500 || !expectedModel || expectedModel.length > 100)
    return false;
  const body = JSON.stringify({ question, context, consent: true, profile, expectedModel });
  return new TextEncoder().encode(body).byteLength <= 40_000;
}

export class AssistantModelChanged extends Error {}

const profileSchema = z.object({
  id: z.enum(['gemini-primary', 'gemini-alternate', 'openai', 'anthropic']),
  provider: z.enum(['gemini', 'openai', 'anthropic']),
  configured: z.boolean(),
  enabled: z.boolean(),
  model: z.string().max(100).nullable(),
  source: z.enum(['vault', 'environment']).nullable().optional(),
});
const availabilitySchema = z
  .object({
    ai_enabled: z.boolean(),
    account_limit: z.number().int().min(1).max(10),
    global_limit: z.number().int().min(1).max(100),
    profiles: z.array(profileSchema).length(aiProfiles.length),
  })
  .refine(({ profiles }) =>
    aiProfiles.every(
      (expected) =>
        profiles.filter((item) => item.id === expected.id && item.provider === expected.provider).length ===
        1,
    ),
  );
export type AiAvailability = z.infer<typeof availabilitySchema>;

async function accessToken(expectedUserId: string): Promise<string> {
  if (!cloudClient) throw new Error('Sign in to use the AI assistant.');
  const { data, error } = await cloudClient.auth.getSession();
  if (error || !data.session?.access_token || data.session.user.id !== expectedUserId) {
    throw new Error('Your session changed. Please sign in again and review your request.');
  }
  return data.session.access_token;
}

async function readResponse(response: Response): Promise<Record<string, unknown>> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('The AI assistant endpoint is not available in this environment.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('The assistant returned an invalid response.');
  }
  const result = payload as Record<string, unknown>;
  if (!response.ok) {
    const message = typeof result.error === 'string' ? result.error : 'The assistant request failed.';
    if (response.status === 409) throw new AssistantModelChanged(message);
    throw new Error(message);
  }
  return result;
}

export async function getAssistantAvailability(expectedUserId: string): Promise<AiAvailability> {
  const token = await accessToken(expectedUserId);
  let response: Response;
  try {
    response = await fetch('/api/assistant', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
  } catch {
    throw new Error('Could not check AI model availability.');
  }
  const result = availabilitySchema.safeParse(await readResponse(response));
  if (!result.success) throw new Error('AI model availability could not be verified.');
  return result.data;
}

export async function requestAssistant(
  question: string,
  context: string,
  expectedUserId: string,
  profile: AiProfileId,
  expectedModel: string,
): Promise<{ answer: string; remaining: number | null; model: string }> {
  if (!assistantRequestFits(question, context, profile, expectedModel)) {
    throw new Error(
      'This request is too large or the model is unavailable. Review the request and try again.',
    );
  }
  const token = await accessToken(expectedUserId);
  let response: Response;
  try {
    response = await fetch('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ question, context, consent: true, profile, expectedModel }),
    });
  } catch {
    throw new Error('Could not reach the AI assistant. Please try again later.');
  }
  const result = await readResponse(response);
  if (
    typeof result.answer !== 'string' ||
    !result.answer.trim() ||
    result.answer.length > 12_000 ||
    result.profile !== profile ||
    result.model !== expectedModel
  ) {
    throw new Error('The assistant returned an invalid response.');
  }
  return {
    answer: result.answer,
    model: result.model,
    remaining:
      typeof result.remaining === 'number' && Number.isInteger(result.remaining) && result.remaining >= 0
        ? result.remaining
        : null,
  };
}
