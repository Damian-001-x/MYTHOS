# MYTHOS CODEX

A local-first worldbuilding archive inspired by FOLIO's connected creative workflows, with its own ancient-archive identity. Organize characters, realms, factions, lore, events, and their connections in a responsive private workspace.

## Live deployment

The MYTHOS Vercel project is available at **https://mythos-codex.vercel.app**. It is separate from FOLIO. The current production deployment is sourced from the working feature branch; `main` is not automatically updated by this repository session.

The application is usable without an account. In **Settings → Account & private cloud**, sign in and explicitly upload the current browser archive as a new cloud universe, or open a universe already in your account. Signing in alone never uploads or replaces local content. Multiple cloud universes are supported; one is open in the browser at a time.

**Email delivery needs attention before a public launch.** Supabase's default email service has restrictions and may send only to project-team addresses, with low rate limits. Configure a custom SMTP provider in the MYTHOS Supabase dashboard before relying on signup or password-reset emails for arbitrary users. Email confirmation is enabled; it has not been disabled to work around delivery restrictions.

## Run locally

Requires Node.js `^22.12.0`, `^24.0.0`, or `>=26.0.0`.

```bash
npm ci
cp .env.example .env.local
# Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY for your own project,
# or leave them unset to use the local-only application.
npm run dev
```

Open the address printed by Vite. `npm run build` produces the static Vercel build; `npm run preview` serves it locally. Only a Supabase **publishable** browser key is used. Never put a service-role key, secret key, database password, or access token in a `VITE_` variable or commit it to the repository.

For a separate Supabase deployment, apply the ordered SQL files in `supabase/migrations/`, enable email authentication, set the site URL and allowed redirect URLs to the real deployment, configure SMTP, and set the two public Vite variables in Vercel. The migrations create owner-scoped RLS policies and transactional read/save/delete functions. Direct client writes to the underlying tables are denied. Review the policies, provider settings, backups, and tests before using the deployment for sensitive or production data.

## Current features

- A responsive dashboard and a clearly marked sample universe, **The Aetherian Chronicles**.
- Nine entry categories: characters, worlds, factions, abilities, artifacts, lore, events, species, and custom entries. Entries have canon status, aliases, tags, Markdown notes, optional cover images, and flexible named details with suggested fields.
- Rename-stable entry mentions, directional connections, a focused relationship web with search, relationship-type filters, pan/zoom controls and graph-data export, plus a paginated list alternative.
- Search titles, aliases, notes, tags, structured fields and connected entry names; filter by entry type, status, tag or favorites; sort and switch between grid and list views.
- Curated collections and a fictional-date timeline with explicit ordering, date precision, ranges, eras, calendars, filters and reverse order. Events without an ordering number stay last rather than receiving invented dates.
- Up to 40 previous snapshots per entry, comparison with the current version, and restoration that creates another revision. Entries can be favorited, archived and restored.
- JSON backup and validated restore; readable Markdown and a ZIP of individual Markdown files and available cover images; and a single-file Markdown import preview in the editor. Only JSON is a complete backup, including archived entries and revisions.
- Optional email/password accounts, multiple private cloud universes, owner-scoped server checks, explicit cloud deletion, and optimistic-concurrency protection. After an archive is opened or uploaded to the cloud, saved changes sync automatically after a short pause. Conflicts pause sync rather than overwriting a newer version. A previous connection can be explicitly reconnected after a reload, with version checks and confirmation before uploading a different local copy.
- Opt-in, revocable read-only links for selected entries in a fully synced cloud universe. The creator chooses the entries, whether to include covers, and an expiration; the link opens a separate reader without an account.

## Data, privacy, and recovery

- A local copy is kept in the browser on this device and origin, **without encryption by MYTHOS**. Anyone with access to the browser profile can access it. Clearing browser data, changing origins, storage limits, or device loss can remove it. Sign-out does not erase the local copy.
- Cloud data is private to its authenticated owner under the configured database policies, except for snapshots the owner explicitly shares. It is **not end-to-end encrypted**. This build has not had an independent security audit. Images are embedded in private archive records rather than stored in a separate media service.
- Cloud sync is deliberately opt-in and does not automatically reconnect an open cloud universe after a reload. The browser remembers the previous universe ID, owner ID and revision (not its content or an access token) and offers an explicit reconnect to the same signed-in account. Reconnecting checks the cloud revision; a differing browser copy requires confirmation, and divergent newer cloud data blocks upload. Local changes may remain only on that device if the page closes before synchronization. Export JSON before opening a cloud universe if the local copy contains work you need to preserve, or upload the local copy as a new cloud universe.
- Cloud writes replace the universe's structured records transactionally and are limited to approximately 20 MB per archive. They do not merge concurrent edits. If another device has a newer version, sync stops; export the local copy, open the newer cloud version, or save the local copy as a new universe.
- Entries are committed using the editor's **Save** button; changes to the saved archive are then persisted locally and, when connected, queued for cloud sync. The editor warns before discarding unsaved form changes; it does not yet provide persistent draft autosave.
- Local-storage quotas vary. PNG, JPEG, WebP, and GIF cover images are limited to 1 MB each; images and revisions can still exceed available storage. On a local save failure the app warns, pauses cloud autosave and retains the in-memory state for export. A second tab changing the archive pauses local and cloud saves instead of silently overwriting it.
- JSON import replaces the current browser archive only after confirmation. Version-1 backups are migrated to version 2; unsupported future versions are rejected. Backups over 10 MB require additional confirmation. Keep exports somewhere safe and periodically test restoration; an automated off-device backup or retention policy has **not** been verified.
- A share link is a **bearer link**: anyone who receives it can read, copy and redistribute its snapshot, without an account. It includes the universe name and the full selected entries, including notes and custom details; text inside a selected entry may itself mention private information. Unselected entries, connections and revision history are excluded, and covers are excluded unless selected. Links default to seven days and can be revoked; revocation cannot recall copies already made. Each link contains at most 100 entries and 10 MB; at most 25 links, including expired links until revoked, are kept per universe. Snapshots do not update automatically. The link token is in the URL fragment, but can still be exposed by sharing the link or browser history.
- Embedded Markdown images are omitted in the reader to prevent unsolicited external requests. ZIP and Markdown exports are for reading, not complete restore. General PDF/document attachments, galleries, private object storage, and arbitrary remote images are not implemented.

## Tests

```bash
npm run format:check
npm run build
npm test                         # archive model and isolated PostgreSQL/RLS tests
npx playwright install chromium   # once per machine
npm run test:e2e                 # browser journeys, mocked cloud, and automated accessibility checks
```

The SQL tests use an isolated PGlite PostgreSQL instance and exercise owner isolation, direct-write denial, validation, rollback, revision conflicts, sharing, expiration, revocation, and deletion. Browser cloud tests use a mock service, not the live authentication/email provider. The live MYTHOS database was also smoke-tested with rolled-back temporary records for owner isolation, stale-write protection, archive round trips, and selected-only sharing and revocation. Automated tests do not constitute an accessibility or security certification.

## Remaining blueprint work

This is a substantial foundation, **not a complete implementation of every later-stage blueprint feature**. Still outstanding include production email configuration and real-account end-to-end validation; real-time collaboration, workspace roles and searchable public universe pages; reusable custom-type definitions and saved views; galleries, maps and managed private media; richer editor/draft autosave and recovery; advanced importers, PDF/HTML export and automated backup policies; AI-assisted review, interactive map editing, and extensions/plugins. The current graph and timeline are focused first implementations, not full-scale visualization engines.

## Structure

- `src/lib/archive.ts` — versioned archive model, validation, search, relationships, revisions and Markdown.
- `src/lib/cloud.ts`, `src/hooks/useCloudArchive.ts` — optional authenticated cloud access and conflict-aware sync.
- `src/components/` — archive views, editor, account controls, dialogs and responsive navigation.
- `supabase/migrations/` — isolated MYTHOS schema, RLS, validation and transactional functions.
- `tests/database/`, `tests/e2e/` — isolated database and browser tests.
