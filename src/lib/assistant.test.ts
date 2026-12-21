import { describe, expect, it } from 'vitest';
import { assistantRequestFits } from './assistant';

describe('assistant request limits', () => {
  it('checks the same character limits as the server', () => {
    expect(assistantRequestFits('q'.repeat(2000), 'c'.repeat(6500), 'openai', 'gpt-test')).toBe(true);
    expect(assistantRequestFits('q'.repeat(2001), '', 'openai', 'gpt-test')).toBe(false);
    expect(assistantRequestFits('q', 'c'.repeat(6501), 'openai', 'gpt-test')).toBe(false);
    expect(assistantRequestFits('q', '', 'openai', '')).toBe(false);
    expect(assistantRequestFits('q', '', 'openai', 'm'.repeat(101))).toBe(false);
  });

  it('counts UTF-8 bytes after JSON escaping, not just characters', () => {
    expect(assistantRequestFits('🌟'.repeat(1000), '🌟'.repeat(2500), 'gemini-primary', 'gemini-test')).toBe(
      true,
    );
    expect(
      assistantRequestFits('\u0001'.repeat(2000), '\u0001'.repeat(6500), 'gemini-primary', 'gemini-test'),
    ).toBe(false);
  });
});
