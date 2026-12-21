import { cloudClient } from './cloud';

export async function requestAssistant(
  question: string,
  context: string,
  expectedUserId: string,
): Promise<{ answer: string; remaining: number | null }> {
  if (!cloudClient) throw new Error('Sign in to use the AI assistant.');
  const { data, error } = await cloudClient.auth.getSession();
  if (error || !data.session?.access_token || data.session.user.id !== expectedUserId) {
    throw new Error('Your session changed. Please sign in again and review your request.');
  }
  let response: Response;
  try {
    response = await fetch('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify({ question, context, consent: true }),
    });
  } catch {
    throw new Error('Could not reach the AI assistant. Please try again later.');
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('The AI assistant endpoint is not available in this environment.');
  }
  if (!payload || typeof payload !== 'object') throw new Error('The assistant returned an invalid response.');
  const result = payload as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof result.error === 'string' ? result.error : 'The assistant request failed.');
  }
  if (typeof result.answer !== 'string' || !result.answer || result.answer.length > 12_000) {
    throw new Error('The assistant returned an invalid response.');
  }
  return {
    answer: result.answer,
    remaining:
      typeof result.remaining === 'number' && Number.isInteger(result.remaining) ? result.remaining : null,
  };
}
