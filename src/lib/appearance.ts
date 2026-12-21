import { z } from 'zod';

export const APPEARANCE_STORAGE_KEY = 'mythos-codex.appearance.v1';
export const MAX_APPEARANCE_FILE_BYTES = 32_768;
export const MAX_CUSTOM_CSS_LENGTH = 12_000;

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i);
export const appearanceSchema = z
  .object({
    version: z.literal(1),
    colors: z
      .object({
        canvas: hexColor,
        surface: hexColor,
        text: hexColor,
        accent: hexColor,
      })
      .strict(),
    typeface: z.enum(['editorial', 'modern', 'classic', 'system']),
    density: z.enum(['balanced', 'compact', 'spacious']),
    corners: z.enum(['classic', 'crisp', 'rounded']),
    width: z.enum(['wide', 'focused']),
    motion: z.enum(['full', 'gentle', 'off']),
    motionSpeed: z.enum(['snappy', 'balanced', 'slow']),
    artwork: z.enum(['realm', 'ruins', 'keeper', 'none']),
    glow: z.boolean(),
    customCss: z.string().max(MAX_CUSTOM_CSS_LENGTH),
  })
  .strict();

export type Appearance = z.infer<typeof appearanceSchema>;
export type AppearanceColors = Appearance['colors'];

export const APPEARANCE_PRESETS: {
  id: string;
  name: string;
  description: string;
  colors: AppearanceColors;
}[] = [
  {
    id: 'atlas',
    name: 'Midnight Atlas',
    description: 'The original archive',
    colors: { canvas: '#0c0e14', surface: '#181b22', text: '#f0ece6', accent: '#d2b17e' },
  },
  {
    id: 'moonstone',
    name: 'Moonstone',
    description: 'Violet after dark',
    colors: { canvas: '#100e19', surface: '#201b2e', text: '#f3edf9', accent: '#c7a8ed' },
  },
  {
    id: 'evergreen',
    name: 'Evergreen',
    description: 'A quiet, verdant study',
    colors: { canvas: '#0c1614', surface: '#192925', text: '#edf6ef', accent: '#a6d5b7' },
  },
  {
    id: 'ember',
    name: 'Ember',
    description: 'Warm candlelit pages',
    colors: { canvas: '#191010', surface: '#2b1d1c', text: '#f8eeea', accent: '#e2a695' },
  },
  {
    id: 'parchment',
    name: 'Parchment',
    description: 'A brighter reading room',
    colors: { canvas: '#f0ede5', surface: '#fffdf8', text: '#24252b', accent: '#765022' },
  },
];

export const DEFAULT_APPEARANCE: Appearance = {
  version: 1,
  colors: { ...APPEARANCE_PRESETS[0].colors },
  typeface: 'editorial',
  density: 'balanced',
  corners: 'classic',
  width: 'wide',
  motion: 'full',
  motionSpeed: 'balanced',
  artwork: 'realm',
  glow: true,
  customCss: '',
};

export function parseAppearance(value: unknown): Appearance {
  return appearanceSchema.parse(value);
}

export function matchingPreset(colors: AppearanceColors): string | null {
  return (
    APPEARANCE_PRESETS.find((preset) =>
      (Object.keys(preset.colors) as (keyof AppearanceColors)[]).every(
        (key) => preset.colors[key].toLowerCase() === colors[key].toLowerCase(),
      ),
    )?.id || null
  );
}

function linearChannel(value: number) {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

export function luminance(color: string): number {
  const values = color.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!values) return 0;
  return (
    0.2126 * linearChannel(Number.parseInt(values[1], 16)) +
    0.7152 * linearChannel(Number.parseInt(values[2], 16)) +
    0.0722 * linearChannel(Number.parseInt(values[3], 16))
  );
}

export function contrastRatio(first: string, second: string): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

// Custom CSS is deliberately a limited, local styling language. It can change
// typography, colors, spacing and layout, but cannot import or request remote
// resources, define custom properties, create content, or override motion safety
// with !important. Reconstructing rules prevents uninspected nested CSS from
// reaching the document. Users must still trust CSS: it can hide interface text.
const unsafeCss =
  /@|\\|\/\*|\*\/|<|!\s*important|(?:url|image|image-set|cross-fade|element|paint|src|attr|var|expression)\s*\(|(?:https?|data|file|javascript)\s*:/i;
const allowedProperty =
  /^(?:color|background-color|opacity|box-shadow|text-shadow|outline(?:-(?:color|style|width|offset))?|border(?:-(?:top|right|bottom|left|block|inline))?(?:-(?:color|style|width))?|border-radius|border-(?:top-left|top-right|bottom-left|bottom-right)-radius|font(?:-family|-size|-style|-weight|-stretch)?|line-height|letter-spacing|word-spacing|text-align|text-decoration(?:-color|-line|-style|-thickness)?|text-transform|text-overflow|white-space|overflow-wrap|word-break|margin(?:-(?:top|right|bottom|left|block|inline))?|padding(?:-(?:top|right|bottom|left|block|inline))?|gap|row-gap|column-gap|display|grid-template-columns|grid-template-rows|align-items|align-self|justify-content|justify-self|flex(?:-direction|-wrap|-grow|-shrink|-basis)?|width|height|min-width|min-height|max-width|max-height)$/;

export function sanitizeCustomCss(css: string): string {
  if (!css.trim()) return '';
  if (css.length > MAX_CUSTOM_CSS_LENGTH) throw new Error('Custom CSS is too long.');
  if (unsafeCss.test(css)) {
    throw new Error(
      'Custom CSS cannot use imports, URLs, escapes, variables, generated content, or !important.',
    );
  }
  if (typeof CSSStyleSheet === 'undefined') throw new Error('Custom CSS is not supported by this browser.');
  let sheet: CSSStyleSheet;
  try {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
  } catch {
    throw new Error('Could not read that CSS. Check its selectors and declarations.');
  }
  if (!sheet.cssRules.length || sheet.cssRules.length > 80) {
    throw new Error('Use between 1 and 80 ordinary CSS rules.');
  }
  const output: string[] = [];
  for (const rule of Array.from(sheet.cssRules)) {
    if (rule.type !== CSSRule.STYLE_RULE)
      throw new Error('Only ordinary style rules are allowed, not at-rules.');
    const styleRule = rule as CSSStyleRule;
    if ('cssRules' in styleRule && styleRule.cssRules.length) {
      throw new Error('Nested CSS rules are not supported.');
    }
    const declarations: string[] = [];
    for (const property of Array.from(styleRule.style)) {
      const value = styleRule.style.getPropertyValue(property);
      if (
        !allowedProperty.test(property) ||
        unsafeCss.test(value) ||
        styleRule.style.getPropertyPriority(property)
      ) {
        throw new Error(`The CSS property “${property}” is not supported in custom styles.`);
      }
      declarations.push(`${property}: ${value};`);
    }
    if (!declarations.length) throw new Error('Each CSS rule needs at least one supported declaration.');
    output.push(`${styleRule.selectorText} { ${declarations.join(' ')} }`);
  }
  return output.join('\n');
}

export function allowsExpressiveMotion(): boolean {
  return (
    document.documentElement.dataset.motion === 'full' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function allowsSmoothMotion(): boolean {
  return (
    document.documentElement.dataset.motion !== 'off' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
