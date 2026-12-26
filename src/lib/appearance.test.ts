import { describe, expect, it } from 'vitest';
import {
  APPEARANCE_PRESETS,
  DEFAULT_APPEARANCE,
  MAX_CUSTOM_CSS_LENGTH,
  contrastRatio,
  luminance,
  matchingPreset,
  parseAppearance,
  sanitizeCustomCss,
} from './appearance';

describe('appearance preferences', () => {
  it('validates the defaults and matches each built-in palette', () => {
    expect(parseAppearance(DEFAULT_APPEARANCE)).toEqual(DEFAULT_APPEARANCE);
    for (const preset of APPEARANCE_PRESETS) {
      expect(matchingPreset(preset.colors)).toBe(preset.id);
      expect(contrastRatio(preset.colors.text, preset.colors.canvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(preset.colors.text, preset.colors.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(preset.colors.accent, preset.colors.canvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(preset.colors.accent, preset.colors.surface)).toBeGreaterThanOrEqual(4.5);
    }
    expect(matchingPreset({ ...DEFAULT_APPEARANCE.colors, accent: '#123456' })).toBeNull();
  });

  it('rejects invalid colors, unknown properties, unsupported versions, and oversized CSS', () => {
    expect(() =>
      parseAppearance({ ...DEFAULT_APPEARANCE, colors: { ...DEFAULT_APPEARANCE.colors, text: 'red' } }),
    ).toThrow();
    expect(() => parseAppearance({ ...DEFAULT_APPEARANCE, version: 2 })).toThrow();
    expect(() => parseAppearance({ ...DEFAULT_APPEARANCE, unexpected: 'value' })).toThrow();
    expect(() =>
      parseAppearance({ ...DEFAULT_APPEARANCE, customCss: 'x'.repeat(MAX_CUSTOM_CSS_LENGTH + 1) }),
    ).toThrow();
  });

  it('computes standard contrast and rejects unsafe CSS before parsing', () => {
    expect(luminance('#000000')).toBe(0);
    expect(luminance('#ffffff')).toBeCloseTo(1);
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21);
    expect(contrastRatio('#ffffff', '#ffffff')).toBe(1);
    expect(sanitizeCustomCss('')).toBe('');
    for (const css of [
      '@import "https://example.invalid/style.css";',
      'body { background: url(https://example.invalid/x); }',
      'body { color: var(--untrusted); }',
      'body { color: red !important; }',
      'body { color: r\\65 d; }',
      'body { color: red; /* comment */ }',
    ]) {
      expect(() => sanitizeCustomCss(css)).toThrow();
    }
  });
});
