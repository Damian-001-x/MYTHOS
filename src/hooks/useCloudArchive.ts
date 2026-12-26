import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  cloudClient,
  CloudConflictError,
  deleteCloudUniverse,
  listCloudUniverses,
  readCloudUniverse,
  saveCloudUniverse,
  type CloudUniverse,
} from '../lib/cloud';
import { comparableWorkspace, STORAGE_KEY, workspaceSchema, type Workspace } from '../lib/archive';

type RememberedLink = { id: string; userId: string; revision: number };
type CloudLink = RememberedLink & { lastSynced: string };
type Paused = { kind: 'conflict' | 'error'; message: string };

// This is only a hint for an explicit reconnection, never an authorization credential.
// It contains no archive content or access token.
const LINK_STORAGE_KEY = 'mythos-codex.cloud-link.v1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function storedArchive(): string | null | undefined {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return undefined;
  }
}

function loadRememberedLink(): RememberedLink | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LINK_STORAGE_KEY) || 'null');
    if (!value || typeof value !== 'object') return null;
    const link = value as Record<string, unknown>;
    if (
      typeof link.id !== 'string' ||
      !uuid.test(link.id) ||
      typeof link.userId !== 'string' ||
      !uuid.test(link.userId) ||
      typeof link.revision !== 'number' ||
      !Number.isSafeInteger(link.revision) ||
      link.revision < 1
    )
      return null;
    return { id: link.id, userId: link.userId, revision: link.revision };
  } catch {
    return null;
  }
}

export function useCloudArchive(
  workspace: Workspace,
  storageBlocked: boolean,
  onReplace: (workspace: Workspace, expectedStored: string | null | undefined) => void,
) {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!cloudClient);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [universes, setUniverses] = useState<CloudUniverse[]>([]);
  const [link, setLink] = useState<CloudLink | null>(null);
  const [remembered, setRemembered] = useState<RememberedLink | null>(loadRememberedLink);
  const [rememberError, setRememberError] = useState('');
  const [paused, setPaused] = useState<Paused | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listError, setListError] = useState('');
  const generation = useRef(0);
  const pendingOpen = useRef<string | null>(null);
  const userRef = useRef<string | null>(null);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const serialized = JSON.stringify(workspace);
  const dirty = !!link && serialized !== link.lastSynced;

  const rememberLink = useCallback((next: RememberedLink | null) => {
    setRemembered(next);
    try {
      if (next) localStorage.setItem(LINK_STORAGE_KEY, JSON.stringify(next));
      else localStorage.removeItem(LINK_STORAGE_KEY);
      setRememberError('');
    } catch {
      setRememberError('This browser could not remember the cloud connection for your next visit.');
    }
  }, []);

  const resetLink = useCallback(() => {
    generation.current += 1;
    pendingOpen.current = null;
    setLink(null);
    setPaused(null);
  }, []);

  // Explicitly replacing the local universe also forgets its old cloud association.
  const disconnect = useCallback(() => {
    resetLink();
    rememberLink(null);
  }, [resetLink, rememberLink]);

  useEffect(() => {
    if (!cloudClient) return;
    const { data } = cloudClient.auth.onAuthStateChange((event, next) => {
      const nextUser = next?.user.id ?? null;
      if (userRef.current !== nextUser) {
        // Invalidate in-flight work synchronously, before React renders the new account.
        userRef.current = nextUser;
        generation.current += 1;
      }
      setSession(next);
      setAuthReady(true);
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const refresh = useCallback(async () => {
    const userId = userRef.current;
    const startedGeneration = generation.current;
    if (!userId) return;
    try {
      const result = await listCloudUniverses();
      if (userRef.current === userId && generation.current === startedGeneration) {
        setUniverses(result);
        setListError('');
      }
    } catch (error) {
      if (userRef.current === userId && generation.current === startedGeneration) {
        setListError(error instanceof Error ? error.message : 'Could not load cloud universes.');
      }
    }
  }, []);

  useEffect(() => {
    // A different account must never inherit the old account's live connection.
    // The remembered association is shown only after the same owner signs in again.
    resetLink();
    setUniverses([]);
    setListError('');
    if (session?.user.id) void refresh();
  }, [session?.user.id, resetLink, refresh]);

  useEffect(() => {
    if (!link || !session || session.user.id !== link.userId || paused || saving || busy || storageBlocked)
      return;
    if (pendingOpen.current !== null) {
      if (pendingOpen.current !== serialized) return;
      pendingOpen.current = null;
    }
    if (serialized === link.lastSynced) return;
    const timer = window.setTimeout(() => {
      const startedGeneration = generation.current;
      setSaving(true);
      void (async () => {
        try {
          const result = await saveCloudUniverse(link.id, link.revision, JSON.parse(serialized) as Workspace);
          if (generation.current !== startedGeneration) return;
          setLink((current) =>
            current?.id === link.id && current.revision === link.revision
              ? { ...current, revision: result.revision, lastSynced: serialized }
              : current,
          );
          rememberLink({ id: link.id, userId: link.userId, revision: result.revision });
          setUniverses((current) =>
            current.map((item) =>
              item.id === link.id
                ? { ...item, name: workspace.universe.name, revision: result.revision }
                : item,
            ),
          );
        } catch (error) {
          if (generation.current !== startedGeneration) return;
          setPaused({
            kind: error instanceof CloudConflictError ? 'conflict' : 'error',
            message: error instanceof Error ? error.message : 'Could not save to the cloud.',
          });
        } finally {
          setSaving(false);
        }
      })();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [
    serialized,
    link,
    session,
    paused,
    saving,
    busy,
    storageBlocked,
    workspace.universe.name,
    rememberLink,
  ]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function createCopy(): Promise<void> {
    const userId = userRef.current;
    if (!userId || busy || saving) return;
    if (
      !window.confirm(
        'Upload this entire browser archive, including saved views, images and revision history, as a new private cloud universe?',
      )
    )
      return;
    setBusy(true);
    const startedGeneration = generation.current;
    const snapshot = JSON.stringify(workspaceRef.current);
    try {
      const result = await saveCloudUniverse(null, null, JSON.parse(snapshot) as Workspace);
      if (userRef.current !== userId) return;
      if (generation.current !== startedGeneration) {
        await refresh();
        throw new Error(
          'A cloud copy was created, but the browser archive changed while uploading. Open that copy explicitly if you want to continue syncing it.',
        );
      }
      generation.current += 1;
      pendingOpen.current = null;
      setLink({ ...result, userId, lastSynced: snapshot });
      rememberLink({ ...result, userId });
      setPaused(null);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function openUniverse(id: string): Promise<void> {
    const userId = userRef.current;
    if (!userId || busy || saving) return;
    if (
      !window.confirm(
        storageBlocked
          ? 'Open this cloud universe? This replaces browser data, including an unreadable recovery file or changes from another tab. Download the recovery file or reload the newer tab first if you need that data.'
          : 'Open this cloud universe? It replaces the current browser archive. Export a JSON backup first if you want to keep the current local version.',
      )
    )
      return;
    setBusy(true);
    const startedGeneration = generation.current;
    const before = JSON.stringify(workspaceRef.current);
    const storedBefore = storedArchive();
    try {
      const result = await readCloudUniverse(id);
      if (userRef.current !== userId || generation.current !== startedGeneration) return;
      if (storedBefore !== storedArchive()) {
        throw new Error(
          'Browser storage changed while the cloud copy was loading. Nothing was replaced; reload or export a backup first.',
        );
      }
      if (before !== JSON.stringify(workspaceRef.current)) {
        throw new Error(
          'The browser archive changed while the cloud copy was loading. Nothing was replaced; please try again.',
        );
      }
      const next = JSON.stringify(result.workspace);
      generation.current += 1;
      pendingOpen.current = next;
      onReplace(result.workspace, storedBefore);
      setLink({ id: result.id, revision: result.revision, userId, lastSynced: next });
      rememberLink({ id: result.id, revision: result.revision, userId });
      setPaused(null);
    } finally {
      setBusy(false);
    }
  }

  async function resumePrevious(): Promise<void> {
    const userId = userRef.current;
    if (!userId || !remembered || remembered.userId !== userId || busy || saving) return;
    if (storageBlocked) {
      throw new Error('Resolve the browser recovery or other-tab warning before reconnecting cloud sync.');
    }
    setBusy(true);
    const startedGeneration = generation.current;
    const before = JSON.stringify(workspaceRef.current);
    const storedBefore = storedArchive();
    try {
      const result = await readCloudUniverse(remembered.id);
      if (userRef.current !== userId || generation.current !== startedGeneration) return;
      if (storedBefore !== storedArchive()) {
        throw new Error(
          'Browser storage changed while reconnecting. Nothing was uploaded; reload or export a backup first.',
        );
      }
      if (result.id !== remembered.id)
        throw new Error('The cloud service returned a different universe. Nothing was uploaded.');
      if (before !== JSON.stringify(workspaceRef.current)) {
        throw new Error(
          'The browser archive changed while reconnecting. Nothing was uploaded; please try again.',
        );
      }
      // Normalize both objects through the same schema to avoid property-order differences.
      const sameContent =
        JSON.stringify(comparableWorkspace(workspaceSchema.parse(JSON.parse(before)))) ===
        JSON.stringify(comparableWorkspace(workspaceSchema.parse(result.workspace)));
      if (!sameContent && result.revision !== remembered.revision) {
        throw new Error(
          'The cloud version changed since this browser last synced. Export your browser archive, then open the newer cloud universe or save this copy as a new universe.',
        );
      }
      if (
        !sameContent &&
        !window.confirm(
          'This browser archive differs from the last synced cloud version. Reconnecting will upload the entire browser copy and replace the current cloud contents. Export a JSON backup first if you need to keep either version. Continue?',
        )
      )
        return;
      if (before !== JSON.stringify(workspaceRef.current)) {
        throw new Error(
          'The browser archive changed while reconnecting. Nothing was uploaded; please try again.',
        );
      }
      generation.current += 1;
      pendingOpen.current = null;
      setLink({
        id: result.id,
        revision: result.revision,
        userId,
        lastSynced: sameContent ? before : JSON.stringify(result.workspace),
      });
      rememberLink({ id: result.id, revision: result.revision, userId });
      setPaused(null);
    } finally {
      setBusy(false);
    }
  }

  async function deleteUniverse(universe: CloudUniverse): Promise<void> {
    const userId = userRef.current;
    if (!userId || busy || saving) return;
    if (
      !window.confirm(
        `Permanently delete the cloud universe “${universe.name}” and all of its cloud entries? The current browser copy will not be deleted. This cannot be undone.`,
      )
    )
      return;
    setBusy(true);
    const startedGeneration = generation.current;
    try {
      await deleteCloudUniverse(universe.id, universe.revision);
      if (userRef.current !== userId || generation.current !== startedGeneration) return;
      if (link?.id === universe.id) resetLink();
      if (remembered?.id === universe.id && remembered.userId === userId) rememberLink(null);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function signOut(): Promise<void> {
    if (!cloudClient || busy || saving) return;
    if (
      !window.confirm(
        dirty || paused || storageBlocked
          ? 'Sign out? Unsynced changes will not be uploaded. The current archive remains as an unencrypted local copy in this browser; export a backup first if needed.'
          : 'Sign out? The current archive remains as an unencrypted local copy in this browser.',
      )
    )
      return;
    const { error } = await cloudClient.auth.signOut({ scope: 'local' });
    if (error) throw error;
    resetLink();
    setPasswordRecovery(false);
  }

  async function signIn(email: string, password: string): Promise<void> {
    if (!cloudClient) throw new Error('Cloud sync is not configured.');
    const { error } = await cloudClient.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
  }
  async function signUp(email: string, password: string): Promise<boolean> {
    if (!cloudClient) throw new Error('Cloud sync is not configured.');
    const { data, error } = await cloudClient.auth.signUp({ email: email.trim(), password });
    if (error) throw error;
    return !!data.session;
  }
  async function resetPassword(email: string): Promise<void> {
    if (!cloudClient) throw new Error('Cloud sync is not configured.');
    const { error } = await cloudClient.auth.resetPasswordForEmail(email.trim());
    if (error) throw error;
  }
  async function updatePassword(password: string): Promise<void> {
    if (!cloudClient) throw new Error('Cloud sync is not configured.');
    const { error } = await cloudClient.auth.updateUser({ password });
    if (error) throw error;
    setPasswordRecovery(false);
  }

  return {
    configured: !!cloudClient,
    authReady,
    session,
    passwordRecovery,
    universes,
    active: link,
    dirty,
    saving,
    busy,
    paused,
    listError,
    remembered: remembered?.userId === session?.user.id ? remembered : null,
    rememberError,
    refresh,
    createCopy,
    openUniverse,
    resumePrevious,
    forgetPrevious: () => rememberLink(null),
    deleteUniverse,
    disconnect,
    retry: () => setPaused(null),
    signIn,
    signUp,
    signOut,
    resetPassword,
    updatePassword,
  };
}

export type CloudArchive = ReturnType<typeof useCloudArchive>;
