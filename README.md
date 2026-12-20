# MYTHOS CODEX

A local-first worldbuilding archive for characters, realms, factions, artifacts, lore, events, and the connections between them. This first slice takes inspiration from FOLIO's connected creative workflows while giving MYTHOS its own ancient-archive identity and sample universe.

## Run locally

Requires Node.js `^22.12.0`, `^24.0.0`, or `>=26.0.0` (Node 22 LTS is a good default).

```bash
npm ci
npm run dev
```

Open the address printed by Vite. For a production build, run `npm run build`; `npm run preview` serves that build locally. The included Vercel configuration describes a static Vite build, but no MYTHOS Vercel project or production deployment has been provisioned.

## What works now

- A responsive dashboard and a clearly marked sample universe, **The Aetherian Chronicles**.
- Create and edit seven entry types with canon status, tags, optional local image, and Markdown notes. Entries can be favorited, archived, and restored. Embedded Markdown images are omitted to prevent unsolicited external requests; use a cover image instead.
- Typed, directional connections; an interactive focused relationship web and a paginated list alternative.
- Search titles, notes, tags, statuses, and related entry names; filter by status or favorites, sort, and switch between grid and list views.
- Curated collections, a fictional-date timeline, and up to 40 previous snapshots per entry, with restore creating another revision.
- JSON backup and validated restore, plus a readable Markdown export of active entries. JSON includes archived entries, relationships, collections, revisions, and uploaded images.
- Browser-local persistence, unsaved-form warnings, recovery of unreadable stored data, and a warning that pauses saves when another tab changes the archive.

Use **Settings → Start an empty universe** to replace the sample, or edit the sample universe and entries. Export a JSON backup before replacing an archive.

## Important data and privacy limits

This is an initial prototype, **not yet the authenticated/cloud MVP**. Data is stored in this browser's local storage on this device and origin, without encryption by MYTHOS. Clearing browser data, changing origins, or losing the preview can remove it. Export JSON backups regularly. Anyone with access to the browser profile can access this data; do not rely on it for sensitive information.

There is no sign-in, server-side authorization, cloud sync, collaborative editing, or automatic off-device backup yet. Local-storage quotas vary; images are limited to PNG, JPEG, WebP, or GIF files of 1 MB or less, and many images or revisions can still exceed available space. If saving fails, the app warns and keeps the current state in memory so it can be exported. Avoid editing the same archive simultaneously in multiple tabs: conflict detection is a safeguard, not transactional synchronization. The data format supports up to 5,000 entries (including archived entries), 20,000 connections, and 1,000 collections, though browser storage will often be a much lower practical limit.

Import accepts this app's version-1 JSON backup format and **replaces** the current browser archive after confirmation. Backups over 10 MB require an additional confirmation and may be slow or too large for browser storage; if persistence fails, the app warns and retains the imported archive only in memory. Backups should be stored somewhere safe and tested by restoring them. Markdown export is for reading and does not serve as a full restore format. Sample images are bundled with the app; user-uploaded images are embedded in JSON backups.

## Tests

```bash
npm run format:check             # formatting
npm test                         # model and backup validation
npx playwright install chromium   # once per machine
npm run test:e2e                 # browser journeys and automated accessibility checks
```

The browser suite exercises search, editing and revision restoration, relationships, archive recovery, collections, timeline, JSON backup/restore, image handling, mobile and keyboard navigation, cross-tab conflict detection, large-list pagination, and representative automated WCAG checks. Automated checks do not replace manual accessibility or security reviews. A GitHub Actions workflow is included to run the build and tests after the branch is pushed.

## Structure and next steps

- `src/lib/archive.ts` — versioned data model, validation, sample data, search, relationships, revisions, and Markdown export.
- `src/components/` — archive views, editor, dialogs, visual components, and responsive navigation.
- `tests/e2e/` — Playwright and axe-core browser tests.

The next release should use a **separate** MYTHOS Supabase environment with authentication, owner-scoped row-level security, server-side validation, private media storage, conflict-aware cross-device sync, and verified backup restoration. A separate Vercel deployment and release review should follow. Existing FOLIO production resources are not connected to or modified by this prototype.
