import { definitions, isProfile, validModel } from '../supabase/functions/_shared/assistant-core.js';
export {
  generateSuggestion,
  isProfile,
  providerErrorMessages,
  safeProviderFailure,
  validModel,
  workerErrorMessages,
} from '../supabase/functions/_shared/assistant-core.js';

// Server environment values stay here; the Edge worker never imports them.
export function selectedConfiguration(id, slots) {
  if (!isProfile(id)) return null;
  const definition = definitions[id];
  const slot = slots?.[definition.provider];
  // A saved slot takes precedence for the whole provider. A missing alternate
  // model stays unavailable rather than silently reverting to environment vars.
  if (slot?.has_key) {
    const model = id === 'gemini-alternate' ? slot.alternate_model : slot.model;
    return validModel(definition.provider, model) ? { ...definition, model, source: 'vault' } : null;
  }
  const key = process.env[definition.keyVariable]?.trim();
  const model = process.env[definition.modelVariable]?.trim();
  if (!key || !validModel(definition.provider, model)) return null;
  return { ...definition, key, model, source: 'environment' };
}

export function availableProfiles(policy) {
  return Object.entries(definitions).map(([id, definition]) => {
    const config = selectedConfiguration(id, policy.slots);
    return {
      id,
      provider: definition.provider,
      label: definition.label,
      configured: Boolean(config),
      enabled: policy.providers[definition.provider],
      model: config?.model ?? null,
      source: policy.slots?.[definition.provider]?.has_key ? 'vault' : (config?.source ?? null),
    };
  });
}
