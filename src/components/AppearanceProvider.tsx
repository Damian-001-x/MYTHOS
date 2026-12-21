import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
  contrastRatio,
  luminance,
  matchingPreset,
  parseAppearance,
  sanitizeCustomCss,
  type Appearance,
} from '../lib/appearance';

type InitialAppearance = { appearance: Appearance; message: string; safeMode: boolean };
type AppearanceContextValue = {
  appearance: Appearance;
  storageMessage: string;
  safeMode: boolean;
  save: (next: Appearance) => void;
};

const AppearanceContext = createContext<AppearanceContextValue | null>(null);
const fontStacks: Record<Appearance['typeface'], { body: string; heading: string }> = {
  editorial: { body: "'DM Sans', sans-serif", heading: "'Cormorant Garamond', Georgia, serif" },
  modern: { body: "'DM Sans', sans-serif", heading: "'DM Sans', sans-serif" },
  classic: { body: 'Georgia, serif', heading: 'Georgia, serif' },
  system: { body: 'system-ui, sans-serif', heading: 'system-ui, sans-serif' },
};
const artwork: Record<Appearance['artwork'], string> = {
  realm: 'url("/images/realm-hero.webp")',
  ruins: 'url("/images/realm-card.webp")',
  keeper: 'url("/images/keeper.webp")',
  none: 'none',
};
let paletteFrame = 0;

function validated(value: unknown): Appearance {
  const next = parseAppearance(value);
  sanitizeCustomCss(next.customCss);
  return next;
}

export function readInitialAppearance(): InitialAppearance {
  const safeMode = new URLSearchParams(window.location.search).get('safe-appearance') === '1';
  if (safeMode) return { appearance: DEFAULT_APPEARANCE, message: '', safeMode };
  try {
    const saved = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    return {
      appearance: saved ? validated(JSON.parse(saved)) : DEFAULT_APPEARANCE,
      message: '',
      safeMode,
    };
  } catch {
    return {
      appearance: DEFAULT_APPEARANCE,
      message:
        'Saved appearance could not be read. Defaults are shown; the saved value has not been changed.',
      safeMode,
    };
  }
}

export function applyAppearance(appearance: Appearance) {
  const css = sanitizeCustomCss(appearance.customCss);
  const root = document.documentElement;
  const { canvas, surface, text, accent } = appearance.colors;
  const previousCanvas = root.style.getPropertyValue('--appearance-canvas');
  const colorsChanged =
    Boolean(previousCanvas) &&
    (previousCanvas !== canvas ||
      root.style.getPropertyValue('--appearance-surface') !== surface ||
      root.style.getPropertyValue('--appearance-text') !== text ||
      root.style.getPropertyValue('--appearance-accent') !== accent);
  if (colorsChanged) {
    // Text and surfaces must switch together rather than passing through an
    // unreadable intermediate contrast during a dark-to-light palette change.
    root.dataset.paletteUpdating = 'true';
    cancelAnimationFrame(paletteFrame);
    paletteFrame = requestAnimationFrame(() => {
      paletteFrame = requestAnimationFrame(() => {
        delete root.dataset.paletteUpdating;
      });
    });
  }
  root.style.setProperty('--appearance-canvas', canvas);
  root.style.setProperty('--appearance-surface', surface);
  root.style.setProperty('--appearance-text', text);
  root.style.setProperty('--appearance-accent', accent);
  root.style.setProperty(
    '--appearance-on-accent',
    contrastRatio(accent, '#111111') >= contrastRatio(accent, '#ffffff') ? '#111111' : '#ffffff',
  );
  root.style.setProperty('--appearance-body-font', fontStacks[appearance.typeface].body);
  root.style.setProperty('--appearance-heading-font', fontStacks[appearance.typeface].heading);
  root.style.setProperty('--appearance-artwork', artwork[appearance.artwork]);
  root.dataset.customPalette = matchingPreset(appearance.colors) === 'atlas' ? 'false' : 'true';
  root.dataset.appearanceScheme = luminance(canvas) > 0.45 ? 'light' : 'dark';
  root.dataset.typeface = appearance.typeface;
  root.dataset.density = appearance.density;
  root.dataset.corners = appearance.corners;
  root.dataset.contentWidth = appearance.width;
  root.dataset.motion = appearance.motion;
  root.dataset.motionSpeed = appearance.motionSpeed;
  root.dataset.glow = appearance.glow ? 'on' : 'off';
  root.style.colorScheme = root.dataset.appearanceScheme;

  let style = document.getElementById('mythos-custom-appearance');
  if (!style) {
    style = document.createElement('style');
    style.id = 'mythos-custom-appearance';
    document.head.append(style);
  }
  style.textContent = css;
}

export function AppearanceProvider({
  initial,
  children,
}: {
  initial: InitialAppearance;
  children: ReactNode;
}) {
  const [appearance, setAppearance] = useState(initial.appearance);
  const [storageMessage, setStorageMessage] = useState(initial.message);

  function save(value: Appearance) {
    const next = validated(value);
    applyAppearance(next);
    setAppearance(next);
    try {
      window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(next));
      setStorageMessage('');
    } catch {
      setStorageMessage(
        'Appearance changed for this tab, but browser storage is unavailable. Export it to keep a copy.',
      );
    }
  }

  useEffect(() => {
    if (initial.safeMode) return;
    function sync(event: StorageEvent) {
      if (event.key !== APPEARANCE_STORAGE_KEY) return;
      try {
        const next = event.newValue ? validated(JSON.parse(event.newValue)) : DEFAULT_APPEARANCE;
        applyAppearance(next);
        setAppearance(next);
        setStorageMessage('');
      } catch {
        setStorageMessage('Another tab supplied an invalid appearance. Your current appearance was kept.');
      }
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [initial.safeMode]);

  return (
    <AppearanceContext.Provider value={{ appearance, storageMessage, safeMode: initial.safeMode, save }}>
      {children}
    </AppearanceContext.Provider>
  );
}

export function useAppearance(): AppearanceContextValue {
  const context = useContext(AppearanceContext);
  if (!context) throw new Error('Appearance controls require an AppearanceProvider.');
  return context;
}
