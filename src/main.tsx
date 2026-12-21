import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/dm-sans/700.css';
import '@fontsource/cormorant-garamond/400.css';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/600.css';
import '@fontsource/cormorant-garamond/400-italic.css';
import '@fontsource/cinzel/500.css';
import '@fontsource/cinzel/600.css';
import { Landing, OpeningScreen, RecoveryScreen } from './components/Landing';
import { AppearanceProvider, applyAppearance, readInitialAppearance } from './components/AppearanceProvider';
import { allowsSmoothMotion } from './lib/appearance';
import { cloudClient } from './lib/cloud';
import './styles.css';
import './landing.css';
import './features.css';
import './immersive.css';
import './appearance.css';

const App = lazy(() => import('./App'));
const SharedArchive = lazy(() => import('./components/SharedArchive'));

const LOCAL_ENTRY_KEY = 'mythos-codex.local-entry.v1';

function MountedArchive({ mounted }: { mounted: { current: boolean } }) {
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, [mounted]);
  return <App />;
}

function Root() {
  const [hash, setHash] = useState(window.location.hash);
  const [entered, setEntered] = useState(() => {
    try {
      return sessionStorage.getItem(LOCAL_ENTRY_KEY) === 'yes';
    } catch {
      return false;
    }
  });
  const [ready, setReady] = useState(!cloudClient);
  const [opening, setOpening] = useState(() => allowsSmoothMotion());
  const [recovery, setRecovery] = useState(false);
  const archiveMounted = useRef(false);
  useEffect(() => {
    const change = () => setHash(window.location.hash);
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setOpening(false), 650);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!cloudClient) return;
    // The root subscribes before the archive mounts so a password-recovery
    // callback is not lost while the welcome screen is visible.
    const { data } = cloudClient.auth.onAuthStateChange((event, session) => {
      // If an archive is already open (including in another tab), its own
      // recovery UI handles the event without discarding in-memory work.
      if (event === 'PASSWORD_RECOVERY' && !archiveMounted.current) setRecovery(true);
      if (session) setEntered(true);
      setReady(true);
    });
    // A stalled auth service must not make the local-only archive inaccessible.
    const fallback = window.setTimeout(() => setReady(true), 4000);
    return () => {
      window.clearTimeout(fallback);
      data.subscription.unsubscribe();
    };
  }, []);
  if (hash.startsWith('#share/')) {
    return (
      <Suspense
        fallback={
          <main className="shared-main" role="status">
            Opening the shared archive…
          </main>
        }
      >
        <SharedArchive token={hash.slice(7)} />
      </Suspense>
    );
  }
  if (opening || !ready) return <OpeningScreen />;
  if (recovery) return <RecoveryScreen onDone={() => setRecovery(false)} />;
  // Once an archive is open, session expiry or sign-out must not unmount it:
  // unsaved in-memory work can still be exported. A fresh visit is gated again.
  if (entered)
    return (
      <Suspense fallback={<OpeningScreen />}>
        <MountedArchive mounted={archiveMounted} />
      </Suspense>
    );
  return (
    <Landing
      onGuest={() => {
        try {
          sessionStorage.setItem(LOCAL_ENTRY_KEY, 'yes');
        } catch {
          // The archive is still available for this page even without storage.
        }
        setEntered(true);
      }}
    />
  );
}

// Apply this device's preferences before React paints the welcome, shared, or archive UI.
const initialAppearance = readInitialAppearance();
applyAppearance(initialAppearance.appearance);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppearanceProvider initial={initialAppearance}>
      <Root />
    </AppearanceProvider>
  </React.StrictMode>,
);
