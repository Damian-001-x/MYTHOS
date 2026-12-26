import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowDownToLine,
  Code2,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  APPEARANCE_PRESETS,
  DEFAULT_APPEARANCE,
  MAX_APPEARANCE_FILE_BYTES,
  MAX_CUSTOM_CSS_LENGTH,
  contrastRatio,
  matchingPreset,
  parseAppearance,
  sanitizeCustomCss,
  type Appearance,
  type AppearanceColors,
} from '../lib/appearance';
import { useAppearance } from './AppearanceProvider';

const colorFields: { key: keyof AppearanceColors; label: string; hint: string }[] = [
  { key: 'accent', label: 'Accent', hint: 'Highlights and primary actions' },
  { key: 'canvas', label: 'Canvas', hint: 'The background behind your archive' },
  { key: 'surface', label: 'Surfaces', hint: 'Cards, menus, and dialogs' },
  { key: 'text', label: 'Text', hint: 'Main reading color' },
];

export function AppearanceStudio() {
  const { appearance, storageMessage, safeMode, save } = useAppearance();
  const [cssDraft, setCssDraft] = useState(appearance.customCss);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const importRef = useRef<HTMLInputElement>(null);
  const preset = matchingPreset(appearance.colors);
  const textContrast = Math.min(
    contrastRatio(appearance.colors.text, appearance.colors.canvas),
    contrastRatio(appearance.colors.text, appearance.colors.surface),
  );
  const accentContrast = Math.min(
    contrastRatio(appearance.colors.accent, appearance.colors.canvas),
    contrastRatio(appearance.colors.accent, appearance.colors.surface),
  );

  useEffect(() => setCssDraft(appearance.customCss), [appearance.customCss]);

  function change<K extends keyof Appearance>(key: K, value: Appearance[K]) {
    save({ ...appearance, [key]: value });
    setError('');
    setFeedback('');
  }

  function chooseColors(colors: AppearanceColors) {
    change('colors', { ...colors });
  }

  function applyCss() {
    try {
      sanitizeCustomCss(cssDraft);
      save({ ...appearance, customCss: cssDraft });
      setError('');
      setFeedback(cssDraft.trim() ? 'Custom styles applied on this browser.' : 'Custom styles removed.');
    } catch (reason) {
      setFeedback('');
      setError(reason instanceof Error ? reason.message : 'Could not apply those styles.');
    }
  }

  function exportAppearance() {
    const content = JSON.stringify(appearance, null, 2);
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'mythos-appearance.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setError('');
    setFeedback('Appearance exported. This file does not contain your archive.');
  }

  async function importAppearance(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_APPEARANCE_FILE_BYTES)
        throw new Error('Appearance files must be 32 KB or smaller.');
      const contents = await file.text();
      if (new TextEncoder().encode(contents).length > MAX_APPEARANCE_FILE_BYTES)
        throw new Error('Appearance files must be 32 KB or smaller.');
      const next = parseAppearance(JSON.parse(contents));
      sanitizeCustomCss(next.customCss);
      if (
        !window.confirm(
          'Replace this browser’s appearance with the imported settings? Only import custom styles you trust; they can hide interface text.',
        )
      )
        return;
      save(next);
      setCssDraft(next.customCss);
      setError('');
      setFeedback('Appearance imported on this browser.');
    } catch {
      setFeedback('');
      setError(
        'That is not a valid MYTHOS appearance file, or it contains unsupported CSS. Nothing was changed.',
      );
    }
  }

  function resetAppearance() {
    if (!window.confirm('Reset appearance on this browser? Your archive and account will not be changed.'))
      return;
    save({ ...DEFAULT_APPEARANCE, colors: { ...DEFAULT_APPEARANCE.colors } });
    setCssDraft('');
    setError('');
    setFeedback('Default appearance restored.');
  }

  return (
    <section className="settings-card appearance-studio" aria-labelledby="appearance-title" id="appearance">
      <div className="appearance-intro">
        <div>
          <p className="eyebrow">
            <Sparkles size={13} aria-hidden="true" /> YOUR SPACE, YOUR RULES
          </p>
          <h2 id="appearance-title">
            Make the archive yours<span>.</span>
          </h2>
          <p>Shape the colors, atmosphere, type, layout, and motion of your whole experience.</p>
          <div className="appearance-local-note">Saved in this browser · No archive data is changed</div>
        </div>
        <div className="appearance-preview" aria-hidden="true">
          <div className="appearance-preview-window">
            <span className="appearance-preview-mark">✦</span>
            <div>
              <small>YOUR WORLD</small>
              <strong>Made to feel like home.</strong>
              <i />
            </div>
            <span className="appearance-preview-dot" />
          </div>
        </div>
      </div>

      <div className="appearance-section-heading">
        <div>
          <span>01 / THE PALETTE</span>
          <h3>Choose your atmosphere</h3>
        </div>
        <span className="appearance-live">
          <span /> LIVE PREVIEW
        </span>
      </div>
      <div className="appearance-presets" aria-label="Appearance presets">
        {APPEARANCE_PRESETS.map((item) => (
          <button
            type="button"
            key={item.id}
            className={`appearance-preset ${preset === item.id ? 'selected' : ''}`}
            aria-pressed={preset === item.id}
            onClick={() => chooseColors(item.colors)}
          >
            <span
              className="appearance-preset-swatch"
              style={{ backgroundColor: item.colors.canvas }}
              aria-hidden="true"
            >
              <span style={{ backgroundColor: item.colors.surface }} />
              <span style={{ backgroundColor: item.colors.accent }} />
              <span style={{ backgroundColor: item.colors.text }} />
            </span>
            <strong>{item.name}</strong>
            <small>{item.description}</small>
          </button>
        ))}
      </div>
      {!preset && (
        <p className="appearance-custom-label">
          <Palette size={14} /> Custom palette in use
        </p>
      )}
      {(textContrast < 4.5 || accentContrast < 4.5) && (
        <p className="appearance-warning" role="status">
          This palette may be difficult to read. Increase contrast between text, accent, and their
          backgrounds.
        </p>
      )}
      {storageMessage && (
        <p className="appearance-warning" role="alert">
          {storageMessage}
        </p>
      )}
      {safeMode && (
        <p className="appearance-warning" role="status">
          Safe appearance is active for this visit. Changes here will replace the saved appearance. When
          finished, remove <code>?safe-appearance=1</code> from the address.
        </p>
      )}

      <details className="appearance-details">
        <summary>
          <SlidersHorizontal size={17} />{' '}
          <span>
            Fine-tune your space<small>Colors, typography, layout, and animation</small>
          </span>
        </summary>
        <div className="appearance-details-body">
          <div className="appearance-control-heading">
            <span>02 / COLOR</span>
            <h3>Make it personal</h3>
            <p>Every change is previewed immediately.</p>
          </div>
          <div className="appearance-colors">
            {colorFields.map((field) => (
              <label className="appearance-color" key={field.key}>
                <input
                  type="color"
                  aria-label={field.label}
                  value={appearance.colors[field.key]}
                  onChange={(event) =>
                    chooseColors({ ...appearance.colors, [field.key]: event.target.value })
                  }
                />
                <span>
                  <strong>{field.label}</strong>
                  <small>{field.hint}</small>
                  <code>{appearance.colors[field.key].toUpperCase()}</code>
                </span>
              </label>
            ))}
          </div>

          <div className="appearance-control-heading">
            <span>03 / THE DETAILS</span>
            <h3>Set the mood</h3>
          </div>
          <div className="appearance-control-grid">
            <label className="field">
              <span>Typography</span>
              <select
                value={appearance.typeface}
                onChange={(event) => change('typeface', event.target.value as Appearance['typeface'])}
              >
                <option value="editorial">Editorial · serif headings</option>
                <option value="modern">Modern · sans serif</option>
                <option value="classic">Classic · bookish serif</option>
                <option value="system">System · device font</option>
              </select>
            </label>
            <label className="field">
              <span>Layout density</span>
              <select
                value={appearance.density}
                onChange={(event) => change('density', event.target.value as Appearance['density'])}
              >
                <option value="balanced">Balanced</option>
                <option value="compact">Compact</option>
                <option value="spacious">Spacious</option>
              </select>
            </label>
            <label className="field">
              <span>Corner style</span>
              <select
                value={appearance.corners}
                onChange={(event) => change('corners', event.target.value as Appearance['corners'])}
              >
                <option value="classic">Original</option>
                <option value="crisp">Crisp</option>
                <option value="rounded">Rounded</option>
              </select>
            </label>
            <label className="field">
              <span>Content width</span>
              <select
                value={appearance.width}
                onChange={(event) => change('width', event.target.value as Appearance['width'])}
              >
                <option value="wide">Wide canvas</option>
                <option value="focused">Focused reading</option>
              </select>
            </label>
            <label className="field">
              <span>Hero artwork</span>
              <select
                value={appearance.artwork}
                onChange={(event) => change('artwork', event.target.value as Appearance['artwork'])}
              >
                <option value="realm">The grand realm</option>
                <option value="ruins">Golden ruins</option>
                <option value="keeper">The keeper</option>
                <option value="none">No artwork</option>
              </select>
            </label>
            <label className="field">
              <span>Motion style</span>
              <select
                value={appearance.motion}
                onChange={(event) => change('motion', event.target.value as Appearance['motion'])}
              >
                <option value="full">Expressive</option>
                <option value="gentle">Gentle</option>
                <option value="off">Off</option>
              </select>
            </label>
            <label className="field">
              <span>Animation speed</span>
              <select
                value={appearance.motionSpeed}
                disabled={appearance.motion === 'off'}
                onChange={(event) => change('motionSpeed', event.target.value as Appearance['motionSpeed'])}
              >
                <option value="snappy">Snappy</option>
                <option value="balanced">Balanced</option>
                <option value="slow">Unhurried</option>
              </select>
            </label>
            <label className="appearance-toggle">
              <input
                type="checkbox"
                checked={appearance.glow}
                onChange={(event) => change('glow', event.target.checked)}
              />
              <span>
                <strong>Ambient glow</strong>
                <small>Soft light and decorative depth</small>
              </span>
            </label>
          </div>
          <p className="appearance-hint">
            Your device’s reduced-motion preference always takes priority. Artwork choices use bundled images,
            not external URLs.
          </p>
        </div>
      </details>

      <details className="appearance-details appearance-advanced">
        <summary>
          <Code2 size={17} />{' '}
          <span>
            Advanced styles &amp; portability<small>Local CSS, import, export, and reset</small>
          </span>
        </summary>
        <div className="appearance-details-body">
          <p className="appearance-hint">
            Use trusted CSS only: custom styles can hide important text or controls. Ordinary rules support
            colors, typography, borders, spacing, and layout; imports, URLs, at-rules, variables, and{' '}
            <code>!important</code> are blocked. Motion safety remains in effect.
          </p>
          <label className="field appearance-css">
            <span>Custom CSS</span>
            <textarea
              value={cssDraft}
              onChange={(event) => setCssDraft(event.target.value)}
              maxLength={MAX_CUSTOM_CSS_LENGTH}
              rows={6}
              spellCheck={false}
              placeholder={'.entry-card {\n  border-radius: 14px;\n}'}
            />
          </label>
          <div className="settings-actions appearance-css-actions">
            <button type="button" className="button button-subtle" onClick={applyCss}>
              Apply custom CSS
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setCssDraft('');
                save({ ...appearance, customCss: '' });
                setError('');
                setFeedback('Custom styles removed.');
              }}
            >
              Clear custom CSS
            </button>
          </div>
          <div className="appearance-separator" />
          <p className="appearance-hint">
            Appearance is local to this browser, not included in cloud sync or archive backups. Export a
            separate appearance file to use it elsewhere.
          </p>
          <div className="settings-actions">
            <button type="button" className="button button-subtle" onClick={exportAppearance}>
              <ArrowDownToLine size={15} /> Export appearance
            </button>
            <button type="button" className="button button-subtle" onClick={() => importRef.current?.click()}>
              <Upload size={15} /> Import appearance
            </button>
            <input
              ref={importRef}
              className="sr-only"
              type="file"
              tabIndex={-1}
              accept="application/json,.json"
              aria-label="Choose an appearance file"
              onChange={(event) => void importAppearance(event)}
            />
            <button type="button" className="button button-subtle" onClick={resetAppearance}>
              <RotateCcw size={15} /> Reset appearance
            </button>
          </div>
          <p className="appearance-hint">
            If custom styles hide this screen, open <code>/?safe-appearance=1#settings</code> on this origin
            to temporarily use defaults and reset them.
          </p>
        </div>
      </details>
      {error && (
        <p className="appearance-warning" role="alert">
          {error}
        </p>
      )}
      {feedback && (
        <p className="appearance-feedback" role="status">
          {feedback}
        </p>
      )}
    </section>
  );
}
