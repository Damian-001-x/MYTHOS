import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUp,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  ChevronRight,
  CircleDot,
  Compass,
  FileText,
  FolderOpen,
  Grid2X2,
  Heart,
  LibraryBig,
  Link2,
  List,
  Map as MapIcon,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Upload,
  UsersRound,
  WandSparkles,
} from 'lucide-react';
import { EntryCard, EntryImage, MythosMark, Status, TypeIcon } from './Visuals';
import { EmptyState } from './Dialogs';
import { CloudSettings } from './CloudSettings';
import { ShareSettings } from './ShareSettings';
import { PublicPublishing } from './PublicPublishing';
import { DraftRecoverySettings } from './DraftRecoverySettings';
import { AppearanceStudio } from './AppearanceStudio';
import { CustomTypeSettings } from './CustomTypeSettings';
import { DateSearchBuilder } from './DateSearchBuilder';
import { LocationHierarchy } from './LocationHierarchy';
import { SavedViews, type ViewSettings } from './SavedViews';
import { VisualViews, type VisualViewSettings } from './VisualViews';
import { MarkdownBatchImport } from './MarkdownBatchImport';
import { MarkdownNotes } from './MarkdownNotes';
import { PrintArchive } from './PrintArchive';
import { AssistantPageAction } from './AssistantPageAction';
import { makeStaticHtml } from '../lib/exports';
import { assistantCollectionExcerpt, assistantGraphExcerpt } from '../lib/assistant-context';
import { searchArchiveQuery } from '../lib/advanced-search';
import type {
  MarkdownDuplicatePolicy,
  MarkdownImportItem,
  MarkdownImportResult,
} from '../lib/markdown-import';
import { graphNodeLabel, graphNodeSymbol, makeGraphSvg } from '../lib/graph-image';
import type { CloudArchive } from '../hooks/useCloudArchive';
import type { RecoverableDraft } from '../lib/drafts';
import {
  customTypeDefinitionsOf,
  displayType,
  entryTypes,
  formatRelative,
  visualViewsOf,
  type ArchivePageId,
  type Collection,
  type CustomTypeDefinition,
  type Entry,
  type EntryType,
  type SavedView,
  type TimelineView,
  type VisualView,
  type Workspace,
  typeLabels,
  typeDescriptions,
} from '../lib/archive';

export type Page =
  | 'overview'
  | 'all'
  | 'characters'
  | 'worlds'
  | 'factions'
  | 'abilities'
  | 'artifacts'
  | 'lore'
  | 'species'
  | 'custom'
  | 'timeline'
  | 'relationships'
  | 'collections'
  | 'assistant'
  | 'admin'
  | 'settings';
export const pageType: Partial<Record<Page, EntryType>> = {
  characters: 'Character',
  worlds: 'World',
  factions: 'Faction',
  abilities: 'Ability',
  artifacts: 'Artifact',
  lore: 'Lore',
  species: 'Species',
  custom: 'Custom',
};

interface SharedProps {
  workspace: Workspace;
  onOpen: (id: string) => void;
  onFavorite: (id: string) => void;
  onCreate: (type?: EntryType) => void;
  onNavigate: (page: Page) => void;
  onExportCsv: (entries: Entry[]) => void;
}
interface VisualViewActions {
  onSaveVisualView: (view: VisualView) => string | null;
  onDeleteVisualView: (id: string) => boolean;
}

export function Overview({
  workspace,
  onOpen,
  onFavorite,
  onCreate,
  onNavigate,
  onOpenCollection,
}: SharedProps & { onOpenCollection: (id: string) => void }) {
  const active = workspace.entries.filter((entry) => !entry.archivedAt);
  const byRecentEdit = [...active].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const recent = byRecentEdit.slice(0, 3);
  const favoriteEntries = byRecentEdit.filter((entry) => entry.favorite);
  const draftEntries = byRecentEdit.filter((entry) => entry.status === 'Draft');
  const reviewEntries = byRecentEdit.filter(
    (entry) =>
      entry.status === 'Provisional' ||
      entry.status === 'Disputed' ||
      (entry.type === 'Event' && entry.eventOrder === null),
  );
  const newEntries = [...active].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const dashboardLists = [
    {
      key: 'favorites',
      eyebrow: 'CLOSE AT HAND',
      title: 'Favorite entries',
      entries: favoriteEntries,
      empty: 'Favorite an entry to keep it close at hand.',
      detail: (entry: Entry) => displayType(entry),
    },
    {
      key: 'drafts',
      eyebrow: 'STORIES IN PROGRESS',
      title: 'Draft entries',
      entries: draftEntries,
      empty: 'Saved entries marked Draft will appear here.',
      detail: (entry: Entry) => `Updated · ${formatRelative(entry.updatedAt)}`,
    },
    {
      key: 'review',
      eyebrow: 'OPTIONAL FOLLOW-UPS',
      title: 'Review suggestions',
      entries: reviewEntries,
      empty: 'No provisional or disputed entries or events without a timeline order.',
      detail: (entry: Entry) =>
        [
          entry.status === 'Provisional' || entry.status === 'Disputed' ? entry.status : '',
          entry.type === 'Event' && entry.eventOrder === null ? 'No timeline order' : '',
        ]
          .filter(Boolean)
          .join(' · '),
    },
    {
      key: 'created',
      eyebrow: 'NEW IN YOUR ARCHIVE',
      title: 'Recently created',
      entries: newEntries,
      empty: 'New entries will appear here.',
      detail: (entry: Entry) => `Created · ${formatRelative(entry.createdAt)}`,
    },
  ];
  const activeIds = new Set(active.map((entry) => entry.id));
  const activeById = new Map(active.map((entry) => [entry.id, entry]));
  const featuredCollections = workspace.collections.slice(0, 3).map((collection) => {
    const members = collection.entryIds.flatMap((id) => {
      const entry = activeById.get(id);
      return entry ? [entry] : [];
    });
    return { collection, first: members[0], count: members.length };
  });
  const linkCount = workspace.relationships.filter(
    (link) => activeIds.has(link.sourceId) && activeIds.has(link.targetId),
  ).length;
  const stats = [
    {
      title: 'Total entries',
      number: active.length,
      detail: 'Stories in your archive',
      icon: LibraryBig,
      page: 'all' as Page,
    },
    {
      title: 'Characters',
      number: active.filter((entry) => entry.type === 'Character').length,
      detail: 'Lives & legends',
      icon: UsersRound,
      page: 'characters' as Page,
    },
    {
      title: 'Worlds & realms',
      number: active.filter((entry) => entry.type === 'World').length,
      detail: 'Places to discover',
      icon: MapIcon,
      page: 'worlds' as Page,
    },
    {
      title: 'Connections',
      number: linkCount,
      detail: 'Threads between stories',
      icon: Link2,
      page: 'relationships' as Page,
    },
  ];
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const portalCategories: {
    page: Page;
    title: string;
    description: string;
    type: EntryType;
    fallback: string;
    icon: typeof MapIcon;
  }[] = [
    {
      page: 'worlds',
      title: 'Worlds & realms',
      description: 'Places to discover',
      type: 'World',
      fallback: '/images/realm-card.webp',
      icon: MapIcon,
    },
    {
      page: 'characters',
      title: 'Characters',
      description: 'Lives & legends',
      type: 'Character',
      fallback: '/images/character.webp',
      icon: UsersRound,
    },
    {
      page: 'factions',
      title: 'Factions',
      description: 'Orders & kingdoms',
      type: 'Faction',
      fallback: '/images/keeper.webp',
      icon: Compass,
    },
    {
      page: 'lore',
      title: 'Lore & history',
      description: 'The written word',
      type: 'Lore',
      fallback: '/images/artifact.webp',
      icon: BookOpen,
    },
  ];
  return (
    <>
      <div className="welcome-row">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-star">✦</span> YOUR CREATIVE UNIVERSE
          </p>
          <h1>
            Welcome back, <em>Archivist.</em>
          </h1>
          <p className="page-subtitle">Every great story begins with a world worth remembering.</p>
        </div>
        <div className="date-display">
          <CalendarDays size={15} /> {today}
        </div>
      </div>
      <div className="codex-stage">
        <section className="hero-banner" aria-label={`Featured universe: ${workspace.universe.name}`}>
          <div className="hero-image" />
          <div className="hero-scrim" />
          <div className="hero-content">
            <p className="hero-kicker">
              <span>✦</span> YOUR FEATURED UNIVERSE
            </p>
            <h2>{workspace.universe.name}</h2>
            <p>{workspace.universe.description}</p>
            <div className="hero-actions">
              <button className="button button-gold" onClick={() => onNavigate('all')}>
                Explore universe <ArrowRight size={16} />
              </button>
              <span className="hero-entry-count">
                <span /> {active.length} {active.length === 1 ? 'entry' : 'entries'} in this world
              </span>
            </div>
          </div>
          <div className="hero-corner">
            <span>{workspace.universe.isSample ? 'SAMPLE UNIVERSE' : 'YOUR UNIVERSE'}</span>
            <MythosMark size={36} />
          </div>
          <div className="hero-bottom-line">
            <span>THE GRAND ARCHIVE OF WORLDS</span>
            <span>01 / 01</span>
          </div>
        </section>
        <nav className="codex-portals" aria-label="Browse the codex by category">
          {portalCategories.map(({ page, title, description, type, fallback, icon: Icon }, index) => {
            const entries = byRecentEdit.filter((entry) => entry.type === type);
            const cover = entries.find((entry) => entry.image);
            return (
              <button className="codex-portal" type="button" key={page} onClick={() => onNavigate(page)}>
                <span className="sr-only">Browse </span>
                <span className="codex-portal-art" aria-hidden="true">
                  {cover ? <EntryImage entry={cover} /> : <img src={fallback} alt="" loading="lazy" />}
                </span>
                <span className="codex-portal-number" aria-hidden="true">
                  {String(index + 1).padStart(2, '0')} / 04
                </span>
                <span className="codex-portal-copy">
                  <Icon size={20} strokeWidth={1.35} aria-hidden="true" />
                  <strong>{title}</strong>
                  <small>
                    {entries.length} {entries.length === 1 ? 'entry' : 'entries'} · {description}
                  </small>
                  <span className="codex-portal-arrow">
                    Explore <ArrowUpRight size={15} aria-hidden="true" />
                  </span>
                </span>
              </button>
            );
          })}
        </nav>
      </div>
      <div className="stats-grid">
        {stats.map(({ title, number, detail, icon: Icon, page }) => (
          <button className="stat-card" key={title} onClick={() => onNavigate(page)}>
            <span className="stat-icon">
              <Icon size={19} strokeWidth={1.45} />
            </span>
            <span className="stat-copy">
              <span className="stat-title">{title}</span>
              <span className="stat-value">{String(number).padStart(2, '0')}</span>
              <span className="stat-detail">{detail}</span>
            </span>
            <ArrowUpRight className="stat-arrow" size={15} />
          </button>
        ))}
      </div>
      <div className="dashboard-columns">
        <section className="recent-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">PICK UP WHERE YOU LEFT OFF</p>
              <h2>
                Recently edited <span className="heading-spark">✦</span>
              </h2>
              <p>Your latest stories, ready when you are.</p>
            </div>
            <button className="text-link" onClick={() => onNavigate('all')}>
              View all entries <ArrowRight size={15} />
            </button>
          </div>
          {recent.length ? (
            <div className="entry-grid recent-grid">
              {recent.map((entry) => (
                <EntryCard
                  key={entry.id}
                  entry={entry}
                  onOpen={() => onOpen(entry.id)}
                  onFavorite={() => onFavorite(entry.id)}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              title="Your story starts here"
              description="Create your first entry and begin filling the pages of your world."
              action="Create an entry"
              onAction={() => onCreate()}
            />
          )}
          <div className="dashboard-footnote">
            <span>✧</span> A LITTLE AT A TIME, A WORLD TAKES SHAPE <span className="footnote-line" />
          </div>
        </section>
        <aside className="dashboard-aside">
          <div className="aside-card connection-feature">
            <div className="aside-heading">
              <div>
                <p className="eyebrow">THE BIGGER PICTURE</p>
                <h3>Everything is connected.</h3>
              </div>
              <span className="aside-icon">
                <Sparkles size={16} />
              </span>
            </div>
            <p>Follow the threads that bring your world to life.</p>
            <div className="mini-web" aria-hidden="true">
              <svg viewBox="0 0 250 108">
                <path
                  d="M47 71 91 29 143 68 200 34M91 29 143 68 112 91M47 71 112 91 200 34"
                  fill="none"
                  stroke="#8e7856"
                  strokeOpacity=".5"
                  strokeWidth="1"
                />
                <circle cx="47" cy="71" r="16" fill="#282523" stroke="#967a50" />
                <circle cx="91" cy="29" r="21" fill="#2a2725" stroke="#c5a46b" />
                <circle cx="143" cy="68" r="24" fill="#302a25" stroke="#d0ad72" />
                <circle cx="200" cy="34" r="17" fill="#282523" stroke="#967a50" />
                <circle cx="112" cy="91" r="11" fill="#282523" stroke="#967a50" />
                <path
                  d="M138 68h10m-5-5v10M86 29h10m-5-5v10M43 71h8m-4-4v8M196 34h8m-4-4v8"
                  stroke="#c5a46b"
                  strokeWidth="1"
                />
              </svg>
            </div>
            <button className="aside-link" onClick={() => onNavigate('relationships')}>
              Explore relationship web <ArrowRight size={15} />
            </button>
          </div>
          <div className="aside-card activity-card">
            <div className="aside-heading">
              <div>
                <p className="eyebrow">FROM YOUR ARCHIVE</p>
                <h3>Recent activity</h3>
              </div>
              <CircleDot size={16} className="subtle-icon" />
            </div>
            {recent.length ? (
              <div className="activity-list">
                {recent.slice(0, 3).map((entry) => (
                  <button key={entry.id} onClick={() => onOpen(entry.id)}>
                    <span className="activity-thumb">
                      <EntryImage entry={entry} />
                    </span>
                    <span className="activity-copy">
                      <strong>{entry.title}</strong>
                      <small>Updated · {formatRelative(entry.updatedAt)}</small>
                    </span>
                    <ChevronRight size={14} />
                  </button>
                ))}
              </div>
            ) : (
              <p className="empty-inline">Your recent edits will appear here.</p>
            )}
          </div>
          <section className="aside-card activity-card dashboard-list" aria-labelledby="overview-collections">
            <div className="aside-heading">
              <div>
                <p className="eyebrow">CURATED STORIES</p>
                <h3 id="overview-collections">Featured collections</h3>
              </div>
              <FolderOpen size={16} className="subtle-icon" aria-hidden="true" />
            </div>
            {featuredCollections.length ? (
              <>
                <div className="activity-list">
                  {featuredCollections.map(({ collection, first, count }) => (
                    <button key={collection.id} onClick={() => onOpenCollection(collection.id)}>
                      <span className="activity-thumb dashboard-collection-thumb" aria-hidden="true">
                        {first ? <EntryImage entry={first} /> : <FolderOpen size={16} />}
                      </span>
                      <span className="activity-copy">
                        <strong>{collection.name}</strong>
                        <small>
                          {count} {count === 1 ? 'active entry' : 'active entries'}
                        </small>
                      </span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  ))}
                </div>
                <p className="dashboard-list-more">
                  The first three in collection order appear here. Arrange collections to change them.
                </p>
              </>
            ) : (
              <p className="empty-inline dashboard-list-empty">Create a collection to feature it here.</p>
            )}
            <button
              className="text-button dashboard-collections-link"
              onClick={() => onNavigate('collections')}
            >
              View all collections <ArrowRight size={14} aria-hidden="true" />
            </button>
          </section>
          {dashboardLists.map((list) => (
            <section
              className="aside-card activity-card dashboard-list"
              key={list.key}
              aria-labelledby={`overview-${list.key}`}
            >
              <div className="aside-heading">
                <div>
                  <p className="eyebrow">{list.eyebrow}</p>
                  <h3 id={`overview-${list.key}`}>{list.title}</h3>
                </div>
                <span className="dashboard-list-count">
                  <span className="sr-only">Total entries: </span>
                  {list.entries.length}
                </span>
              </div>
              {list.entries.length ? (
                <>
                  <div className="activity-list">
                    {list.entries.slice(0, 3).map((entry) => (
                      <button key={entry.id} onClick={() => onOpen(entry.id)}>
                        <span className="activity-thumb">
                          <EntryImage entry={entry} />
                        </span>
                        <span className="activity-copy">
                          <strong>{entry.title}</strong>
                          <small>{list.detail(entry)}</small>
                        </span>
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                  {list.entries.length > 3 && (
                    <p className="dashboard-list-more">
                      Showing 3 of {list.entries.length}. Find more in All entries.
                    </p>
                  )}
                </>
              ) : (
                <p className="empty-inline dashboard-list-empty">{list.empty}</p>
              )}
              {list.key === 'review' && (
                <p className="dashboard-list-more">
                  Based on status and timeline order only. These are prompts, not errors or canon changes.
                </p>
              )}
            </section>
          ))}
        </aside>
      </div>
    </>
  );
}

export function ArchivePage({
  workspace,
  page,
  onOpen,
  onFavorite,
  onCreate,
  onExportCsv,
  onAddLocationParent,
  onRemoveLocationParent,
  onSaveView,
  onDeleteView,
}: SharedProps & {
  page: ArchivePageId;
  onAddLocationParent: (childId: string, parentId: string) => string | null;
  onRemoveLocationParent: (id: string) => void;
  onSaveView: (view: SavedView) => string | null;
  onDeleteView: (id: string) => boolean;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<SavedView['status']>('All statuses');
  const [tag, setTag] = useState('');
  const [filterType, setFilterType] = useState<SavedView['filterType']>('All types');
  const [sort, setSort] = useState<SavedView['sort']>('Recently edited');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  // Reading is a presentation-only mode. Saved views continue to use their
  // existing grid/list format, so no archive or database migration is needed.
  const [readingRoom, setReadingRoom] = useState(page === 'lore');
  const [readingId, setReadingId] = useState<string | null>(null);
  const readingTitleId = useId();
  const [pageNumber, setPageNumber] = useState(1);
  const type = pageType[page];
  const title = type ? typeLabels[type] : 'All entries';
  const description = type ? typeDescriptions[type] : 'Every character, place, and story in your universe.';
  const tags = [
    ...new Set(
      workspace.entries
        .filter((entry) => !entry.archivedAt && (!type || entry.type === type))
        .flatMap((entry) => entry.tags),
    ),
  ].sort();
  const search = useMemo(
    () => searchArchiveQuery(workspace.entries, workspace.relationships, query, workspace.collections),
    [workspace.entries, workspace.relationships, workspace.collections, query],
  );
  const results = useMemo(() => {
    let items = search.entries.filter(
      (entry) =>
        (!type || entry.type === type) &&
        (filterType === 'All types' || entry.type === filterType) &&
        (status === 'All statuses' || entry.status === status) &&
        (!tag || entry.tags.includes(tag)) &&
        (!favoritesOnly || entry.favorite),
    );
    items = [...items].sort((a, b) =>
      sort === 'Name A–Z'
        ? a.title.localeCompare(b.title)
        : sort === 'Newest created'
          ? b.createdAt.localeCompare(a.createdAt)
          : b.updatedAt.localeCompare(a.updatedAt),
    );
    return items;
  }, [search.entries, type, filterType, status, tag, sort, favoritesOnly]);
  useEffect(() => setPageNumber(1), [query, status, tag, filterType, sort, type, favoritesOnly]);
  const totalPages = Math.max(1, Math.ceil(results.length / 24));
  const safePage = Math.min(pageNumber, totalPages);
  const visibleResults = results.slice((safePage - 1) * 24, safePage * 24);
  const readingEntry = visibleResults.find((entry) => entry.id === readingId) ?? visibleResults[0];
  const hasFilters =
    !!query || status !== 'All statuses' || !!tag || filterType !== 'All types' || favoritesOnly;
  const viewSettings: ViewSettings = { page, query, status, tag, filterType, sort, favoritesOnly, layout };
  return (
    <>
      <div className="page-heading archive-masthead" data-archive-page={page}>
        <div>
          <p className="eyebrow">
            <span className="eyebrow-star">✦</span> YOUR CODEX
          </p>
          <h1>
            {title}
            <span className="title-count">{results.length}</span>
          </h1>
          <p className="page-subtitle">{description}</p>
        </div>
        <button className="button button-gold" onClick={() => onCreate(type)}>
          <Plus size={17} /> New entry
        </button>
      </div>
      {page === 'worlds' && (
        <LocationHierarchy
          workspace={workspace}
          onOpen={onOpen}
          onAddParent={onAddLocationParent}
          onRemoveParent={onRemoveLocationParent}
        />
      )}
      <div className="archive-toolbar">
        <div className="list-search">
          <Search size={17} />
          <input
            aria-label={`Search ${title}`}
            placeholder="Search this archive..."
            maxLength={500}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button onClick={() => setQuery('')} aria-label="Clear search">
              ×
            </button>
          )}
        </div>
        <div className="toolbar-controls">
          {!type && (
            <select
              aria-label="Filter by entry type"
              value={filterType}
              onChange={(event) => setFilterType(event.target.value as SavedView['filterType'])}
            >
              <option>All types</option>
              {entryTypes.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          )}
          <select aria-label="Filter by tag" value={tag} onChange={(event) => setTag(event.target.value)}>
            <option value="">All tags</option>
            {tag && !tags.includes(tag) && <option value={tag}>{tag} (not used by active entries)</option>}
            {tags.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <select
            aria-label="Filter by canon status"
            value={status}
            onChange={(event) => setStatus(event.target.value as SavedView['status'])}
          >
            <option>All statuses</option>
            <option>Canon</option>
            <option>Draft</option>
            <option>Provisional</option>
            <option>Disputed</option>
            <option>Deprecated</option>
            <option>Alternate</option>
          </select>
          <select
            aria-label="Sort entries"
            value={sort}
            onChange={(event) => setSort(event.target.value as SavedView['sort'])}
          >
            <option>Recently edited</option>
            <option>Newest created</option>
            <option>Name A–Z</option>
          </select>
          <button
            className={`button button-subtle favorites-filter ${favoritesOnly ? 'active' : ''}`}
            aria-pressed={favoritesOnly}
            onClick={() => setFavoritesOnly((value) => !value)}
          >
            <Heart size={14} fill={favoritesOnly ? 'currentColor' : 'none'} /> Favorites
          </button>
          <div
            className={`view-toggle ${layout === 'list' && !readingRoom ? 'is-list' : ''} ${page === 'lore' ? 'has-reading-view' : ''}`}
            role="group"
            aria-label="Archive layout"
          >
            <button
              type="button"
              className={layout === 'grid' && !readingRoom ? 'active' : ''}
              aria-label="Grid view"
              aria-pressed={layout === 'grid' && !readingRoom}
              title="Grid view"
              onClick={() => {
                setReadingRoom(false);
                setLayout('grid');
              }}
            >
              <Grid2X2 size={16} />
            </button>
            <button
              type="button"
              className={layout === 'list' && !readingRoom ? 'active' : ''}
              aria-label="List view"
              aria-pressed={layout === 'list' && !readingRoom}
              title="List view"
              onClick={() => {
                setReadingRoom(false);
                setLayout('list');
              }}
            >
              <List size={17} />
            </button>
            {page === 'lore' && (
              <button
                type="button"
                className={readingRoom ? 'active' : ''}
                aria-label="Reading view"
                aria-pressed={readingRoom}
                title="Reading view"
                onClick={() => setReadingRoom(true)}
              >
                <BookOpen size={16} />
              </button>
            )}
          </div>
        </div>
      </div>
      <details className="advanced-search-help">
        <summary>Advanced search tips</summary>
        <p>
          Start a search with <code>? </code> to combine conditions. All conditions must match; put a minus
          sign before one to exclude it. Use quotes for values with spaces.
        </p>
        <p>
          Examples: <code>? type:Character tag:Starbound -status:Draft</code> or{' '}
          <code>? field:&quot;Birthplace=Moonhaven&quot; linked:&quot;Astral Compass&quot;</code>.
        </p>
        <p>
          Fields: <code>text:</code>, <code>title:</code>, <code>summary:</code>, <code>notes:</code>,{' '}
          <code>alias:</code>, <code>tag:</code>, <code>type:</code>, <code>status:</code>,{' '}
          <code>field:</code>, <code>linked:</code>, <code>link:</code> (connection type), and{' '}
          <code>has:</code> (image, links, notes, details, aliases, revisions, or collection). Use{' '}
          <code>collection:&quot;name&quot;</code> for membership and <code>favorite:true</code> or{' '}
          <code>favorite:false</code> for favorites. Tag, type, status, collection name, detail label, and
          connection type match exactly; other text values match part of the text. Searches are
          case-insensitive. Saved views keep the query.
        </p>
        <p>
          Filter creation or edit dates using UTC calendar days:{' '}
          <code>? created:&gt;=2026-01-01 updated:&lt;=2026-12-31</code>. Use <code>=</code> or no comparison
          for one day, and <code>&lt;</code>, <code>&lt;=</code>, <code>&gt;</code>, or <code>&gt;=</code> for
          before or after. For fictional timeline text, use <code>eventdate:</code>, <code>calendar:</code>,{' '}
          <code>era:</code>, or <code>precision:exact</code> (also unspecified, approximate, range, unknown).
          These text filters do not interpret or order fictional dates.
        </p>
        <DateSearchBuilder query={query} onChange={setQuery} />
      </details>
      {search.error && (
        <p className="advanced-search-error" role="status">
          {search.error}
        </p>
      )}
      <SavedViews
        views={workspace.savedViews.filter((view) => view.page === page)}
        current={viewSettings}
        onApply={(view) => {
          setQuery(view.query);
          setStatus(view.status);
          setTag(view.tag);
          setFilterType(view.filterType);
          setSort(view.sort);
          setFavoritesOnly(view.favoritesOnly);
          setLayout(view.layout);
          setReadingRoom(false);
          setPageNumber(1);
        }}
        onSave={onSaveView}
        onDelete={onDeleteView}
      />
      {page === 'lore' && readingRoom && (
        <p className="reading-mode-note" role="note">
          Reading view is temporary. Saved views keep these filters and the {layout} layout.
        </p>
      )}
      <div className="archive-caption">
        <span role="status">
          {results.length} {results.length === 1 ? 'ENTRY' : 'ENTRIES'}{' '}
          {hasFilters ? 'FOUND' : 'IN YOUR ARCHIVE'}
        </span>
        <div className="archive-caption-actions">
          <span>{sort.toUpperCase()}</span>
          <button
            className="text-button"
            disabled={!results.length}
            aria-describedby="csv-export-description"
            title="Export all matching entries, including other pages; notes and images are omitted."
            onClick={() => onExportCsv(results)}
          >
            <ArrowDownToLine size={14} /> Export filtered CSV
          </button>
          <span id="csv-export-description" className="sr-only">
            Exports all matching entries, including other pages. Notes, images and history are omitted.
          </span>
        </div>
      </div>
      {results.length ? (
        page === 'lore' && readingRoom && readingEntry ? (
          <section className="reading-room" aria-label="Lore reading room">
            <span className="sr-only" role="status" aria-atomic="true">
              Previewing {readingEntry.title}.
            </span>
            <nav className="reading-index" aria-label="Lore entries">
              <p className="reading-index-label">
                THE LORE INDEX <span>{visibleResults.length}</span>
              </p>
              {visibleResults.map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  className={`reading-index-item ${entry.id === readingEntry.id ? 'selected' : ''}`}
                  aria-pressed={entry.id === readingEntry.id}
                  onClick={() => setReadingId(entry.id)}
                >
                  <span className="sr-only">Preview </span>
                  <strong>{entry.title}</strong>
                  <span>{entry.summary || 'A story waiting to be written.'}</span>
                  <small>Edited {formatRelative(entry.updatedAt)}</small>
                </button>
              ))}
            </nav>
            <article className="reading-page" aria-labelledby={readingTitleId}>
              <div className="reading-page-topline">
                <p className="eyebrow">✦ &nbsp; THE LIVING ARCHIVE / LORE</p>
                <button className="text-button" type="button" onClick={() => onOpen(readingEntry.id)}>
                  Open full entry <ArrowUpRight size={15} />
                </button>
              </div>
              <h2 id={readingTitleId}>{readingEntry.title}</h2>
              <div className="reading-page-meta">
                <Status status={readingEntry.status} />
                <span>Edited {formatRelative(readingEntry.updatedAt)}</span>
                <button
                  className={`icon-button ${readingEntry.favorite ? 'is-favorite' : ''}`}
                  type="button"
                  onClick={() => onFavorite(readingEntry.id)}
                  aria-label={
                    readingEntry.favorite
                      ? `Remove ${readingEntry.title} from favorites`
                      : `Add ${readingEntry.title} to favorites`
                  }
                  aria-pressed={readingEntry.favorite}
                >
                  <Heart size={17} fill={readingEntry.favorite ? 'currentColor' : 'none'} />
                </button>
              </div>
              {readingEntry.summary && <p className="reading-summary">{readingEntry.summary}</p>}
              {readingEntry.tags.length > 0 && (
                <div className="tag-list reading-tags" role="group" aria-label="Tags">
                  {readingEntry.tags.map((item) => (
                    <span className="tag" key={item}>
                      {item}
                    </span>
                  ))}
                </div>
              )}
              <div className="detail-body reading-page-body">
                {readingEntry.body ? (
                  <MarkdownNotes body={readingEntry.body} entries={workspace.entries} onOpenEntry={onOpen} />
                ) : (
                  'No notes yet. Add the details that make this entry yours.'
                )}
              </div>
            </article>
          </section>
        ) : layout === 'grid' ? (
          <div className="entry-grid archive-grid">
            {visibleResults.map((entry) => (
              <EntryCard
                key={entry.id}
                entry={entry}
                onOpen={() => onOpen(entry.id)}
                onFavorite={() => onFavorite(entry.id)}
              />
            ))}
          </div>
        ) : (
          <div className="archive-list">
            {visibleResults.map((entry) => (
              <div className="archive-list-row" key={entry.id}>
                <button onClick={() => onOpen(entry.id)} className="archive-list-main">
                  <span className="list-thumb">
                    <EntryImage entry={entry} />
                  </span>
                  <span className="list-name">
                    <strong>{entry.title}</strong>
                    <small>{entry.summary || 'A story waiting to be written.'}</small>
                  </span>
                  <span className="list-type">
                    <TypeIcon type={entry.type} size={15} /> {displayType(entry)}
                  </span>
                  <Status status={entry.status} />
                  <span className="list-date">{formatRelative(entry.updatedAt)}</span>
                  <ChevronRight size={16} />
                </button>
                <button
                  className={`icon-button ${entry.favorite ? 'is-favorite' : ''}`}
                  onClick={() => onFavorite(entry.id)}
                  aria-label={
                    entry.favorite
                      ? `Remove ${entry.title} from favorites`
                      : `Add ${entry.title} to favorites`
                  }
                  aria-pressed={entry.favorite}
                >
                  <Heart size={16} fill={entry.favorite ? 'currentColor' : 'none'} />
                </button>
              </div>
            ))}
          </div>
        )
      ) : (
        <EmptyState
          title={hasFilters ? 'No entries found' : `No ${title.toLowerCase()} yet`}
          description={
            hasFilters
              ? 'Try a different search or clear your filters.'
              : 'Start with a single idea. There is always more to discover.'
          }
          action={hasFilters ? 'Clear filters' : 'Create an entry'}
          onAction={() => {
            if (hasFilters) {
              setQuery('');
              setStatus('All statuses');
              setTag('');
              setFilterType('All types');
              setFavoritesOnly(false);
            } else onCreate(type);
          }}
        />
      )}
      {totalPages > 1 && (
        <div className="pagination">
          <span>
            Page {safePage} of {totalPages} · {results.length} entries
          </span>
          <div>
            <button
              className="button button-subtle"
              disabled={safePage === 1}
              onClick={() => setPageNumber(safePage - 1)}
            >
              Previous
            </button>
            <button
              className="button button-subtle"
              disabled={safePage === totalPages}
              onClick={() => setPageNumber(safePage + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function CollectionsPage({
  workspace,
  onOpen,
  onFavorite,
  onCreateCollection,
  onEditCollection,
  onMoveCollection,
  cloudBusy,
  initialCollectionId,
}: SharedProps & {
  onCreateCollection: () => void;
  onEditCollection: (collection: Collection) => void;
  onMoveCollection: (id: string, direction: -1 | 1) => boolean;
  cloudBusy: boolean;
  initialCollectionId: string | null;
}) {
  const [selected, setSelected] = useState<string | null>(initialCollectionId);
  const [orderTarget, setOrderTarget] = useState('');
  const [orderMessage, setOrderMessage] = useState('');
  const orderHelpId = useId();
  const earlierRef = useRef<HTMLButtonElement>(null);
  const laterRef = useRef<HTMLButtonElement>(null);
  const orderId = workspace.collections.some((item) => item.id === orderTarget)
    ? orderTarget
    : (workspace.collections[0]?.id ?? '');
  const orderPosition = workspace.collections.findIndex((item) => item.id === orderId);
  function moveSelectedCollection(direction: -1 | 1) {
    const nextPosition = orderPosition + direction;
    if (!orderId || orderPosition < 0 || nextPosition < 0 || nextPosition >= workspace.collections.length)
      return;
    if (!onMoveCollection(orderId, direction)) return;
    setOrderMessage(
      `${workspace.collections[orderPosition].name} moved to position ${nextPosition + 1} of ${workspace.collections.length}.`,
    );
    if (nextPosition === 0) requestAnimationFrame(() => laterRef.current?.focus());
    else if (nextPosition === workspace.collections.length - 1)
      requestAnimationFrame(() => earlierRef.current?.focus());
  }
  const collection = workspace.collections.find((item) => item.id === selected);
  const selectedHeading = useRef<HTMLHeadingElement>(null);
  const collectionListHeading = useRef<HTMLHeadingElement>(null);
  const hadSelection = useRef(false);
  useEffect(() => {
    if (collection) hadSelection.current = true;
    else if (!hadSelection.current) return;
    else hadSelection.current = false;
    const frame = requestAnimationFrame(() =>
      (collection ? selectedHeading.current : collectionListHeading.current)?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [collection?.id]);
  const members = collection
    ? collection.entryIds.flatMap((id) => {
        const item = workspace.entries.find((entry) => entry.id === id && !entry.archivedAt);
        return item ? [item] : [];
      })
    : [];
  if (collection)
    return (
      <>
        <button className="back-link" onClick={() => setSelected(null)}>
          <ArrowLeft size={15} /> All collections
        </button>
        <div className="page-heading">
          <div>
            <p className="eyebrow">YOUR CURATED COLLECTION</p>
            <h1 ref={selectedHeading} tabIndex={-1}>
              {collection.name}
              <span className="title-count">{members.length}</span>
            </h1>
            <p className="page-subtitle">
              {collection.description || 'A collection of stories from your world.'}
            </p>
          </div>
          <div className="page-heading-actions">
            <AssistantPageAction
              label="Ask AI about this collection"
              source={() => ({
                kind: 'collection',
                label: 'Selected collection and visible member names',
                excerpt: assistantCollectionExcerpt(collection, members),
              })}
            />
            <button className="button button-subtle" onClick={() => onEditCollection(collection)}>
              <Settings2 size={16} /> Edit collection
            </button>
          </div>
        </div>
        {members.length ? (
          <div className="entry-grid archive-grid">
            {members.map((entry) => (
              <EntryCard
                key={entry.id}
                entry={entry}
                onOpen={() => onOpen(entry.id)}
                onFavorite={() => onFavorite(entry.id)}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            title="An empty collection"
            description="Choose a few entries to bring this collection to life."
            action="Edit collection"
            onAction={() => onEditCollection(collection)}
          />
        )}
      </>
    );
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-star">✦</span> GATHER YOUR STORIES
          </p>
          <h1 ref={collectionListHeading} tabIndex={-1}>
            Collections<span className="title-count">{workspace.collections.length}</span>
          </h1>
          <p className="page-subtitle">A place for the stories that belong together.</p>
        </div>
        <div className="page-heading-actions">
          <AssistantPageAction label="Ask AI about collections" />
          <button className="button button-gold" onClick={onCreateCollection}>
            <Plus size={17} /> New collection
          </button>
        </div>
      </div>
      {workspace.collections.length > 1 && (
        <details className="collection-order collection-list-order">
          <summary>Arrange collections</summary>
          <label className="field">
            <span>Collection order</span>
            <select
              size={Math.min(Math.max(workspace.collections.length, 2), 8)}
              value={orderId}
              aria-describedby={orderHelpId}
              onChange={(event) => {
                setOrderTarget(event.currentTarget.value);
                setOrderMessage('');
              }}
            >
              {workspace.collections.map((item, index) => (
                <option key={item.id} value={item.id}>
                  {index + 1}. {item.name}
                </option>
              ))}
            </select>
          </label>
          <p id={orderHelpId} className="collection-order-help">
            Choose a collection and move it earlier or later. Changes save with the archive; entries and their
            order inside collections are unchanged.
          </p>
          <div className="collection-order-actions">
            <button
              ref={earlierRef}
              type="button"
              className="button button-subtle"
              disabled={cloudBusy || orderPosition <= 0}
              onClick={() => moveSelectedCollection(-1)}
            >
              <ArrowUp size={14} /> Move collection earlier
            </button>
            <button
              ref={laterRef}
              type="button"
              className="button button-subtle"
              disabled={cloudBusy || orderPosition < 0 || orderPosition >= workspace.collections.length - 1}
              onClick={() => moveSelectedCollection(1)}
            >
              <ArrowDown size={14} /> Move collection later
            </button>
          </div>
          <p className="collection-order-message" role="status">
            {orderMessage}
          </p>
        </details>
      )}
      {workspace.collections.length ? (
        <div className="collections-grid">
          {workspace.collections.map((item, index) => {
            const first = item.entryIds
              .map((id) => workspace.entries.find((entry) => entry.id === id && !entry.archivedAt))
              .find(Boolean);
            const count = item.entryIds.filter((id) =>
              workspace.entries.some((entry) => entry.id === id && !entry.archivedAt),
            ).length;
            return (
              <article className="collection-card" key={item.id}>
                <button className="collection-main" onClick={() => setSelected(item.id)}>
                  <div className="collection-art">
                    {first && <EntryImage entry={first} />}
                    <span className="collection-overlay" />
                    <span className="collection-index">COLLECTION 0{index + 1}</span>
                    <FolderOpen size={24} className="collection-symbol" />
                  </div>
                  <div className="collection-copy">
                    <span>
                      {count} {count === 1 ? 'ENTRY' : 'ENTRIES'}
                    </span>
                    <h3>{item.name}</h3>
                    <p>{item.description || 'A collection of stories from your world.'}</p>
                    <span className="collection-open">
                      Explore collection <ArrowRight size={14} />
                    </span>
                  </div>
                </button>
                <button
                  className="collection-edit icon-button"
                  onClick={() => onEditCollection(item)}
                  aria-label={`Edit ${item.name}`}
                  title="Edit collection"
                >
                  <Settings2 size={15} />
                </button>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          title="Nothing collected yet"
          description="Curate a group of entries around a place, idea, or story."
          action="Create a collection"
          onAction={onCreateCollection}
        />
      )}
    </>
  );
}

export function TimelinePage({
  workspace,
  onOpen,
  onCreate,
  onSaveVisualView,
  onDeleteVisualView,
}: SharedProps & VisualViewActions) {
  const [direction, setDirection] = useState<TimelineView['direction']>('Chronological');
  const [era, setEra] = useState('');
  const [calendar, setCalendar] = useState('');
  const [tag, setTag] = useState('');
  const [related, setRelated] = useState('');
  const allEvents = workspace.entries.filter((entry) => entry.type === 'Event' && !entry.archivedAt);
  const eras = [...new Set(allEvents.map((event) => event.eventEra).filter(Boolean))].sort();
  const calendars = [...new Set(allEvents.map((event) => event.eventCalendar).filter(Boolean))].sort();
  const tags = [...new Set(allEvents.flatMap((event) => event.tags))].sort();
  const relatedIds = related
    ? new Set(
        workspace.relationships.flatMap((link) =>
          link.sourceId === related ? [link.targetId] : link.targetId === related ? [link.sourceId] : [],
        ),
      )
    : null;
  const events = allEvents
    .filter(
      (event) =>
        (!era || event.eventEra === era) &&
        (!calendar || event.eventCalendar === calendar) &&
        (!tag || event.tags.includes(tag)) &&
        (!relatedIds || relatedIds.has(event.id)),
    )
    .sort((a, b) => {
      // Events without an explicit order remain at the end in either direction.
      if (a.eventOrder === null && b.eventOrder !== null) return 1;
      if (b.eventOrder === null && a.eventOrder !== null) return -1;
      if (a.eventOrder !== null && b.eventOrder !== null && a.eventOrder !== b.eventOrder)
        return (a.eventOrder - b.eventOrder) * (direction === 'Chronological' ? 1 : -1);
      return a.title.localeCompare(b.title);
    });
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-star">✦</span> THE SHAPE OF HISTORY
          </p>
          <h1>
            Timeline<span className="title-count">{events.length}</span>
          </h1>
          <p className="page-subtitle">The moments that shaped your world, in their own time.</p>
        </div>
        <div className="page-heading-actions">
          <AssistantPageAction label="Ask AI about timelines" />
          <button className="button button-gold" onClick={() => onCreate('Event')}>
            <Plus size={17} /> New event
          </button>
        </div>
      </div>
      <VisualViews
        views={visualViewsOf(workspace).filter((view) => view.kind === 'timeline')}
        current={{ kind: 'timeline', direction, era, calendar, tag, relatedId: related }}
        onApply={(view) => {
          if (view.kind !== 'timeline') return;
          setDirection(view.direction);
          setEra(view.era);
          setCalendar(view.calendar);
          setTag(view.tag);
          setRelated(view.relatedId);
        }}
        onSave={onSaveVisualView}
        onDelete={onDeleteVisualView}
      />
      {allEvents.length ? (
        <div className="timeline-wrap">
          <div className="timeline-intro">
            <span className="timeline-emblem">
              <Compass size={20} />
            </span>
            <div>
              <strong>A history in the making</strong>
              <p>
                Events follow their timeline number. Events without one remain last, even in reverse order.
              </p>
            </div>
          </div>
          <div className="timeline-filters" aria-label="Timeline filters">
            <label>
              Order
              <select
                value={direction}
                onChange={(event) => setDirection(event.target.value as TimelineView['direction'])}
              >
                <option>Chronological</option>
                <option>Reverse chronological</option>
              </select>
            </label>
            <label>
              Era
              <select value={era} onChange={(event) => setEra(event.target.value)}>
                <option value="">All eras</option>
                {era && !eras.includes(era) && <option value={era}>{era} (unavailable)</option>}
                {eras.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Calendar
              <select value={calendar} onChange={(event) => setCalendar(event.target.value)}>
                <option value="">All calendars</option>
                {calendar && !calendars.includes(calendar) && (
                  <option value={calendar}>{calendar} (unavailable)</option>
                )}
                {calendars.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Tag
              <select value={tag} onChange={(event) => setTag(event.target.value)}>
                <option value="">All tags</option>
                {tag && !tags.includes(tag) && <option value={tag}>{tag} (unavailable)</option>}
                {tags.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Connected entry
              <select value={related} onChange={(event) => setRelated(event.target.value)}>
                <option value="">Any connection</option>
                {related &&
                  !workspace.entries.some(
                    (entry) => entry.id === related && !entry.archivedAt && entry.type !== 'Event',
                  ) && <option value={related}>Unavailable saved entry</option>}
                {workspace.entries
                  .filter((entry) => !entry.archivedAt && entry.type !== 'Event')
                  .map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.title}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          {events.length ? (
            <div className="timeline-list">
              {events.map((event, index) => (
                <button className="timeline-event" key={event.id} onClick={() => onOpen(event.id)}>
                  <span className="timeline-dot" />
                  <span className="timeline-date">
                    {event.eventDate || 'DATE UNKNOWN'}
                    {event.eventEndDate ? ` — ${event.eventEndDate}` : ''}
                    <small>
                      {[
                        event.datePrecision !== 'Unspecified' ? event.datePrecision : '',
                        event.eventEra,
                        event.eventCalendar,
                      ]
                        .filter(Boolean)
                        .join(' · ') || `EVENT ${String(index + 1).padStart(2, '0')}`}
                    </small>
                  </span>
                  <span className="timeline-content">
                    <span className="timeline-image">
                      <EntryImage entry={event} />
                    </span>
                    <span>
                      <span className="timeline-status">
                        <Status status={event.status} />
                      </span>
                      <strong>{event.title}</strong>
                      <small>{event.summary}</small>
                    </span>
                    <ArrowUpRight size={17} />
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="empty-inline timeline-empty">No events match these filters.</p>
          )}
        </div>
      ) : (
        <EmptyState
          title="No moments in time yet"
          description="Add an event to begin telling the history of your world."
          action="Create an event"
          onAction={() => onCreate('Event')}
        />
      )}
    </>
  );
}

export function RelationshipsPage({
  workspace,
  onOpen,
  onConnect,
  onSaveVisualView,
  onDeleteVisualView,
}: SharedProps & VisualViewActions & { onConnect: (id: string) => void }) {
  const active = workspace.entries.filter((entry) => !entry.archivedAt);
  const [selectedId, setSelectedId] = useState(active[0]?.id ?? '');
  const [graphQuery, setGraphQuery] = useState('');
  const [relationshipType, setRelationshipType] = useState('');
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [nodeMessage, setNodeMessage] = useState('');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const ids = new Set(active.map((entry) => entry.id));
  const entryById = new Map(active.map((entry) => [entry.id, entry]));
  const hidden = new Set(hiddenIds.filter((id) => ids.has(id)));
  const pinned = pinnedIds.filter((id) => ids.has(id) && !hidden.has(id));
  const pinnedSet = new Set(pinned);
  const expanded = expandedIds.filter((id) => ids.has(id) && !hidden.has(id) && !pinnedSet.has(id));
  const expandedSet = new Set(expanded);
  // Reserve one of the 12 diagram positions for whichever node the creator focuses.
  const retainedCount = pinned.length + expanded.length;
  const eligible = active.filter((entry) => !hidden.has(entry.id));
  const selected = eligible.find((entry) => entry.id === selectedId) ?? eligible[0];
  const selectedPinned = !!selected && pinnedSet.has(selected.id);
  const allRelationships = workspace.relationships.filter(
    (link) => ids.has(link.sourceId) && ids.has(link.targetId),
  );
  const relationshipTypes = [...new Set(allRelationships.map((link) => link.type))].sort();
  const relationships = allRelationships.filter(
    (link) => !relationshipType || link.type === relationshipType,
  );
  const matchingEntries = eligible.filter((entry) =>
    [entry.title, ...entry.aliases].some((value) =>
      value.toLocaleLowerCase().includes(graphQuery.trim().toLocaleLowerCase()),
    ),
  );
  const focusOptions =
    selected && !matchingEntries.some((entry) => entry.id === selected.id)
      ? [selected, ...matchingEntries]
      : matchingEntries;
  const links = selected
    ? relationships.filter((link) => link.sourceId === selected.id || link.targetId === selected.id)
    : [];
  const neighborIds = new Set(links.flatMap((link) => [link.sourceId, link.targetId]));
  const expandableNeighbors = selected
    ? eligible.filter(
        (entry) =>
          entry.id !== selected.id &&
          neighborIds.has(entry.id) &&
          !pinnedSet.has(entry.id) &&
          !expandedSet.has(entry.id),
      )
    : [];
  const shown = selected
    ? [
        selected,
        ...pinned.map((id) => entryById.get(id)!).filter((entry) => entry.id !== selected.id),
        ...expanded.map((id) => entryById.get(id)!).filter((entry) => entry.id !== selected.id),
        ...eligible.filter(
          (entry) =>
            entry.id !== selected.id &&
            !pinnedSet.has(entry.id) &&
            !expandedSet.has(entry.id) &&
            neighborIds.has(entry.id),
        ),
        ...eligible.filter(
          (entry) =>
            entry.id !== selected.id &&
            !pinnedSet.has(entry.id) &&
            !expandedSet.has(entry.id) &&
            !neighborIds.has(entry.id),
        ),
      ].slice(0, 12)
    : [];
  const [linkPage, setLinkPage] = useState(1);
  useEffect(() => setLinkPage(1), [relationshipType]);
  useEffect(() => {
    const currentIds = new Set(
      workspace.entries.filter((entry) => !entry.archivedAt).map((entry) => entry.id),
    );
    setPinnedIds((current) => {
      const next = current.filter((id) => currentIds.has(id));
      return next.length === current.length ? current : next;
    });
    setExpandedIds((current) => {
      const next = current.filter((id) => currentIds.has(id));
      return next.length === current.length ? current : next;
    });
    setHiddenIds((current) => {
      const next = current.filter((id) => currentIds.has(id));
      // If the last visible node was archived, keep the remaining archive
      // reachable rather than leaving the entire diagram hidden.
      if (currentIds.size > 0 && next.length === currentIds.size) {
        const firstActive = workspace.entries.find((entry) => !entry.archivedAt)!;
        return next.filter((id) => id !== firstActive.id);
      }
      return next.length === current.length ? current : next;
    });
  }, [workspace.entries]);
  const graphSettings: VisualViewSettings = {
    kind: 'graph',
    query: graphQuery,
    relationshipType,
    focusId: selected?.id ?? '',
    pinnedIds: pinned,
    expandedIds: expanded,
    hiddenIds: [...hidden],
    zoom,
    panX: pan.x,
    panY: pan.y,
  };
  const linkPages = Math.max(1, Math.ceil(relationships.length / 30));
  const safeLinkPage = Math.min(linkPage, linkPages);
  const visibleLinks = relationships.slice((safeLinkPage - 1) * 30, safeLinkPage * 30);
  const positions = new Map(
    shown.map((entry, index) => {
      if (index === 0) return [entry.id, { x: 450, y: 225 }] as const;
      const angle = ((index - 1) / Math.max(shown.length - 1, 1)) * Math.PI * 2 - Math.PI / 2;
      return [entry.id, { x: 450 + Math.cos(angle) * 285, y: 225 + Math.sin(angle) * 155 }] as const;
    }),
  );
  const viewWidth = 900 / zoom;
  const viewHeight = 450 / zoom;
  function applyGraphView(view: VisualView) {
    if (view.kind !== 'graph') return;
    let nextHidden = view.hiddenIds.filter((id) => ids.has(id));
    if (active.length && nextHidden.length === active.length)
      nextHidden = nextHidden.filter((id) => id !== active[0].id);
    const hiddenSet = new Set(nextHidden);
    const nextPinned = view.pinnedIds.filter((id) => ids.has(id) && !hiddenSet.has(id));
    const nextExpanded = view.expandedIds.filter((id) => ids.has(id) && !hiddenSet.has(id));
    const focus =
      view.focusId && ids.has(view.focusId) && !hiddenSet.has(view.focusId)
        ? view.focusId
        : (active.find((entry) => !hiddenSet.has(entry.id))?.id ?? '');
    const missing =
      nextHidden.length !== view.hiddenIds.length ||
      nextPinned.length !== view.pinnedIds.length ||
      nextExpanded.length !== view.expandedIds.length ||
      (!!view.focusId && focus !== view.focusId);
    setGraphQuery(view.query);
    setRelationshipType(view.relationshipType);
    setSelectedId(focus);
    setPinnedIds(nextPinned);
    setExpandedIds(nextExpanded);
    setHiddenIds(nextHidden);
    setZoom(view.zoom);
    setPan({ x: view.panX, y: view.panY });
    setNodeMessage(
      missing
        ? 'Some saved entries are unavailable; the diagram uses the remaining active entries.'
        : 'Saved diagram view applied.',
    );
  }
  function focusGraphEntry(id: string) {
    const entry = entryById.get(id);
    if (!entry) return;
    if (hidden.has(id)) {
      setHiddenIds((current) => current.filter((item) => item !== id));
      setNodeMessage(`${entry.title} is visible in the diagram again.`);
    }
    setSelectedId(id);
  }
  function toggleSelectedPin() {
    if (!selected || (!selectedPinned && !expandedSet.has(selected.id) && retainedCount >= 11)) return;
    setPinnedIds((current) => {
      const valid = current.filter((id) => ids.has(id) && !hidden.has(id));
      return selectedPinned ? valid.filter((id) => id !== selected.id) : [...valid, selected.id];
    });
    if (!selectedPinned) setExpandedIds((current) => current.filter((id) => id !== selected.id));
    setNodeMessage(`${selected.title} ${selectedPinned ? 'unpinned from' : 'pinned to'} the diagram.`);
  }
  function expandSelectedNeighbors() {
    if (!selected) return;
    const added = expandableNeighbors.slice(0, Math.max(0, 11 - retainedCount));
    if (!added.length) return;
    setExpandedIds((current) => [
      ...new Set([...current.filter((id) => ids.has(id)), ...added.map((entry) => entry.id)]),
    ]);
    const remaining = expandableNeighbors.length - added.length;
    setNodeMessage(
      `${added.length} connected ${added.length === 1 ? 'entry' : 'entries'} kept in the diagram.` +
        (remaining ? ` ${remaining} more could not fit; clear expanded entries or unpin to make room.` : ''),
    );
  }
  function hideSelected() {
    if (!selected || eligible.length <= 1) return;
    const next = eligible.find((entry) => entry.id !== selected.id)!;
    setHiddenIds((current) => [...current.filter((id) => ids.has(id)), selected.id]);
    setPinnedIds((current) => current.filter((id) => id !== selected.id && ids.has(id)));
    setExpandedIds((current) => current.filter((id) => id !== selected.id && ids.has(id)));
    setSelectedId(next.id);
    setNodeMessage(`${selected.title} is hidden from the diagram. Its connections remain in the list.`);
  }
  function downloadGraph(filename: string, content: string, contentType: string) {
    const url = URL.createObjectURL(new Blob([content], { type: contentType }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportGraph() {
    const data = {
      universe: workspace.universe.name,
      entries: active.map((entry) => ({ id: entry.id, title: entry.title, type: displayType(entry) })),
      relationships,
    };
    downloadGraph('mythos-relationship-web.json', JSON.stringify(data, null, 2), 'application/json');
  }
  function exportGraphImage() {
    if (!selected) return;
    const image = makeGraphSvg({
      universe: workspace.universe.name,
      nodes: shown,
      links: relationships,
      positions,
      focusId: selected.id,
      view: {
        x: (900 - viewWidth) / 2 + pan.x,
        y: (450 - viewHeight) / 2 + pan.y,
        width: viewWidth,
        height: viewHeight,
      },
    });
    downloadGraph('mythos-relationship-web.svg', image, 'image/svg+xml;charset=utf-8');
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-star">✦</span> FOLLOW THE THREADS
          </p>
          <h1>Relationship web</h1>
          <p className="page-subtitle">Discover how the people, places, and stories of your world connect.</p>
        </div>
        {selected && (
          <button className="button button-gold" onClick={() => onConnect(selected.id)}>
            <Plus size={17} /> Add connection
          </button>
        )}
      </div>
      <VisualViews
        views={visualViewsOf(workspace).filter((view) => view.kind === 'graph')}
        current={graphSettings}
        onApply={applyGraphView}
        onSave={onSaveVisualView}
        onDelete={onDeleteVisualView}
      />
      {selected ? (
        <>
          <div className="relationship-layout">
            <div className="graph-card">
              <div className="graph-controls">
                <label>
                  Find an entry
                  <input
                    value={graphQuery}
                    maxLength={500}
                    onChange={(event) => setGraphQuery(event.target.value)}
                    placeholder="Search names or aliases"
                  />
                </label>
                <label>
                  Focus entry
                  <select value={selected.id} onChange={(event) => focusGraphEntry(event.target.value)}>
                    {focusOptions.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Relationship type
                  <select
                    value={relationshipType}
                    onChange={(event) => setRelationshipType(event.target.value)}
                  >
                    <option value="">All relationship types</option>
                    {relationshipType && !relationshipTypes.includes(relationshipType) && (
                      <option value={relationshipType}>{relationshipType} (unavailable)</option>
                    )}
                    {relationshipTypes.map((type) => (
                      <option key={type}>{type}</option>
                    ))}
                  </select>
                </label>
                <button className="button button-subtle" onClick={exportGraph}>
                  <ArrowDownToLine size={14} /> Export graph data
                </button>
                <button
                  className="button button-subtle"
                  onClick={exportGraphImage}
                  aria-describedby="graph-export-description"
                >
                  <ArrowDownToLine size={14} /> Export diagram SVG
                </button>
              </div>
              <p id="graph-export-description" className="graph-export-help">
                The SVG uses a fixed dark palette and contains the diagram&apos;s entry names and types,
                including nodes outside the zoomed view. Graph data includes all active entry names and types
                and filtered connections. Neither is a complete backup.
              </p>
              <div
                className="graph-node-controls"
                role="group"
                aria-label="Diagram node controls"
                aria-describedby="graph-node-help"
              >
                <button
                  className="button button-subtle"
                  disabled={!expandableNeighbors.length || retainedCount >= 11}
                  onClick={expandSelectedNeighbors}
                >
                  Expand connected entries
                </button>
                <button
                  className="button button-subtle"
                  disabled={!expanded.length}
                  onClick={() => {
                    setExpandedIds([]);
                    setNodeMessage('Expanded entries cleared. Pinned entries are still kept.');
                  }}
                >
                  Clear expanded entries
                </button>
                <button
                  className="button button-subtle"
                  aria-pressed={selectedPinned}
                  disabled={!selectedPinned && !expandedSet.has(selected.id) && retainedCount >= 11}
                  onClick={toggleSelectedPin}
                >
                  Pin selected entry
                </button>
                <button
                  className="button button-subtle"
                  disabled={eligible.length <= 1}
                  onClick={hideSelected}
                  title="Keep at least one entry visible in the diagram."
                >
                  Hide selected entry
                </button>
                <button
                  className="button button-subtle"
                  disabled={!hidden.size}
                  onClick={() => {
                    setHiddenIds([]);
                    setNodeMessage('Hidden entries are available in the diagram again.');
                  }}
                >
                  Show hidden entries
                </button>
                <span>
                  {pinned.length} of 11 pinned · {expanded.length} expanded · {hidden.size} hidden
                </span>
              </div>
              <p id="graph-node-help" className="graph-export-help">
                Expand keeps connected entries visible while you explore. Pins and expanded entries share 11
                spaces; the selected entry has its own. Expansion uses the current relationship filter, but
                kept entries stay when the filter changes. These controls reset when you leave the diagram or
                change archives unless you save and reapply a diagram view. Hiding never deletes entries or
                removes them from the list or graph-data export.
              </p>
              <p className="graph-node-status" role="status">
                {nodeMessage}
              </p>
              <details className="graph-type-key">
                <summary>Diagram type symbols</summary>
                <ul>
                  {entryTypes.map((type) => (
                    <li key={type}>
                      <span aria-hidden="true">{graphNodeSymbol(type)}</span>{' '}
                      {type === 'Custom' ? 'Custom types' : type}
                    </li>
                  ))}
                </ul>
              </details>
              <div className="graph-movement" role="group" aria-label="Graph view controls">
                <button
                  className="button button-subtle"
                  onClick={() => setZoom((value) => Math.max(0.75, value - 0.25))}
                  aria-label="Zoom out"
                >
                  −
                </button>
                <span>{Math.round(zoom * 100)}%</span>
                <button
                  className="button button-subtle"
                  onClick={() => setZoom((value) => Math.min(2.5, value + 0.25))}
                  aria-label="Zoom in"
                >
                  +
                </button>
                <button
                  className="button button-subtle"
                  onClick={() => setPan((value) => ({ ...value, x: value.x - 80 / zoom }))}
                  aria-label="Pan graph left"
                >
                  ←
                </button>
                <button
                  className="button button-subtle"
                  onClick={() => setPan((value) => ({ ...value, y: value.y - 60 / zoom }))}
                  aria-label="Pan graph up"
                >
                  ↑
                </button>
                <button
                  className="button button-subtle"
                  onClick={() => setPan((value) => ({ ...value, y: value.y + 60 / zoom }))}
                  aria-label="Pan graph down"
                >
                  ↓
                </button>
                <button
                  className="button button-subtle"
                  onClick={() => setPan((value) => ({ ...value, x: value.x + 80 / zoom }))}
                  aria-label="Pan graph right"
                >
                  →
                </button>
                <button
                  className="text-button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                >
                  Reset view
                </button>
              </div>
              <div className="graph-top">
                <span>
                  <CircleDot size={15} /> {shown.length} OF {eligible.length} NODES <i />{' '}
                  {relationships.length} CONNECTIONS IN LIST
                </span>
                <span>SELECT A NODE TO EXPLORE</span>
              </div>
              <svg
                className="relationship-graph"
                viewBox={`${(900 - viewWidth) / 2 + pan.x} ${(450 - viewHeight) / 2 + pan.y} ${viewWidth} ${viewHeight}`}
                role="group"
                aria-label="Relationship diagram. Drag to pan or use the view controls and list below."
                onPointerDown={(event) => {
                  if (event.button !== 0 || (event.target as Element).closest('.graph-node')) return;
                  drag.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                  if (!drag.current) return;
                  const bounds = event.currentTarget.getBoundingClientRect();
                  if (!bounds.width || !bounds.height) return;
                  setPan({
                    x: drag.current.panX - ((event.clientX - drag.current.x) * viewWidth) / bounds.width,
                    y: drag.current.panY - ((event.clientY - drag.current.y) * viewHeight) / bounds.height,
                  });
                }}
                onPointerUp={() => {
                  drag.current = null;
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
              >
                <defs>
                  <radialGradient id="graphGlow">
                    <stop offset="0" stopColor="#b99862" stopOpacity=".09" />
                    <stop offset="1" stopColor="#b99862" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <circle cx="450" cy="225" r="220" fill="url(#graphGlow)" />
                <ellipse
                  cx="450"
                  cy="225"
                  rx="285"
                  ry="155"
                  fill="none"
                  stroke="#5f503d"
                  strokeOpacity=".23"
                  strokeDasharray="3 8"
                />
                {relationships.map((link) => {
                  const from = positions.get(link.sourceId);
                  const to = positions.get(link.targetId);
                  if (!from || !to) return null;
                  const focused = link.sourceId === selected.id || link.targetId === selected.id;
                  return (
                    <g key={link.id}>
                      <line
                        x1={from.x}
                        y1={from.y}
                        x2={to.x}
                        y2={to.y}
                        stroke={focused ? '#c3a16c' : '#5f5549'}
                        strokeOpacity={focused ? '.8' : '.3'}
                        strokeWidth={focused ? '1.4' : '1'}
                      />
                      {focused && (
                        <text
                          x={(from.x + to.x) / 2}
                          y={(from.y + to.y) / 2 - 7}
                          textAnchor="middle"
                          className="graph-link-label"
                        >
                          {link.type}
                        </text>
                      )}
                    </g>
                  );
                })}
                {shown.map((entry, index) => {
                  const pos = positions.get(entry.id)!;
                  const shortLabel = graphNodeLabel(entry.title);
                  return (
                    <g
                      key={entry.id}
                      role="button"
                      tabIndex={0}
                      aria-pressed={entry.id === selected.id}
                      aria-label={`Focus ${shortLabel !== entry.title ? `${shortLabel} (full name: ${entry.title})` : entry.title} · ${displayType(entry)}`}
                      onClick={() => focusGraphEntry(entry.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          focusGraphEntry(entry.id);
                        }
                      }}
                      className="graph-node"
                    >
                      <circle
                        cx={pos.x}
                        cy={pos.y}
                        r={index === 0 ? 31 : 23}
                        fill={index === 0 ? '#393025' : '#242224'}
                        stroke={index === 0 ? '#d1b17a' : '#8c7655'}
                        strokeWidth={index === 0 ? 1.6 : 1}
                      />
                      <text
                        x={pos.x}
                        y={pos.y + 5}
                        textAnchor="middle"
                        className="graph-node-symbol"
                        aria-hidden="true"
                      >
                        {graphNodeSymbol(entry.type)}
                      </text>
                      <text
                        x={pos.x}
                        y={pos.y + (index === 0 ? 49 : 41)}
                        textAnchor="middle"
                        className="graph-node-label"
                        aria-hidden="true"
                      >
                        {shortLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
              {eligible.length > 12 && (
                <p className="graph-note">
                  Showing the selected entry and up to 11 others, prioritizing pinned and expanded entries,
                  then connections. All connections are listed below.
                </p>
              )}
            </div>
            <aside className="graph-inspector">
              <p className="eyebrow">SELECTED ENTRY</p>
              <div className="graph-inspector-image">
                <EntryImage entry={selected} />
              </div>
              <div className="graph-inspector-type">
                <TypeIcon type={selected.type} size={14} /> {displayType(selected)}
              </div>
              <h2>{selected.title}</h2>
              <p>{selected.summary || 'A story waiting to be written.'}</p>
              <button className="text-link" onClick={() => onOpen(selected.id)}>
                View entry <ArrowRight size={15} />
              </button>
              <AssistantPageAction
                label="Ask AI about these connections"
                source={() => ({
                  kind: 'graph',
                  label: 'Focused entry and filtered direct connections',
                  excerpt: assistantGraphExcerpt(selected, links, workspace.entries),
                })}
              />
              <div className="inspector-divider" />
              <h3>
                DIRECT CONNECTIONS <span>{links.length}</span>
              </h3>
              {links.length ? (
                <div className="inspector-links">
                  {links.map((link) => {
                    const other = entryById.get(
                      link.sourceId === selected.id ? link.targetId : link.sourceId,
                    );
                    return other ? (
                      <button key={link.id} onClick={() => focusGraphEntry(other.id)}>
                        <span className="connection-icon">
                          <TypeIcon type={other.type} size={15} />
                        </span>
                        <span>
                          <strong>{other.title}</strong>
                          <small>
                            {link.sourceId === selected.id ? link.type : `${link.type} · incoming`}
                            {hidden.has(other.id) ? ' · hidden from diagram' : ''}
                          </small>
                        </span>
                        <ChevronRight size={14} />
                      </button>
                    ) : null;
                  })}
                </div>
              ) : (
                <p className="empty-inline">No connections yet.</p>
              )}
            </aside>
          </div>
          <div className="graph-accessible">
            <div className="section-heading">
              <div>
                <p className="eyebrow">EXPLORE BY LIST</p>
                <h2>All connections</h2>
                <p>Every thread, in a more readable view.</p>
              </div>
            </div>
            {relationships.length ? (
              <div className="all-links">
                {visibleLinks.map((link) => {
                  const from = entryById.get(link.sourceId);
                  const to = entryById.get(link.targetId);
                  if (!from || !to) return null;
                  return (
                    <div key={link.id}>
                      <button onClick={() => onOpen(from.id)}>{from.title}</button>
                      <span>
                        {link.type} <ArrowRight size={14} />
                      </span>
                      <button onClick={() => onOpen(to.id)}>{to.title}</button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="empty-inline">No connections yet. Choose an entry to make its first link.</p>
            )}
            {linkPages > 1 && (
              <div className="pagination">
                <span>
                  Page {safeLinkPage} of {linkPages} · {relationships.length} connections
                </span>
                <div>
                  <button
                    className="button button-subtle"
                    disabled={safeLinkPage === 1}
                    onClick={() => setLinkPage(safeLinkPage - 1)}
                  >
                    Previous
                  </button>
                  <button
                    className="button button-subtle"
                    disabled={safeLinkPage === linkPages}
                    onClick={() => setLinkPage(safeLinkPage + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      ) : (
        <EmptyState
          title="Every connection starts with a story"
          description="Create a couple of entries, then connect them to reveal the bigger picture."
        />
      )}
    </>
  );
}

export function SettingsPage({
  workspace,
  cloud,
  storageBlocked,
  onEditUniverse,
  onExportJson,
  onExportMarkdown,
  onExportHtml,
  onExportZip,
  onImport,
  onImportMarkdown,
  importScope,
  onImportMarkdownBatch,
  onRestore,
  onRecoverDraft,
  onStartFresh,
  onSaveCustomType,
  onDeleteCustomType,
}: {
  workspace: Workspace;
  cloud: CloudArchive;
  storageBlocked: boolean;
  onEditUniverse: () => void;
  onExportJson: () => void;
  onExportMarkdown: () => void;
  onExportHtml: () => void;
  onExportZip: () => void;
  onImport: (event: ChangeEvent<HTMLInputElement>) => void;
  onImportMarkdown: (event: ChangeEvent<HTMLInputElement>) => void;
  importScope: string;
  onImportMarkdownBatch: (
    base: Workspace,
    items: MarkdownImportItem[],
    policy: MarkdownDuplicatePolicy,
  ) => MarkdownImportResult;
  onRestore: (id: string) => void;
  onRecoverDraft: (draft: RecoverableDraft) => void;
  onStartFresh: () => void;
  onSaveCustomType: (
    definition: CustomTypeDefinition,
    original: CustomTypeDefinition | null,
  ) => string | null;
  onDeleteCustomType: (id: string) => boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const markdownRef = useRef<HTMLInputElement>(null);
  const [printPreview, setPrintPreview] = useState<{ scope: string; html: string } | null>(null);
  const [templateDirty, setTemplateDirty] = useState(false);
  const [templateScopeNotice, setTemplateScopeNotice] = useState(false);
  const previousImportScope = useRef(importScope);
  // Never carry a printable snapshot or an unsaved template editor across an
  // account or universe change. Explain any forced discard without exposing
  // the previous scope's content.
  useEffect(() => setPrintPreview(null), [importScope]);
  useEffect(() => {
    if (previousImportScope.current !== importScope) {
      previousImportScope.current = importScope;
      setTemplateScopeNotice(templateDirty);
    }
  }, [importScope, templateDirty]);
  const archived = workspace.entries.filter((entry) => entry.archivedAt);
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-star">✦</span> MAKE IT YOURS
          </p>
          <h1>Archive settings</h1>
          <p className="page-subtitle">Personalize your space and choose how your world is kept safe.</p>
        </div>
      </div>
      <div className="settings-layout">
        <div className="settings-main">
          <AppearanceStudio />
          <CustomTypeSettings
            key={importScope}
            definitions={customTypeDefinitionsOf(workspace)}
            onSave={onSaveCustomType}
            onDelete={onDeleteCustomType}
            onDirtyChange={setTemplateDirty}
            scopeChangeNotice={templateScopeNotice}
            onDismissNotice={() => setTemplateScopeNotice(false)}
          />
          <CloudSettings cloud={cloud} storageBlocked={storageBlocked} />
          <ShareSettings workspace={workspace} cloud={cloud} storageBlocked={storageBlocked} />
          <PublicPublishing workspace={workspace} cloud={cloud} storageBlocked={storageBlocked} />
          <DraftRecoverySettings
            onRecover={onRecoverDraft}
            cloud={cloud}
            workspace={workspace}
            storageBlocked={storageBlocked}
          />
          <section className="settings-card">
            <div className="settings-title">
              <span className="settings-icon">
                <Compass size={19} />
              </span>
              <div>
                <h2>Your universe</h2>
                <p>The setting at the heart of your archive.</p>
              </div>
            </div>
            <div className="settings-value">
              <div>
                <strong>{workspace.universe.name}</strong>
                <span>{workspace.universe.description}</span>
              </div>
              <button className="button button-subtle" onClick={onEditUniverse}>
                Edit details
              </button>
            </div>
          </section>
          <section className="settings-card">
            <div className="settings-title">
              <span className="settings-icon">
                <ArrowDownToLine size={19} />
              </span>
              <div>
                <h2>Export & restore</h2>
                <p>Your stories should always be yours to keep.</p>
              </div>
            </div>
            <p className="settings-description">
              Download a JSON backup to restore the saved archive, including connections, collections, and
              revisions. Markdown, HTML, ZIP and print/PDF are readable copies of active entries; only JSON is
              a complete backup of saved work.
            </p>
            <div className="settings-actions">
              <button className="button button-subtle" onClick={onExportJson}>
                <ArrowDownToLine size={15} /> Export JSON backup
              </button>
              <button className="button button-subtle" onClick={onExportMarkdown}>
                <FileText size={15} /> Export Markdown
              </button>
              <button className="button button-subtle" onClick={onExportZip}>
                <ArrowDownToLine size={15} /> Export Markdown ZIP
              </button>
              <button className="button button-subtle" onClick={onExportHtml}>
                <FileText size={15} /> Export readable HTML
              </button>
              <button
                className="button button-subtle"
                onClick={() => setPrintPreview({ scope: importScope, html: makeStaticHtml(workspace) })}
              >
                <FileText size={15} /> Print / save as PDF
              </button>
              <button className="button button-subtle" onClick={() => markdownRef.current?.click()}>
                <Upload size={15} /> Import Markdown
              </button>
              <input
                className="sr-only"
                type="file"
                tabIndex={-1}
                accept="text/markdown,.md,.markdown"
                aria-label="Choose a Markdown file"
                ref={markdownRef}
                onChange={onImportMarkdown}
              />
              <MarkdownBatchImport
                key={importScope}
                workspace={workspace}
                storageBlocked={storageBlocked}
                cloudBusy={cloud.busy}
                onCommit={onImportMarkdownBatch}
              />
              <button className="button button-subtle" onClick={() => fileRef.current?.click()}>
                <Upload size={15} /> Restore backup
              </button>
              <input
                className="sr-only"
                type="file"
                tabIndex={-1}
                accept="application/json,.json"
                aria-label="Choose a JSON backup"
                ref={fileRef}
                onChange={onImport}
              />
            </div>
            <p className="settings-description markdown-import-help">
              Import one file into the editor, or preview up to 50 Markdown files, including from a ZIP (200
              KB per file, 2 MB uncompressed in total; ZIP up to 20 MB). Batch import adds entries; it does
              not restore a backup or overwrite existing entries.
            </p>
          </section>
          <section className="settings-card">
            <div className="settings-title">
              <span className="settings-icon">
                <FolderOpen size={19} />
              </span>
              <div>
                <h2>Archived entries</h2>
                <p>Entries are kept here until you're ready to bring them back.</p>
              </div>
            </div>
            {archived.length ? (
              <div className="archived-list">
                {archived.map((entry) => (
                  <div key={entry.id}>
                    <span>
                      <TypeIcon type={entry.type} size={16} />
                      <strong>{entry.title}</strong>
                      <small>{entry.type}</small>
                    </span>
                    <button className="text-button" onClick={() => onRestore(entry.id)}>
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="empty-inline">No archived entries.</p>
            )}
          </section>
          <section className="settings-card">
            <div className="settings-title">
              <span className="settings-icon">
                <WandSparkles size={19} />
              </span>
              <div>
                <h2>Begin a new universe</h2>
                <p>A fresh page for a different story.</p>
              </div>
            </div>
            <p className="settings-description">
              This replaces the current browser archive. Export a JSON backup first if you want to keep it.
            </p>
            <button className="button button-subtle" onClick={onStartFresh}>
              Start an empty universe
            </button>
          </section>
        </div>
        <aside>
          <div className="storage-card">
            <div className="storage-card-icon">
              <BookOpen size={21} />
            </div>
            <p className="eyebrow">ABOUT THIS ARCHIVE</p>
            <h3>Kept close to home.</h3>
            <p>
              A local copy is saved in this browser on this device. Clearing browser data can remove it, so
              keep a JSON backup.
            </p>
            <div className="storage-separator" />
            <p>
              Cloud sync is optional. Universes are private to their owner unless selected entries are
              explicitly shared through a read-only link. Collaborative editing is not yet available.
            </p>
            <div className="storage-footer">
              <span /> {cloud.active ? 'CLOUD CONNECTED' : 'LOCAL WORKSPACE'}
            </div>
          </div>
          <div className="settings-quote">
            “There is no greater agony than bearing an untold story inside you.”<span>— MAYA ANGELOU</span>
          </div>
        </aside>
      </div>
      {printPreview?.scope === importScope && (
        <PrintArchive html={printPreview.html} onClose={() => setPrintPreview(null)} />
      )}
    </>
  );
}
