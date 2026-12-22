import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Archive,
  ArrowDownToLine,
  BookOpen,
  Castle,
  ChevronDown,
  CircleHelp,
  Clock3,
  Crown,
  Gem,
  Globe2,
  LayoutDashboard,
  Link2,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PawPrint,
  PenLine,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  UserRound,
  WandSparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  CollectionEditor,
  ConnectDialog,
  EditConnectionDialog,
  EntryDetail,
  EntryEditor,
  ImportDialog,
  SearchDialog,
  UniverseEditor,
} from './components/Dialogs';
import {
  ArchivePage,
  CollectionsPage,
  Overview,
  RelationshipsPage,
  SettingsPage,
  TimelinePage,
  type Page,
} from './components/Pages';
import { MythosMark } from './components/Visuals';
import { cloudStatus } from './components/CloudSettings';
import { AssistantPage } from './components/Assistant';
import { AiEntryStudio } from './components/AiEntryStudio';
import { AssistantLauncherContext } from './components/AssistantLauncherContext';
import { ContextualAssistant } from './components/ContextualAssistant';
import { AdminPage } from './components/Admin';
import type { AssistantSource } from './lib/assistant-context';
import { useAdminAccess } from './hooks/useAdminAccess';
import { useCloudArchive, type CloudArchive } from './hooks/useCloudArchive';
import { draftKey, removeDraft, type DraftCleanup, type RecoverableDraft } from './lib/drafts';
import { applyAiEntryBatch, type AiEntryApplication, type AiEntryApplyResult } from './lib/ai-entries';
import { makeEntriesCsv, makeStaticHtml } from './lib/exports';
import { isLocationParentType, LOCATION_PARENT_TYPE, validateLocationParent } from './lib/locations';
import { editRelationship } from './lib/relationship-edit';
import { moveCollection } from './lib/collection-order';
import {
  applyMarkdownImport,
  readMarkdownDocument,
  type MarkdownDuplicatePolicy,
  type MarkdownImportItem,
  type MarkdownImportResult,
} from './lib/markdown-import';
import {
  addRelationship,
  createBlankWorkspace,
  createId,
  createSampleWorkspace,
  customTypeDefinitionSchema,
  customTypeDefinitionsOf,
  makeMarkdown,
  restoreRevision,
  savedViewSchema,
  snapshotEntry,
  STORAGE_KEY,
  updateEntry,
  visualViewSchema,
  visualViewsOf,
  workspaceLimits,
  workspaceSchema,
  type Collection,
  type CustomTypeDefinition,
  type Entry,
  type EntrySnapshot,
  type EntryType,
  type Relationship,
  type SavedView,
  type VisualView,
  type Workspace,
} from './lib/archive';

// This is a browser-only interface preference, never part of an archive or backup.
const NAVIGATION_PREFERENCE_KEY = 'mythos-codex.navigation-compact.v1';

function loadCompactNavigation(): boolean {
  try {
    return localStorage.getItem(NAVIGATION_PREFERENCE_KEY) === 'compact';
  } catch {
    return false;
  }
}

const validPages: Page[] = [
  'overview',
  'all',
  'characters',
  'worlds',
  'factions',
  'abilities',
  'artifacts',
  'lore',
  'species',
  'custom',
  'timeline',
  'relationships',
  'collections',
  'assistant',
  'admin',
  'settings',
];
const currentPage = (): Page => {
  const page = window.location.hash.slice(1) as Page;
  return validPages.includes(page) ? page : 'overview';
};

function loadWorkspace(): {
  workspace: Workspace;
  draftScope: string;
  recovery: string | null;
  error: string;
  baseline: string | null;
} {
  const freshScope = createId();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw)
      return {
        workspace: createSampleWorkspace(),
        draftScope: freshScope,
        recovery: null,
        error: '',
        baseline: null,
      };
    try {
      const decoded: unknown = JSON.parse(raw);
      const scope =
        decoded &&
        typeof decoded === 'object' &&
        '_localDraftScope' in decoded &&
        typeof decoded._localDraftScope === 'string' &&
        /^[a-z0-9-]{1,100}$/i.test(decoded._localDraftScope)
          ? decoded._localDraftScope
          : freshScope;
      const result = workspaceSchema.safeParse(decoded);
      if (result.success)
        return { workspace: result.data, draftScope: scope, recovery: null, error: '', baseline: raw };
    } catch {
      /* Preserve the original bytes for recovery below. */
    }
    return {
      workspace: createSampleWorkspace(),
      draftScope: freshScope,
      recovery: raw,
      error:
        'The saved archive could not be read. It has not been overwritten; download the recovery file before restoring a backup.',
      baseline: raw,
    };
  } catch {
    return {
      workspace: createSampleWorkspace(),
      draftScope: freshScope,
      recovery: null,
      error: 'Browser storage is unavailable. Changes may not be saved; export a backup before leaving.',
      baseline: null,
    };
  }
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function download(filename: string, content: string, type: string) {
  downloadBlob(filename, new Blob([content], { type }));
}

const navGroups: {
  label: string;
  items: { id: Page; label: string; icon: LucideIcon; count?: EntryType }[];
}[] = [
  {
    label: 'WORKSPACE',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'all', label: 'All Entries', icon: Archive },
      { id: 'collections', label: 'Collections', icon: BookOpen },
      { id: 'assistant', label: 'Assistant', icon: WandSparkles },
    ],
  },
  {
    label: 'THE CODEX',
    items: [
      { id: 'characters', label: 'Characters', icon: UserRound, count: 'Character' },
      { id: 'worlds', label: 'Worlds & Realms', icon: Castle, count: 'World' },
      { id: 'factions', label: 'Factions & Kingdoms', icon: Crown, count: 'Faction' },
      { id: 'abilities', label: 'Abilities & Powers', icon: Sparkles, count: 'Ability' },
      { id: 'artifacts', label: 'Artifacts', icon: Gem, count: 'Artifact' },
      { id: 'lore', label: 'Lore & History', icon: BookOpen, count: 'Lore' },
      { id: 'species', label: 'Species & Creatures', icon: PawPrint, count: 'Species' },
      { id: 'custom', label: 'Custom Entries', icon: PenLine, count: 'Custom' },
      { id: 'timeline', label: 'Timeline', icon: Clock3, count: 'Event' },
    ],
  },
  {
    label: 'DISCOVER',
    items: [
      { id: 'relationships', label: 'Relationship Web', icon: Link2 },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const pageTitles: Record<Page, string> = {
  overview: 'Overview',
  all: 'All Entries',
  characters: 'Characters',
  worlds: 'Worlds & Realms',
  factions: 'Factions & Kingdoms',
  abilities: 'Abilities & Powers',
  artifacts: 'Artifacts',
  lore: 'Lore & History',
  species: 'Species & Creatures',
  custom: 'Custom Entries',
  timeline: 'Timeline',
  relationships: 'Relationship Web',
  collections: 'Collections',
  assistant: 'Assistant',
  admin: 'Admin console',
  settings: 'Settings',
};

function Sidebar({
  page,
  workspace,
  cloud,
  storageBlocked,
  adminAllowed,
  onNavigate,
  onEditUniverse,
  open,
  onClose,
}: {
  page: Page;
  workspace: Workspace;
  cloud: CloudArchive;
  storageBlocked: boolean;
  adminAllowed: boolean;
  onNavigate: (page: Page) => void;
  onEditUniverse: () => void;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <>
      <div className={`sidebar-backdrop ${open ? 'show' : ''}`} onClick={onClose} />
      <aside id="archive-navigation" className={`sidebar ${open ? 'mobile-open' : ''}`}>
        <div className="brand">
          <MythosMark size={42} />
          <div className="brand-text">
            <strong>MYTHOS</strong>
            <span>C O D E X</span>
          </div>
          <button className="icon-button mobile-close" onClick={onClose} aria-label="Close navigation">
            <X size={19} />
          </button>
        </div>
        <div className="sidebar-scroll">
          <div className="sidebar-universe-label">
            CURRENT UNIVERSE{' '}
            <button onClick={onEditUniverse} aria-label="Edit universe">
              <ChevronDown size={14} />
            </button>
          </div>
          <button
            className="universe-switcher"
            onClick={onEditUniverse}
            title={`Edit universe: ${workspace.universe.name}`}
          >
            <span className="universe-avatar">
              <img src="/images/realm-hero.webp" alt="" />
            </span>
            <span>
              <strong>{workspace.universe.name}</strong>
              <small>{workspace.universe.isSample ? 'Sample universe' : 'Personal universe'}</small>
            </span>
            <ChevronDown size={14} />
          </button>
          <nav aria-label="Main navigation">
            {navGroups.map((group) => (
              <div className="nav-group" key={group.label}>
                <p>{group.label}</p>
                {group.items.map(({ id, label, icon: Icon, count }) => (
                  <button
                    key={id}
                    className={`nav-item ${page === id ? 'active' : ''}`}
                    aria-current={page === id ? 'page' : undefined}
                    title={label}
                    onClick={() => onNavigate(id)}
                  >
                    <Icon size={17} strokeWidth={1.5} />
                    <span>{label}</span>
                    {count && (
                      <small>
                        {
                          workspace.entries.filter((entry) => entry.type === count && !entry.archivedAt)
                            .length
                        }
                      </small>
                    )}
                  </button>
                ))}
                {group.label === 'WORKSPACE' && (
                  <a
                    className="nav-item public-nav-link"
                    href="#discover"
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Explore public universes (opens a new tab)"
                    onClick={onClose}
                  >
                    <Globe2 size={17} strokeWidth={1.5} />
                    <span>Explore public</span>
                  </a>
                )}
                {adminAllowed && group.label === 'WORKSPACE' && (
                  <button
                    className={`nav-item ${page === 'admin' ? 'active' : ''}`}
                    aria-current={page === 'admin' ? 'page' : undefined}
                    title="Admin console"
                    onClick={() => onNavigate('admin')}
                  >
                    <ShieldCheck size={17} strokeWidth={1.5} />
                    <span>Admin console</span>
                  </button>
                )}
              </div>
            ))}
          </nav>
        </div>
        <div className="sidebar-bottom">
          <button className="sidebar-help" onClick={() => onNavigate('settings')} title="Settings & backups">
            <span className="help-icon">
              <CircleHelp size={17} />
            </span>
            <span>
              <strong>Your archive, your way</strong>
              <small>Settings & backups</small>
            </span>
            <ChevronDown size={14} />
          </button>
          <div className="sidebar-profile">
            <span className="profile-avatar">{cloud.session?.user.email?.[0]?.toUpperCase() || 'A'}</span>
            <span>
              <strong>The Archivist</strong>
              <small>{cloudStatus(cloud, storageBlocked)}</small>
            </span>
            <span className="profile-status" title={cloudStatus(cloud, storageBlocked)} />
          </div>
        </div>
      </aside>
    </>
  );
}

export default function App() {
  const [initial] = useState(loadWorkspace);
  const [workspace, setWorkspace] = useState(initial.workspace);
  const [draftScope, setDraftScope] = useState(initial.draftScope);
  const [recovery, setRecovery] = useState<string | null>(initial.recovery);
  const [storageError, setStorageError] = useState(initial.error);
  const [storageConflict, setStorageConflict] = useState(false);
  const lastStored = useRef<string | null>(initial.baseline);
  const pendingDraftCleanup = useRef(new Map<string, DraftCleanup & { entryId: string; snapshot: string }>());
  const [page, setPage] = useState<Page>(currentPage);
  const [mobileNav, setMobileNav] = useState(false);
  const [compactNavigation, setCompactNavigation] = useState(loadCompactNavigation);
  const menuRef = useRef<HTMLButtonElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [recentSearches, setRecentSearches] = useState<{ scope: string; terms: string[] }>({
    scope: '',
    terms: [],
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{
    entry?: Entry;
    type: EntryType;
    draft?: Pick<EntrySnapshot, 'title' | 'body'>;
    recovered?: RecoverableDraft;
  } | null>(null);
  const [connectId, setConnectId] = useState<string | null>(null);
  const [connectionEditor, setConnectionEditor] = useState<{
    anchorId: string;
    original: Relationship;
  } | null>(null);
  const [collectionEditor, setCollectionEditor] = useState<{
    collection?: Collection;
    scope: string;
  } | null>(null);
  const [collectionDestination, setCollectionDestination] = useState<{ id: string; scope: string } | null>(
    null,
  );
  const [universeEditor, setUniverseEditor] = useState(false);
  const [pendingImport, setPendingImport] = useState<Workspace | null>(null);
  const [contextualAssistant, setContextualAssistant] = useState<{
    scope: string;
    area: Page;
    source?: AssistantSource;
  } | null>(null);
  const [entryStudio, setEntryStudio] = useState<{ scope: string; entryId?: string } | null>(null);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const replaceFromCloud = useCallback((next: Workspace, expectedStored: string | null | undefined) => {
    // Keep the value observed before the network request. If another tab writes
    // during the request, the local save effect must not overwrite its changes.
    if (expectedStored !== undefined) lastStored.current = expectedStored;
    setDraftScope(createId());
    setRecovery(null);
    setStorageConflict(false);
    setSelectedId(null);
    setEditor(null);
    setConnectId(null);
    setConnectionEditor(null);
    setWorkspace(next);
  }, []);
  const storageBlocked = recovery !== null || storageConflict || !!storageError;
  const cloud = useCloudArchive(workspace, storageBlocked, replaceFromCloud);
  const adminAccess = useAdminAccess(cloud.session);
  const searchScope = `${draftScope}:${cloud.session?.user.id ?? 'local'}`;
  const visibleRecentSearches = recentSearches.scope === searchScope ? recentSearches.terms : [];
  const archiveIdentity = useRef({
    workspace,
    scope: searchScope,
    cloudBusy: cloud.busy,
    storageBlocked,
    page,
  });
  archiveIdentity.current = { workspace, scope: searchScope, cloudBusy: cloud.busy, storageBlocked, page };

  // Recent searches exist only in memory. Never carry them across a universe or
  // account change, even if a search dialog happens to be open at the time.
  useEffect(() => {
    setRecentSearches({ scope: searchScope, terms: [] });
    // Never retain an excerpt, suggestion, or pending write across an account or universe change.
    setContextualAssistant(null);
    setEntryStudio(null);
  }, [searchScope]);
  // A featured-collection destination is a one-shot, in-memory navigation
  // intent. Never reuse it on a later visit or after a scope change.
  useEffect(() => setCollectionDestination(null), [page, searchScope]);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 3500);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (recovery !== null || storageConflict) return;
    try {
      // The draft scope is browser-only metadata, not part of cloud archives or JSON exports.
      const serialized = JSON.stringify({ ...workspace, _localDraftScope: draftScope });
      const currentValue = localStorage.getItem(STORAGE_KEY);
      // Do not overwrite a newer value from another tab with this tab's stale state.
      if (currentValue !== lastStored.current && currentValue !== serialized) {
        setStorageConflict(true);
        setStorageError(
          'The archive changed in another tab. Changes here are not being saved; export this version, then reload to see the newer archive.',
        );
        return;
      }
      localStorage.setItem(STORAGE_KEY, serialized);
      lastStored.current = serialized;
      // Keep a draft until the exact saved entry is durable. Never remove a
      // newer draft that another tab wrote while this save was in flight.
      for (const [key, pending] of pendingDraftCleanup.current) {
        const entry = workspace.entries.find((item) => item.id === pending.entryId);
        if (entry && JSON.stringify(snapshotEntry(entry)) === pending.snapshot) {
          removeDraft(key, pending.raw);
        }
        pendingDraftCleanup.current.delete(key);
      }
      setStorageError('');
    } catch {
      setStorageError(
        'Could not save to browser storage. Your changes are only in memory; export a JSON backup before leaving.',
      );
    }
  }, [workspace, draftScope, recovery, storageConflict]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY && event.newValue !== lastStored.current) {
        setStorageConflict(true);
        setStorageError(
          'The archive changed in another tab. Changes here are not being saved; export this version, then reload to see the newer archive.',
        );
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    if (!storageError) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [storageError]);
  useEffect(() => {
    const change = () => setPage(currentPage());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  useEffect(() => {
    document.title = `${pageTitles[page]} · Mythos Codex`;
  }, [page]);
  useEffect(() => {
    if (cloud.passwordRecovery) {
      setPage('settings');
      window.location.hash = 'settings';
    }
  }, [cloud.passwordRecovery]);
  useEffect(() => {
    if (!mobileNav) return;
    const nav = document.getElementById('archive-navigation');
    const frame = requestAnimationFrame(() =>
      nav?.querySelector<HTMLButtonElement>('.mobile-close')?.focus(),
    );
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileNav(false);
        return;
      }
      if (event.key !== 'Tab' || !nav) return;
      const buttons = Array.from(nav.querySelectorAll<HTMLButtonElement>('button:not([disabled])')).filter(
        (button) => button.getClientRects().length > 0,
      );
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || !nav.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || !nav.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown);
      menuRef.current?.focus();
    };
  }, [mobileNav]);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 761px)');
    const onResize = (event: MediaQueryListEvent) => {
      if (event.matches) setMobileNav(false);
    };
    desktop.addEventListener('change', onResize);
    return () => desktop.removeEventListener('change', onResize);
  }, []);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== NAVIGATION_PREFERENCE_KEY) return;
      if (event.newValue === 'compact') setCompactNavigation(true);
      else if (event.newValue === 'expanded' || event.newValue === null) setCompactNavigation(false);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleCompactNavigation = () => {
    const next = !compactNavigation;
    setCompactNavigation(next);
    try {
      localStorage.setItem(NAVIGATION_PREFERENCE_KEY, next ? 'compact' : 'expanded');
    } catch {
      // A blocked preference store should not disable navigation in this tab.
    }
  };
  const navigate = (next: Page) => {
    setPage(next);
    window.location.hash = next;
    setMobileNav(false);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  const openEntry = (id: string) => {
    setSearchOpen(false);
    setSelectedId(id);
  };
  const rememberSearch = (value: string) => {
    const term = value.trim();
    if (!term) return;
    setRecentSearches((current) => ({
      scope: searchScope,
      terms: [
        term,
        ...(current.scope === searchScope
          ? current.terms.filter((item) => item.toLocaleLowerCase() !== term.toLocaleLowerCase())
          : []),
      ].slice(0, 5),
    }));
  };
  const createEntry = (type: EntryType = 'Character') => setEditor({ type });
  const toggleFavorite = (id: string) =>
    setWorkspace((current) => ({
      ...current,
      entries: current.entries.map((entry) =>
        entry.id === id ? { ...entry, favorite: !entry.favorite } : entry,
      ),
    }));
  const selected = workspace.entries.find((entry) => entry.id === selectedId);
  const connectSource = workspace.entries.find((entry) => entry.id === connectId);
  const connectionAnchor = workspace.entries.find((entry) => entry.id === connectionEditor?.anchorId);

  function saveEntry(snapshot: EntrySnapshot, cleanups: DraftCleanup[] = []) {
    const now = new Date().toISOString();
    let entryId: string;
    if (editor?.entry) {
      entryId = editor.entry.id;
      setWorkspace((current) => ({
        ...current,
        entries: current.entries.map((entry) =>
          entry.id === editor.entry?.id ? updateEntry(entry, snapshot, now) : entry,
        ),
      }));
      setSelectedId(editor.entry.id);
      notify('Entry updated.');
    } else {
      if (workspace.entries.length >= workspaceLimits.entries) {
        return `This archive has reached its ${workspaceLimits.entries.toLocaleString()}-entry limit, including archived entries.`;
      }
      const entry: Entry = {
        ...snapshot,
        id: createId(),
        favorite: false,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        revisions: [],
      };
      entryId = entry.id;
      setWorkspace((current) => ({ ...current, entries: [entry, ...current.entries] }));
      setSelectedId(entry.id);
      notify('A new story has been added.');
    }
    for (const cleanup of cleanups) {
      pendingDraftCleanup.current.set(cleanup.key, {
        ...cleanup,
        entryId,
        snapshot: JSON.stringify(snapshot),
      });
    }
    setEditor(null);
    return null;
  }

  function archiveEntry(id: string) {
    const entry = workspace.entries.find((item) => item.id === id);
    if (!entry) return;
    if (
      !entry.archivedAt &&
      !window.confirm(
        `Archive “${entry.title}”? You can restore it later in Settings. Its connections will be kept.`,
      )
    )
      return;
    setWorkspace((current) => ({
      ...current,
      entries: current.entries.map((item) =>
        item.id === id ? { ...item, archivedAt: item.archivedAt ? null : new Date().toISOString() } : item,
      ),
    }));
    notify(entry.archivedAt ? 'Entry restored.' : 'Entry archived. Restore it from Settings.');
    setSelectedId(null);
  }

  function saveConnection(targetId: string, type: string): string | null {
    if (!connectId) return 'Choose a source entry first.';
    const source = workspace.entries.find((entry) => entry.id === connectId);
    const target = workspace.entries.find((entry) => entry.id === targetId);
    if (source?.type === 'World' && target?.type === 'World' && isLocationParentType(type)) {
      const error = validateLocationParent(workspace, connectId, targetId);
      if (error) return error;
    }
    if (workspace.relationships.length >= workspaceLimits.relationships) {
      return `This archive has reached its ${workspaceLimits.relationships.toLocaleString()}-connection limit.`;
    }
    const next = addRelationship(workspace, connectId, targetId, type);
    if (next === workspace) return 'Choose another entry and a new connection type.';
    setWorkspace(next);
    setSelectedId(connectId);
    setConnectId(null);
    notify('Connection added.');
    return null;
  }

  function saveConnectionEdit(sourceId: string, targetId: string, type: string): string | null {
    if (!connectionEditor) return 'Choose a connection first.';
    const anchor = workspace.entries.find((entry) => entry.id === connectionEditor.anchorId);
    if (!anchor || anchor.archivedAt) return 'Restore this entry before editing its connections.';
    const matches = workspace.relationships.filter((link) => link.id === connectionEditor.original.id);
    const original = connectionEditor.original;
    if (
      matches.length !== 1 ||
      matches[0].sourceId !== original.sourceId ||
      matches[0].targetId !== original.targetId ||
      matches[0].type !== original.type
    ) {
      return 'This connection changed while the editor was open. Close and reopen it.';
    }
    const result = editRelationship(workspace, original.id, { sourceId, targetId, type });
    if (result.error) return result.error;
    if (
      result.changed &&
      !window.confirm(
        'Update this connection? Both entries will reflect the change. Entry revision history does not track connections.',
      )
    ) {
      return 'Update canceled. No changes were made.';
    }
    if (result.changed) setWorkspace(result.workspace);
    setConnectionEditor(null);
    setSelectedId(anchor.id);
    notify(result.changed ? 'Connection updated.' : 'Connection unchanged.');
    return null;
  }

  function addLocationParent(childId: string, parentId: string): string | null {
    const error = validateLocationParent(workspace, childId, parentId);
    if (error) return error;
    if (workspace.relationships.length >= workspaceLimits.relationships) {
      return `This archive has reached its ${workspaceLimits.relationships.toLocaleString()}-connection limit.`;
    }
    const next = addRelationship(workspace, childId, parentId, LOCATION_PARENT_TYPE);
    if (next === workspace) return 'Could not add that parent connection.';
    setWorkspace(next);
    notify('Location parent added.');
    return null;
  }

  function removeConnection(id: string) {
    if (!window.confirm('Remove this connection? Both entries will be kept.')) return;
    setWorkspace((current) => ({
      ...current,
      relationships: current.relationships.filter((link) => link.id !== id),
    }));
    notify('Connection removed.');
  }

  function saveArchiveView(view: SavedView): string | null {
    if (!view.name.trim()) return 'Give this saved view a name.';
    const parsed = savedViewSchema.safeParse(view);
    if (!parsed.success) return 'Check the view name and filters before saving.';
    const clean = parsed.data;
    const exists = workspace.savedViews.some((item) => item.id === clean.id);
    if (!exists && workspace.savedViews.length >= workspaceLimits.savedViews) {
      return `This archive has reached its ${workspaceLimits.savedViews}-saved-view limit.`;
    }
    if (
      workspace.savedViews.some(
        (item) =>
          item.id !== clean.id &&
          item.page === clean.page &&
          item.name.toLocaleLowerCase() === clean.name.toLocaleLowerCase(),
      )
    )
      return 'A view with that name already exists on this page.';
    setWorkspace((current) => ({
      ...current,
      savedViews: exists
        ? current.savedViews.map((item) => (item.id === clean.id ? clean : item))
        : [...current.savedViews, clean],
    }));
    notify(exists ? 'Saved view updated.' : 'View saved.');
    return null;
  }

  function deleteArchiveView(id: string): boolean {
    const view = workspace.savedViews.find((item) => item.id === id);
    if (!view || !window.confirm(`Delete the saved view “${view.name}”? Your entries will be kept.`))
      return false;
    setWorkspace((current) => ({
      ...current,
      savedViews: current.savedViews.filter((item) => item.id !== id),
    }));
    notify('Saved view deleted.');
    return true;
  }

  function saveVisualView(view: VisualView): string | null {
    if (cloud.busy) return 'Wait for the current cloud operation before saving a view.';
    if (!view.name.trim()) return 'Give this saved view a name.';
    const parsed = visualViewSchema.safeParse(view);
    if (!parsed.success) return 'Check the view name, filters and diagram settings before saving.';
    const clean = parsed.data;
    const views = visualViewsOf(workspace);
    const exists = views.some((item) => item.id === clean.id);
    if (!exists && views.length >= workspaceLimits.visualViews)
      return `This archive has reached its ${workspaceLimits.visualViews}-visual-view limit.`;
    if (
      views.some(
        (item) =>
          item.id !== clean.id &&
          item.kind === clean.kind &&
          item.name.toLocaleLowerCase() === clean.name.toLocaleLowerCase(),
      )
    )
      return 'A view with that name already exists on this page.';
    const nextViews = [...views.filter((item) => item.id !== clean.id), clean];
    const nodeSelections = nextViews.reduce(
      (count, item) =>
        item.kind === 'graph'
          ? count + item.pinnedIds.length + item.expandedIds.length + item.hiddenIds.length
          : count,
      0,
    );
    if (nodeSelections > workspaceLimits.visualViewNodeSelections)
      return 'Saved diagram views contain too many node selections. Remove some hidden or retained nodes first.';
    setWorkspace((current) => {
      const existing = visualViewsOf(current);
      const visualViews = exists
        ? existing.map((item) => (item.id === clean.id ? clean : item))
        : [...existing, clean];
      return current.schemaVersion === 5
        ? { ...current, visualViews }
        : { ...current, schemaVersion: 4, visualViews };
    });
    notify(exists ? 'Saved view updated.' : 'View saved.');
    return null;
  }

  function deleteVisualView(id: string): boolean {
    if (cloud.busy) {
      notify('Wait for the current cloud operation before deleting a view.');
      return false;
    }
    const view = visualViewsOf(workspace).find((item) => item.id === id);
    if (!view || !window.confirm(`Delete the saved view “${view.name}”? Your entries will be kept.`))
      return false;
    setWorkspace((current) => {
      if (current.schemaVersion === 3) return current;
      // Keep an explicit v4 empty list after the final deletion. A cloud save
      // must distinguish an intentional clear from an older client's v3 write.
      return { ...current, visualViews: current.visualViews.filter((item) => item.id !== id) };
    });
    notify('Saved view deleted.');
    return true;
  }

  function saveCustomTypeDefinition(
    definition: CustomTypeDefinition,
    original: CustomTypeDefinition | null,
  ): string | null {
    if (cloud.busy) return 'Wait for the current cloud operation before saving a template.';
    const parsed = customTypeDefinitionSchema.safeParse(definition);
    if (!parsed.success) return 'Check the template name, icon and field names.';
    const clean = parsed.data;
    const definitions = customTypeDefinitionsOf(workspace);
    const currentDefinition = definitions.find((item) => item.id === clean.id);
    if (
      (original && JSON.stringify(currentDefinition) !== JSON.stringify(original)) ||
      (!original && currentDefinition)
    )
      return 'This template changed while editing. Close and reopen it before saving.';
    const exists = !!currentDefinition;
    if (!exists && definitions.length >= workspaceLimits.customTypeDefinitions)
      return `This archive has reached its ${workspaceLimits.customTypeDefinitions}-template limit.`;
    if (
      definitions.some(
        (item) => item.id !== clean.id && item.name.toLocaleLowerCase() === clean.name.toLocaleLowerCase(),
      )
    )
      return 'A custom type template with that name already exists.';
    setWorkspace((current) => {
      const items = customTypeDefinitionsOf(current);
      const customTypeDefinitions = exists
        ? items.map((item) => (item.id === clean.id ? clean : item))
        : [...items, clean];
      return { ...current, schemaVersion: 5, visualViews: visualViewsOf(current), customTypeDefinitions };
    });
    notify(exists ? 'Custom type template updated.' : 'Custom type template saved.');
    return null;
  }

  function deleteCustomTypeDefinition(id: string): boolean {
    if (cloud.busy) {
      notify('Wait for the current cloud operation before deleting a template.');
      return false;
    }
    const definition = customTypeDefinitionsOf(workspace).find((item) => item.id === id);
    if (
      !definition ||
      !window.confirm(
        `Delete the “${definition.name}” template? Existing entries and their details will not change.`,
      )
    )
      return false;
    setWorkspace((current) =>
      current.schemaVersion === 5
        ? {
            ...current,
            customTypeDefinitions: current.customTypeDefinitions.filter((item) => item.id !== id),
          }
        : current,
    );
    notify('Custom type template deleted.');
    return true;
  }

  function reorderCollection(id: string, direction: -1 | 1): boolean {
    if (cloud.busy) {
      notify('Wait for the current cloud operation to finish before arranging collections.');
      return false;
    }
    if (moveCollection(workspace.collections, id, direction) === workspace.collections) return false;
    setWorkspace((current) => {
      const collections = moveCollection(current.collections, id, direction);
      return collections === current.collections ? current : { ...current, collections };
    });
    return true;
  }

  function openCollectionEditor(collection?: Collection) {
    if (cloud.busy) {
      notify('Wait for the current cloud operation to finish before editing a collection.');
      return;
    }
    setCollectionEditor({ collection, scope: searchScope });
  }

  function collectionEditingError(): string | null {
    if (!collectionEditor) return 'Choose a collection first.';
    if (cloud.busy) return 'Wait for the current cloud operation to finish before saving.';
    if (collectionEditor.scope !== searchScope)
      return 'The archive or account changed while this editor was open. Close and reopen it.';
    if (collectionEditor.collection) {
      const current = workspace.collections.find((item) => item.id === collectionEditor.collection?.id);
      if (!current || JSON.stringify(current) !== JSON.stringify(collectionEditor.collection))
        return 'This collection changed while the editor was open. Close and reopen it.';
    }
    return null;
  }

  function saveCollection(name: string, description: string, ids: string[]) {
    const editError = collectionEditingError();
    if (editError) return editError;
    const entryIds = new Set(workspace.entries.map((entry) => entry.id));
    if (new Set(ids).size !== ids.length || ids.some((id) => !entryIds.has(id)))
      return 'The selected entries changed while the editor was open. Close and reopen it.';
    if (collectionEditor?.collection) {
      const id = collectionEditor.collection.id;
      // Preserve archived members that cannot be seen in the picker.
      const archivedIds = collectionEditor.collection.entryIds.filter((entryId) =>
        workspace.entries.some((entry) => entry.id === entryId && !!entry.archivedAt),
      );
      setWorkspace((current) => ({
        ...current,
        collections: current.collections.map((collection) =>
          collection.id === id
            ? { ...collection, name, description, entryIds: [...new Set([...ids, ...archivedIds])] }
            : collection,
        ),
      }));
      notify('Collection updated.');
    } else {
      if (workspace.collections.length >= workspaceLimits.collections) {
        return `This archive has reached its ${workspaceLimits.collections.toLocaleString()}-collection limit.`;
      }
      setWorkspace((current) => ({
        ...current,
        collections: [...current.collections, { id: createId(), name, description, entryIds: ids }],
      }));
      notify('Collection created.');
    }
    setCollectionEditor(null);
    return null;
  }

  function exportJson() {
    download('mythos-codex-backup.json', JSON.stringify(workspace, null, 2), 'application/json');
    notify('JSON backup downloaded.');
  }
  function exportMarkdown() {
    download('mythos-codex-archive.md', makeMarkdown(workspace), 'text/markdown;charset=utf-8');
    notify('Markdown archive downloaded.');
  }
  function exportHtml() {
    download('mythos-codex-archive.html', makeStaticHtml(workspace), 'text/html;charset=utf-8');
    notify('Readable HTML archive downloaded.');
  }
  function exportCsv(entries: Entry[]) {
    download('mythos-codex-entries.csv', makeEntriesCsv(entries), 'text/csv;charset=utf-8');
    notify('Filtered entry list downloaded as CSV.');
  }
  async function exportZip() {
    notify('Preparing your Markdown ZIP…');
    try {
      const { makeMarkdownZip } = await import('./lib/zip');
      const bytes = await makeMarkdownZip(workspace);
      downloadBlob(
        'mythos-codex-markdown.zip',
        new Blob([new Uint8Array(bytes)], { type: 'application/zip' }),
      );
      notify('Markdown ZIP downloaded.');
    } catch {
      notify('Could not create the ZIP. Try exporting a JSON backup instead.');
    }
  }
  async function importMarkdown(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const base = workspace;
    const scope = searchScope;
    const result = await readMarkdownDocument(file);
    if (
      archiveIdentity.current.workspace !== base ||
      archiveIdentity.current.scope !== scope ||
      archiveIdentity.current.cloudBusy ||
      archiveIdentity.current.page !== 'settings' ||
      document.querySelector('dialog[open]')
    ) {
      notify('The archive changed or another dialog opened. Select the Markdown file again.');
      return;
    }
    if (!result.ok) {
      notify(result.message);
      return;
    }
    const { title, body } = result.document;
    if (!title || title.length > 120) {
      notify('Use a title of 1–120 characters.');
      return;
    }
    setEditor({ type: 'Lore', draft: { title, body } });
  }
  function importMarkdownBatch(
    base: Workspace,
    items: MarkdownImportItem[],
    policy: MarkdownDuplicatePolicy,
  ): MarkdownImportResult {
    if (base !== workspace || cloud.busy)
      return { ok: false, message: 'The archive changed or is being opened. Select the files again.' };
    if (storageBlocked)
      return { ok: false, message: 'Browser storage needs attention. Nothing was imported.' };
    try {
      if (localStorage.getItem(STORAGE_KEY) !== lastStored.current)
        return {
          ok: false,
          message: 'Browser storage changed in another tab. Nothing was imported; reload first.',
        };
    } catch {
      return { ok: false, message: 'Browser storage is unavailable. Nothing was imported.' };
    }
    const result = applyMarkdownImport(workspace, items, policy);
    if (result.ok) setWorkspace(result.workspace);
    return result;
  }
  async function importBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (
      file.size > 10_000_000 &&
      !window.confirm(
        'This backup is over 10 MB. It may be slow to open or exceed browser storage. Continue?',
      )
    )
      return;
    try {
      const result = workspaceSchema.safeParse(JSON.parse(await file.text()));
      if (!result.success) {
        notify('This is not a valid Mythos Codex backup.');
        return;
      }
      setPendingImport(result.data);
    } catch {
      notify('Could not read that JSON backup.');
    }
  }
  function authorizeReplacement() {
    cloud.disconnect();
    setConnectionEditor(null);
    setDraftScope(createId());
    try {
      lastStored.current = localStorage.getItem(STORAGE_KEY);
    } catch {
      /* The save effect will surface the error. */
    }
    setStorageConflict(false);
    setRecovery(null);
  }
  function startFresh() {
    const name = window.prompt('What is your new universe called?', 'My Universe');
    if (name === null) return;
    if (!name.trim() || name.trim().length > 120) {
      notify('Choose a universe name between 1 and 120 characters.');
      return;
    }
    if (
      !window.confirm(
        'Start a new universe? This replaces the current archive in this browser. Export a backup first if you want to keep it.',
      )
    )
      return;
    authorizeReplacement();
    setWorkspace(createBlankWorkspace(name));
    navigate('overview');
    notify('Your new universe is ready.');
  }

  function openAssistant(source?: AssistantSource) {
    if (cloud.busy) return;
    setContextualAssistant({ scope: searchScope, area: page, source });
  }

  function openEntryStudio(entryId?: string) {
    if (cloud.busy) return;
    setEntryStudio({ scope: searchScope, entryId });
  }

  function applyAiEntries(
    base: Workspace,
    scope: string,
    application: AiEntryApplication,
  ): AiEntryApplyResult {
    const identity = archiveIdentity.current;
    if (identity.workspace !== base || identity.scope !== scope || identity.cloudBusy)
      return {
        ok: false,
        message: 'The archive or account changed while AI was working. Nothing was saved; start again.',
      };
    if (identity.storageBlocked)
      return { ok: false, message: 'Browser storage needs attention. Nothing was saved.' };
    try {
      const before = localStorage.getItem(STORAGE_KEY);
      if (before !== lastStored.current)
        return { ok: false, message: 'The archive changed in another tab. Nothing was saved; reload first.' };
      if (application.kind === 'complete') {
        for (const item of application.entries) {
          // Any draft bytes may contain newer work, even if they cannot be
          // parsed. A storage read error must also fail closed, not look empty.
          if (item.selected.length && localStorage.getItem(draftKey(draftScope, item.id)) !== null)
            return {
              ok: false,
              message:
                'An entry has an unsaved browser draft. Restore or discard that draft before applying AI changes.',
            };
        }
      }
      const result = applyAiEntryBatch(base, application);
      if (!result.ok || result.workspace === base) return result;
      if (localStorage.getItem(STORAGE_KEY) !== before)
        return { ok: false, message: 'The archive changed in another tab. Nothing was saved; reload first.' };
      // Persist first: if quota or storage fails, leave both the in-memory and
      // cloud-linked archives untouched and keep the proposals available.
      const serialized = JSON.stringify({ ...result.workspace, _localDraftScope: draftScope });
      localStorage.setItem(STORAGE_KEY, serialized);
      lastStored.current = serialized;
      setWorkspace(result.workspace);
      return result;
    } catch {
      return {
        ok: false,
        message: 'Could not save to browser storage. Nothing was changed; free space or export a backup.',
      };
    }
  }

  const shared = {
    workspace,
    onOpen: openEntry,
    onFavorite: toggleFavorite,
    onCreate: createEntry,
    onNavigate: navigate,
    onExportCsv: exportCsv,
  };
  const shell = (
    <div className={`app-shell ${compactNavigation ? 'navigation-compact' : ''}`}>
      <a
        className="skip-link"
        href="#main-content"
        inert={mobileNav || undefined}
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        Skip to content
      </a>
      <Sidebar
        page={page}
        workspace={workspace}
        cloud={cloud}
        storageBlocked={storageBlocked}
        adminAllowed={adminAccess.allowed}
        onNavigate={navigate}
        onEditUniverse={() => {
          setMobileNav(false);
          setUniverseEditor(true);
        }}
        open={mobileNav}
        onClose={() => setMobileNav(false)}
      />
      <div className="app-main" inert={mobileNav || undefined}>
        <header className="topbar">
          <div className="topbar-left">
            <button
              ref={menuRef}
              className="icon-button mobile-menu"
              onClick={() => setMobileNav(true)}
              aria-label="Open navigation"
              aria-controls="archive-navigation"
              aria-expanded={mobileNav}
            >
              <Menu size={21} />
            </button>
            <button
              className="icon-button desktop-nav-toggle"
              onClick={toggleCompactNavigation}
              aria-label={compactNavigation ? 'Expand navigation' : 'Collapse navigation'}
              title={compactNavigation ? 'Expand navigation' : 'Collapse navigation'}
              aria-controls="archive-navigation"
              aria-expanded={!compactNavigation}
            >
              {compactNavigation ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
            </button>
            <span className="breadcrumb-root">MY WORKSPACE</span>
            <ChevronDown className="breadcrumb-chevron" size={13} />
            <span className="breadcrumb-current">{pageTitles[page]}</span>
          </div>
          <div className="topbar-right">
            <button className="top-search" onClick={() => setSearchOpen(true)}>
              <Search size={16} />
              <span>Search your archive...</span>
              <kbd>⌘ K</kbd>
            </button>
            <button
              className="icon-button mobile-search"
              onClick={() => setSearchOpen(true)}
              aria-label="Search archive"
            >
              <Search size={19} />
            </button>
            <button
              type="button"
              className="button button-subtle top-assistant"
              onClick={() => openAssistant()}
              disabled={cloud.busy}
              title={cloud.busy ? 'Wait for the current cloud operation to finish.' : 'Open AI assistant'}
              aria-label="Ask AI — open assistant"
            >
              <Sparkles size={16} aria-hidden="true" /> <span>Ask AI</span>
            </button>
            <span className="topbar-divider" />
            <button
              className="top-export icon-button"
              onClick={exportJson}
              title="Export JSON backup"
              aria-label="Export JSON backup"
            >
              <ArrowDownToLine size={18} />
            </button>
            <button
              className="button button-gold top-create"
              onClick={() => createEntry()}
              aria-label="New entry"
            >
              <Plus size={17} /> <span>New entry</span>
            </button>
            <button
              className="top-avatar"
              onClick={() => navigate('settings')}
              aria-label="Open archive settings"
            >
              A
            </button>
          </div>
        </header>
        {storageError && (
          <div className="storage-warning" role="alert">
            <span>{storageError}</span>
            {recovery !== null && (
              <button onClick={() => download('mythos-recovery.txt', recovery, 'text/plain')}>
                Download recovery
              </button>
            )}
          </div>
        )}
        {cloud.paused && page !== 'settings' && (
          <div className="storage-warning" role="alert">
            <span>{cloud.paused.message} Cloud autosave is paused; your local version is preserved.</span>
            <button onClick={() => navigate('settings')}>Review cloud sync</button>
          </div>
        )}
        <main className="page-content" id="main-content" tabIndex={-1}>
          <div className="page-transition" key={page}>
            {page === 'overview' ? (
              <Overview
                {...shared}
                onOpenCollection={(id) => {
                  setCollectionDestination({ id, scope: searchScope });
                  navigate('collections');
                }}
              />
            ) : page === 'collections' ? (
              <CollectionsPage
                key={searchScope}
                {...shared}
                initialCollectionId={
                  collectionDestination?.scope === searchScope ? collectionDestination.id : null
                }
                cloudBusy={cloud.busy}
                onCreateCollection={() => openCollectionEditor()}
                onEditCollection={openCollectionEditor}
                onMoveCollection={reorderCollection}
              />
            ) : page === 'timeline' ? (
              <TimelinePage
                key={searchScope}
                {...shared}
                onSaveVisualView={saveVisualView}
                onDeleteVisualView={deleteVisualView}
              />
            ) : page === 'relationships' ? (
              <RelationshipsPage
                key={searchScope}
                {...shared}
                onConnect={(id) => setConnectId(id)}
                onSaveVisualView={saveVisualView}
                onDeleteVisualView={deleteVisualView}
              />
            ) : page === 'assistant' ? (
              <AssistantPage
                key={searchScope}
                workspace={workspace}
                cloud={cloud}
                onOpen={openEntry}
                onOpenEntryStudio={() => openEntryStudio()}
              />
            ) : page === 'admin' ? (
              <AdminPage key={cloud.session?.user.id || 'signed-out'} cloud={cloud} access={adminAccess} />
            ) : page === 'settings' ? (
              <SettingsPage
                workspace={workspace}
                cloud={cloud}
                storageBlocked={storageBlocked}
                onEditUniverse={() => setUniverseEditor(true)}
                onExportJson={exportJson}
                onExportMarkdown={exportMarkdown}
                onExportHtml={exportHtml}
                onExportZip={exportZip}
                onImport={importBackup}
                onImportMarkdown={importMarkdown}
                importScope={searchScope}
                onImportMarkdownBatch={importMarkdownBatch}
                onRestore={archiveEntry}
                onRecoverDraft={(recovered) => setEditor({ type: recovered.value.form.type, recovered })}
                onStartFresh={startFresh}
                onSaveCustomType={saveCustomTypeDefinition}
                onDeleteCustomType={deleteCustomTypeDefinition}
              />
            ) : (
              <ArchivePage
                key={`${page}:${searchScope}`}
                {...shared}
                page={page}
                onAddLocationParent={addLocationParent}
                onRemoveLocationParent={removeConnection}
                onSaveView={saveArchiveView}
                onDeleteView={deleteArchiveView}
              />
            )}
          </div>
        </main>
        <footer className="app-footer">
          <span>✧ &nbsp; MYTHOS CODEX</span>
          <span>YOUR WORLD IS WORTH REMEMBERING</span>
          <span>MADE FOR WORLDBUILDERS</span>
        </footer>
      </div>
      {searchOpen && (
        <SearchDialog
          key={searchScope}
          workspace={workspace}
          recentSearches={visibleRecentSearches}
          onRememberSearch={rememberSearch}
          onClearRecent={() => setRecentSearches({ scope: searchScope, terms: [] })}
          onClose={() => setSearchOpen(false)}
          onOpenEntry={openEntry}
        />
      )}
      {selected && !editor && !connectId && !connectionEditor && (
        <EntryDetail
          key={selected.id}
          entry={selected}
          entries={workspace.entries}
          relationships={workspace.relationships}
          onClose={() => setSelectedId(null)}
          onEdit={() => {
            setEditor({ entry: selected, type: selected.type });
            setSelectedId(null);
          }}
          onCompleteWithAi={() => openEntryStudio(selected.id)}
          aiBlocked={cloud.busy}
          onFavorite={() => toggleFavorite(selected.id)}
          onArchive={() => archiveEntry(selected.id)}
          onOpenEntry={openEntry}
          onConnect={() => {
            setConnectId(selected.id);
            setSelectedId(null);
          }}
          onEditRelationship={(id) => {
            const original = workspace.relationships.find((link) => link.id === id);
            if (!original) return;
            setConnectionEditor({ anchorId: selected.id, original: { ...original } });
            setSelectedId(null);
          }}
          onRemoveRelationship={removeConnection}
          onRestoreRevision={(revisionId) => {
            const matches = selected.revisions.filter((revision) => revision.id === revisionId);
            if (matches.length !== 1) {
              notify('This version cannot be restored because its ID is missing or ambiguous.');
              return;
            }
            if (JSON.stringify(snapshotEntry(selected)) === JSON.stringify(matches[0].snapshot)) {
              notify('This version already matches the current entry.');
              return;
            }
            if (window.confirm('Restore this revision? Your current version will be saved to history.')) {
              setWorkspace((current) => ({
                ...current,
                entries: current.entries.map((entry) =>
                  entry.id === selected.id ? restoreRevision(entry, revisionId) : entry,
                ),
              }));
              notify('Revision restored.');
            }
          }}
        />
      )}
      {editor && (
        <EntryEditor
          entry={editor.entry}
          entries={workspace.entries}
          customTypeDefinitions={customTypeDefinitionsOf(workspace)}
          draft={editor.draft}
          recovered={editor.recovered}
          defaultType={editor.type}
          draftScope={draftScope}
          cloud={cloud}
          onClose={() => setEditor(null)}
          onSave={saveEntry}
        />
      )}
      {connectSource && (
        <ConnectDialog
          source={connectSource}
          entries={workspace.entries}
          onClose={() => {
            setConnectId(null);
            setSelectedId(connectSource.id);
          }}
          onSave={saveConnection}
        />
      )}
      {connectionEditor && connectionAnchor && (
        <EditConnectionDialog
          anchor={connectionAnchor}
          relationship={connectionEditor.original}
          entries={workspace.entries}
          onClose={() => {
            setConnectionEditor(null);
            setSelectedId(connectionAnchor.id);
          }}
          onSave={saveConnectionEdit}
        />
      )}
      {collectionEditor && (
        <CollectionEditor
          entries={workspace.entries}
          collection={collectionEditor.collection}
          onClose={() => setCollectionEditor(null)}
          onSave={saveCollection}
          onDelete={() => {
            const editError = collectionEditingError();
            if (editError) return editError;
            const collection = collectionEditor.collection;
            if (collection && window.confirm(`Delete “${collection.name}”? Its entries will be kept.`)) {
              setWorkspace((current) => ({
                ...current,
                collections: current.collections.filter((item) => item.id !== collection.id),
              }));
              setCollectionEditor(null);
              notify('Collection deleted.');
            }
            return null;
          }}
        />
      )}
      {universeEditor && (
        <UniverseEditor
          workspace={workspace}
          onClose={() => setUniverseEditor(false)}
          onSave={(name, description) => {
            setWorkspace((current) => ({
              ...current,
              universe: { ...current.universe, name, description, isSample: false },
            }));
            setUniverseEditor(false);
            notify('Universe updated.');
          }}
        />
      )}
      {pendingImport && (
        <ImportDialog
          workspace={pendingImport}
          onClose={() => setPendingImport(null)}
          onConfirm={() => {
            authorizeReplacement();
            setWorkspace(pendingImport);
            setPendingImport(null);
            navigate('overview');
            notify('Backup loaded.');
          }}
        />
      )}
      {entryStudio && entryStudio.scope === searchScope && (
        <AiEntryStudio
          key={`${entryStudio.scope}:${entryStudio.entryId ?? 'new'}`}
          workspace={workspace}
          scope={entryStudio.scope}
          cloud={cloud}
          initialEntryId={entryStudio.entryId}
          canSave={!storageBlocked && !cloud.busy}
          onApply={applyAiEntries}
          onClose={() => setEntryStudio(null)}
        />
      )}
      {contextualAssistant && contextualAssistant.scope === searchScope && (
        <ContextualAssistant
          key={contextualAssistant.scope}
          area={contextualAssistant.area}
          areaLabel={pageTitles[contextualAssistant.area]}
          source={contextualAssistant.source}
          cloud={cloud}
          onClose={() => setContextualAssistant(null)}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          <span>✦</span> {toast}
        </div>
      )}
    </div>
  );
  return (
    <AssistantLauncherContext.Provider value={{ open: openAssistant, blocked: cloud.busy }}>
      {shell}
    </AssistantLauncherContext.Provider>
  );
}
