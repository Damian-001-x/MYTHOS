import { useState, type FormEvent } from 'react';
import { Cloud, CloudUpload, RefreshCw } from 'lucide-react';
import type { CloudArchive } from '../hooks/useCloudArchive';

export function cloudStatus(cloud: CloudArchive, storageBlocked = false): string {
  if (!cloud.active) return 'Local workspace';
  if (storageBlocked) return 'Cloud sync paused';
  if (cloud.paused?.kind === 'conflict') return 'Cloud conflict';
  if (cloud.paused) return 'Cloud save failed';
  if (cloud.saving) return 'Saving to cloud…';
  if (cloud.dirty) return 'Waiting to save…';
  return 'Saved to cloud';
}

export function CloudSettings({ cloud, storageBlocked }: { cloud: CloudArchive; storageBlocked: boolean }) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [isError, setIsError] = useState(false);
  const disabled = working || cloud.busy || cloud.saving;

  async function run(action: () => Promise<string | void>) {
    setWorking(true);
    setFeedback('');
    setIsError(false);
    try {
      const message = await action();
      if (message) setFeedback(message);
    } catch (error) {
      setIsError(true);
      setFeedback(error instanceof Error ? error.message : 'Something went wrong. Please try again.');
    } finally {
      setWorking(false);
    }
  }

  function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((mode === 'signup' || cloud.passwordRecovery) && password.length < 8) {
      setIsError(true);
      setFeedback('Choose a password of at least 8 characters.');
      return;
    }
    void run(async () => {
      if (cloud.passwordRecovery) {
        await cloud.updatePassword(password);
        setPassword('');
        return 'Password updated.';
      }
      if (mode === 'signup') {
        const signedIn = await cloud.signUp(email, password);
        setPassword('');
        return signedIn ? 'Account created.' : 'Check your email to confirm your account before signing in.';
      }
      await cloud.signIn(email, password);
      setPassword('');
      return 'Signed in. Choose how to use your cloud archive below.';
    });
  }

  return (
    <section className="settings-card cloud-settings" aria-labelledby="cloud-heading">
      <div className="settings-title">
        <span className="settings-icon">
          <Cloud size={19} />
        </span>
        <div>
          <h2 id="cloud-heading">Account & private cloud</h2>
          <p>Keep separate universes in your account and sync across devices.</p>
        </div>
      </div>
      {!cloud.configured ? (
        <p className="settings-description">
          Cloud sync is not configured for this deployment. Your archive remains on this device.
        </p>
      ) : !cloud.authReady ? (
        <p className="settings-description" role="status">
          Checking your session…
        </p>
      ) : cloud.passwordRecovery || !cloud.session ? (
        <>
          <form className="cloud-auth" onSubmit={submitAuth}>
            {!cloud.passwordRecovery && (
              <label className="field">
                <span>Email address</span>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </label>
            )}
            <label className="field">
              <span>{cloud.passwordRecovery ? 'New password' : 'Password'}</span>
              <input
                type="password"
                autoComplete={
                  cloud.passwordRecovery || mode === 'signup' ? 'new-password' : 'current-password'
                }
                required
                minLength={cloud.passwordRecovery || mode === 'signup' ? 8 : undefined}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <div className="settings-actions">
              <button className="button button-gold" disabled={disabled} type="submit">
                {cloud.passwordRecovery
                  ? 'Update password'
                  : mode === 'signin'
                    ? 'Sign in'
                    : 'Create account'}
              </button>
              {!cloud.passwordRecovery && (
                <button
                  className="text-button"
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setMode(mode === 'signin' ? 'signup' : 'signin');
                    setFeedback('');
                    setPassword('');
                  }}
                >
                  {mode === 'signin' ? 'Create an account' : 'Already have an account? Sign in'}
                </button>
              )}
              {!cloud.passwordRecovery && mode === 'signin' && (
                <button
                  className="text-button"
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    if (!email.trim()) {
                      setIsError(true);
                      setFeedback('Enter your email address first.');
                      return;
                    }
                    void run(async () => {
                      await cloud.resetPassword(email);
                      return 'If an account exists, a password reset email has been requested.';
                    });
                  }}
                >
                  Forgot password?
                </button>
              )}
            </div>
          </form>
          {!cloud.passwordRecovery && (
            <p className="cloud-note">
              Email confirmation is required. The default email service may only deliver to project team
              addresses until custom SMTP is configured.
            </p>
          )}
        </>
      ) : (
        <>
          <div className="cloud-account-line">
            <span>
              Signed in as <strong>{cloud.session.user.email || 'Archivist'}</strong>
            </span>
            <button
              className="text-button"
              disabled={disabled}
              onClick={() => void run(() => cloud.signOut())}
            >
              Sign out
            </button>
          </div>
          <div className="cloud-sync-status" role="status">
            <span className={cloud.paused || storageBlocked ? 'cloud-dot warning' : 'cloud-dot'} />
            {cloudStatus(cloud, storageBlocked)}
          </div>
          {cloud.active ? (
            <p className="cloud-note">
              Changes to the open cloud universe save automatically after a short pause. Keep a JSON backup,
              too.
            </p>
          ) : (
            <p className="cloud-note">
              Signing in does not upload or replace this browser archive. Choose an existing cloud universe or
              upload this archive as a new one.
            </p>
          )}
          {!cloud.active && cloud.remembered && (
            <div className="cloud-reconnect">
              <p>
                This browser was previously connected to{' '}
                <strong>
                  {cloud.universes.find((universe) => universe.id === cloud.remembered?.id)?.name ||
                    'a cloud universe'}
                </strong>
                . Reconnecting checks the cloud version before it uploads anything.
              </p>
              <div className="settings-actions">
                <button
                  className="button button-subtle"
                  disabled={disabled || storageBlocked}
                  onClick={() => void run(cloud.resumePrevious)}
                >
                  Reconnect previous cloud universe
                </button>
                <button className="text-button" disabled={disabled} onClick={cloud.forgetPrevious}>
                  Forget connection on this browser
                </button>
              </div>
            </div>
          )}
          {cloud.rememberError && (
            <p className="cloud-warning" role="alert">
              {cloud.rememberError}
            </p>
          )}
          {cloud.paused && (
            <div className="cloud-warning" role="alert">
              <p>{cloud.paused.message}</p>
              <p>
                {cloud.paused.kind === 'conflict'
                  ? 'Export this local version, open the newer cloud version, or save your local version as a new cloud universe.'
                  : 'Your local copy is preserved. Check your connection and retry.'}
              </p>
              {cloud.paused.kind === 'error' && (
                <button className="text-button" onClick={cloud.retry}>
                  Retry saving
                </button>
              )}
            </div>
          )}
          {storageBlocked && (
            <p className="cloud-warning">
              Cloud autosave is paused while browser storage needs attention. Export a backup before replacing
              or reloading this archive.
            </p>
          )}
          <div className="settings-actions cloud-actions">
            <button
              className="button button-subtle"
              disabled={disabled}
              onClick={() =>
                void run(async () => {
                  await cloud.createCopy();
                })
              }
            >
              <CloudUpload size={15} /> Save local archive as a new cloud universe
            </button>
            <button className="text-button" disabled={disabled} onClick={() => void run(cloud.refresh)}>
              <RefreshCw size={14} /> Refresh list
            </button>
          </div>
          <h3 className="cloud-list-heading">YOUR CLOUD UNIVERSES</h3>
          {cloud.listError && (
            <p role="alert" className="form-error">
              Could not load cloud universes: {cloud.listError}
            </p>
          )}
          {cloud.universes.length ? (
            <ul className="cloud-list">
              {cloud.universes.map((universe) => (
                <li key={universe.id}>
                  <span>
                    <strong>{universe.name}</strong>
                    <small>
                      {cloud.active?.id === universe.id ? 'Open in this browser · ' : ''}Revision{' '}
                      {universe.revision}
                    </small>
                  </span>
                  <div className="cloud-list-actions">
                    <button
                      className="text-button"
                      disabled={disabled}
                      aria-label={`Open cloud universe ${universe.name}`}
                      onClick={() => void run(() => cloud.openUniverse(universe.id))}
                    >
                      Open
                    </button>
                    <button
                      className="text-button cloud-delete"
                      disabled={disabled}
                      aria-label={`Delete cloud universe ${universe.name}`}
                      onClick={() => void run(() => cloud.deleteUniverse(universe))}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty-inline">No cloud universes yet.</p>
          )}
          <p className="cloud-note">
            A local, unencrypted copy remains on this browser after sign-out. Uploaded images are included in
            the private archive; the current cloud size limit is 20 MB.
          </p>
        </>
      )}
      {feedback && (
        <p
          className={isError ? 'form-error cloud-feedback' : 'cloud-feedback'}
          role={isError ? 'alert' : 'status'}
        >
          {feedback}
        </p>
      )}
    </section>
  );
}
