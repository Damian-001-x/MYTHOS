import { useEffect, useRef, useState, type FormEvent, type PointerEvent, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowRight,
  BookOpen,
  Check,
  Eye,
  EyeOff,
  Layers3,
  Link2,
  LoaderCircle,
  LockKeyhole,
  Sparkles,
} from 'lucide-react';
import { allowsExpressiveMotion, allowsSmoothMotion } from '../lib/appearance';
import { cloudClient } from '../lib/cloud';
import { MythosMark } from './Visuals';

type AuthMode = 'signin' | 'signup' | 'reset';

export function OpeningScreen() {
  return (
    <main className="opening-screen" role="status" aria-live="polite">
      <div className="opening-emblem" aria-hidden="true">
        <span className="opening-orbit" />
        <MythosMark size={68} />
      </div>
      <p className="opening-brand">
        MYTHOS <span>CODEX</span>
      </p>
      <p className="opening-caption">
        Opening the archive<span className="opening-dots">…</span>
      </p>
    </main>
  );
}

function PasswordField({
  value,
  onChange,
  label,
  newPassword,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  newPassword: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <label className="landing-field">
      <span>{label}</span>
      <span className="landing-password">
        <input
          type={visible ? 'text' : 'password'}
          autoComplete={newPassword ? 'new-password' : 'current-password'}
          minLength={newPassword ? 8 : undefined}
          maxLength={256}
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={newPassword ? 'At least 8 characters' : 'Your password'}
        />
        <button
          type="button"
          className="landing-password-toggle"
          aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </span>
    </label>
  );
}

export function RecoveryScreen({
  onDone,
  assistantAction,
}: {
  onDone: () => void;
  assistantAction?: ReactNode;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cloudClient || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await cloudClient.auth.updateUser({ password });
      if (result.error) throw result.error;
      setPassword('');
      onDone();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update your password.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="recovery-screen">
      {assistantAction}
      <div className="auth-card recovery-card">
        <div className="auth-card-mark">
          <MythosMark size={36} />
        </div>
        <p className="landing-kicker">ACCOUNT RECOVERY</p>
        <h1>Choose a new password.</h1>
        <p className="auth-intro">Your archive will be waiting when you’re ready.</p>
        <form className="landing-form" onSubmit={(event) => void submit(event)}>
          <PasswordField value={password} onChange={setPassword} label="New password" newPassword />
          {error && (
            <p className="landing-feedback error" role="alert">
              {error}
            </p>
          )}
          <button className="landing-primary progress-button" type="submit" disabled={busy} aria-busy={busy}>
            {busy ? (
              <>
                <LoaderCircle className="spin" size={17} /> Updating password…
              </>
            ) : (
              <>
                Update password <ArrowRight size={17} />
              </>
            )}
          </button>
        </form>
      </div>
    </main>
  );
}

export function Landing({ onGuest, assistantAction }: { onGuest: () => void; assistantAction?: ReactNode }) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const authRef = useRef<HTMLElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = 'Mythos Codex · The Grand Archive of Worlds';
  }, []);

  function chooseMode(next: AuthMode, focus = false) {
    setMode(next);
    setMessage('');
    setIsError(false);
    setPassword('');
    if (focus) {
      authRef.current?.scrollIntoView({
        behavior: allowsSmoothMotion() ? 'smooth' : 'auto',
        block: 'center',
      });
      window.setTimeout(() => emailRef.current?.focus({ preventScroll: true }), 250);
    }
  }

  function moveMagnet(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType !== 'mouse' || !allowsExpressiveMotion()) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, (event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2)));
    const y = Math.max(-1, Math.min(1, (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2)));
    event.currentTarget.style.setProperty('--magnet-x', `${(x * 3).toFixed(1)}px`);
    event.currentTarget.style.setProperty('--magnet-y', `${(y * 2).toFixed(1)}px`);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cloudClient || working) return;
    setWorking(true);
    setMessage('');
    setIsError(false);
    try {
      if (mode === 'reset') {
        const { error } = await cloudClient.auth.resetPasswordForEmail(email.trim());
        if (error) throw error;
        setMessage('If this address can receive a reset email, check your inbox for the next step.');
      } else if (mode === 'signup') {
        const { data, error } = await cloudClient.auth.signUp({ email: email.trim(), password });
        if (error) throw error;
        setPassword('');
        if (!data.session) setMessage('Check your inbox to confirm your email before signing in.');
      } else {
        const { error } = await cloudClient.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        setPassword('');
      }
    } catch (reason) {
      setIsError(true);
      setMessage(reason instanceof Error ? reason.message : 'Something went wrong. Please try again.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="landing-page">
      <a className="skip-link" href="#landing-content">
        Skip to content
      </a>
      <header className="landing-nav">
        <a className="landing-logo" href="#landing-content" aria-label="MYTHOS CODEX home">
          <MythosMark size={38} />
          <span>
            <strong>MYTHOS</strong> <small>CODEX</small>
          </span>
        </a>
        <nav aria-label="Welcome navigation" className="landing-nav-links">
          {assistantAction}
          <a href="#inside">Explore the Codex</a>
          <button type="button" onClick={() => chooseMode('signin', true)}>
            Sign in
          </button>
          <button type="button" className="landing-nav-cta" onClick={() => chooseMode('signup', true)}>
            Begin your story <ArrowRight size={14} />
          </button>
        </nav>
      </header>

      <main id="landing-content">
        <section className="landing-hero">
          <div className="landing-hero-art" aria-hidden="true" />
          <div className="landing-hero-inner">
            <div className="landing-copy">
              <p className="landing-kicker">
                <span>✦</span> THE GRAND ARCHIVE OF WORLDS
              </p>
              <h1>
                Every world
                <br />
                <em>deserves to be</em>
                <br />
                remembered<span>.</span>
              </h1>
              <p className="landing-lede">
                A home for the characters, places, and stories that live in your imagination. Give your world
                a place to become real.
              </p>
              <div className="landing-hero-actions">
                <button
                  type="button"
                  className="landing-primary landing-hero-cta"
                  onClick={() => chooseMode('signup', true)}
                  onPointerMove={moveMagnet}
                  onPointerLeave={(event) => {
                    event.currentTarget.style.removeProperty('--magnet-x');
                    event.currentTarget.style.removeProperty('--magnet-y');
                  }}
                >
                  <span className="magnetic-content">
                    Begin your archive <ArrowRight size={17} />
                  </span>
                </button>
                <a href="#inside" className="landing-discover">
                  Discover the Codex <ArrowDown size={15} />
                </a>
              </div>
              <div className="landing-trust">
                <LockKeyhole size={14} /> Your worlds are private by default.
              </div>
            </div>

            <div className="landing-portrait" aria-hidden="true">
              <span className="landing-portrait-orbit" />
              <span className="landing-portrait-diamond" />
              <span className="landing-portrait-image" />
              <span className="landing-portrait-star">✧</span>
              <span className="landing-portrait-caption">VOLUME I &nbsp; / &nbsp; THE LIVING ARCHIVE</span>
            </div>

            <section className="auth-card" ref={authRef} aria-labelledby="auth-heading">
              <div className="auth-card-mark">
                <MythosMark size={36} />
              </div>
              <p className="landing-kicker">YOUR WORLD AWAITS</p>
              <h2 id="auth-heading">
                {mode === 'signup'
                  ? 'Begin your story.'
                  : mode === 'reset'
                    ? 'Find your way back.'
                    : 'Welcome, Archivist.'}
              </h2>
              <p className="auth-intro">
                {mode === 'signup'
                  ? 'Create an account to keep your worlds close.'
                  : mode === 'reset'
                    ? 'We’ll help you recover access to your account.'
                    : 'Sign in to continue building your world.'}
              </p>
              {mode !== 'reset' && (
                <div
                  className={`auth-tabs ${mode === 'signup' ? 'signup' : ''}`}
                  role="group"
                  aria-label="Account action"
                >
                  <button type="button" aria-pressed={mode === 'signin'} onClick={() => chooseMode('signin')}>
                    Sign in
                  </button>
                  <button type="button" aria-pressed={mode === 'signup'} onClick={() => chooseMode('signup')}>
                    Create account
                  </button>
                </div>
              )}
              {!cloudClient ? (
                <p className="landing-feedback" role="status">
                  Accounts are not configured here. You can still use the local archive.
                </p>
              ) : (
                <form className="landing-form" onSubmit={(event) => void submit(event)}>
                  <label className="landing-field">
                    <span>Email address</span>
                    <input
                      ref={emailRef}
                      type="email"
                      autoComplete="email"
                      required
                      maxLength={254}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="you@example.com"
                    />
                  </label>
                  {mode !== 'reset' && (
                    <PasswordField
                      value={password}
                      onChange={setPassword}
                      label="Password"
                      newPassword={mode === 'signup'}
                    />
                  )}
                  {mode === 'signin' && (
                    <button className="landing-forgot" type="button" onClick={() => chooseMode('reset')}>
                      Forgot password?
                    </button>
                  )}
                  {message && (
                    <p
                      className={`landing-feedback ${isError ? 'error' : 'success'}`}
                      role={isError ? 'alert' : 'status'}
                    >
                      {!isError && <Check size={15} />}
                      {message}
                    </p>
                  )}
                  <button
                    className="landing-primary landing-submit progress-button"
                    type="submit"
                    disabled={working}
                    aria-busy={working}
                  >
                    {working ? (
                      <>
                        <LoaderCircle className="spin" size={17} />{' '}
                        {mode === 'reset'
                          ? 'Sending request…'
                          : mode === 'signup'
                            ? 'Creating account…'
                            : 'Signing in…'}
                      </>
                    ) : (
                      <>
                        {mode === 'signup'
                          ? 'Create my account'
                          : mode === 'reset'
                            ? 'Send reset link'
                            : 'Enter the Codex'}{' '}
                        <ArrowRight size={17} />
                      </>
                    )}
                  </button>
                  {mode === 'reset' && (
                    <button type="button" className="landing-back" onClick={() => chooseMode('signin')}>
                      Back to sign in
                    </button>
                  )}
                </form>
              )}
              <div className="auth-divider">
                <span /> OR <span />
              </div>
              <button type="button" className="landing-guest" onClick={onGuest}>
                Continue with a local archive <ArrowRight size={15} />
              </button>
              <a className="landing-guest landing-discover" href="#discover">
                Explore public universes <ArrowRight size={15} />
              </a>
              <p className="auth-footnote">
                Your local archive stays on this browser. Signing in never uploads it without your permission.
              </p>
            </section>
          </div>
          <div className="landing-hero-bottom">
            <span>EST. IN YOUR IMAGINATION</span>
            <span>SCROLL TO EXPLORE ↓</span>
          </div>
        </section>

        <section className="landing-features" id="inside">
          <div className="landing-section-heading">
            <div>
              <p className="landing-kicker">A PLACE FOR EVERYTHING</p>
              <h2>
                Built for worlds <em>with depth.</em>
              </h2>
            </div>
            <p>
              From the first spark to the smallest detail, keep every thread of your universe beautifully
              connected.
            </p>
          </div>
          <div className="landing-feature-grid">
            <article>
              <span className="feature-number">01 / THE ARCHIVE</span>
              <BookOpen size={23} />
              <h3>Every story, in its place.</h3>
              <p>Give characters, realms, artifacts and lore a home that grows with your imagination.</p>
            </article>
            <article>
              <span className="feature-number">02 / THE CONNECTIONS</span>
              <Link2 size={23} />
              <h3>See the threads between.</h3>
              <p>
                Connect people, places and events to reveal the relationships that make a world feel alive.
              </p>
            </article>
            <article>
              <span className="feature-number">03 / YOUR WORLD</span>
              <Layers3 size={23} />
              <h3>Made to be yours.</h3>
              <p>Keep a private archive, build at your own pace, and take a backup whenever you need one.</p>
            </article>
          </div>
          <div className="landing-endnote">
            <Sparkles size={17} />
            <span>YOUR WORLD IS WORTH REMEMBERING</span>
            <Sparkles size={17} />
          </div>
        </section>
      </main>
      <footer className="landing-footer">
        <span>© MYTHOS CODEX</span>
        <span>THE GRAND ARCHIVE OF WORLDS</span>
        <button type="button" onClick={() => chooseMode('signin', true)}>
          Return to sign in ↑
        </button>
      </footer>
    </div>
  );
}
