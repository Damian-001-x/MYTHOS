# MYTHOS CODEX

A local-first worldbuilding archive inspired by FOLIO's connected creative workflows, with its own ancient-archive identity. Organize characters, realms, factions, lore, events, and their connections in a responsive private workspace.

## Live deployment

The MYTHOS Vercel project is available at **https://mythos-codex.vercel.app**. It is separate from FOLIO. The current production deployment is sourced from the working feature branch; `main` is not automatically updated by this repository session.

A short opening screen leads to sign-in or registration. **Continue with a local archive** remains available without an account, and the choice lasts for that browser tab. A restored session can open the archive directly; anonymous share links still open without signing in. In **Settings → Account & private cloud**, explicitly upload the current browser archive as a new cloud universe, or open a universe already in your account. Signing in alone never uploads or replaces local content. Multiple cloud universes are supported; one is open in the browser at a time. Sign-out or session expiry does not abruptly unmount an open archive, so in-memory work can still be exported; a new visit returns to the welcome screen unless the local-only route was chosen for that tab.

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

### AI provider setup

AI generation is optional and is **unavailable until a provider is configured**. Gemini is the default selection; an administrator can also configure a second Gemini model, an OpenAI chat-completions model, and an Anthropic Claude model. Configure the following as **server-only** environment variables in Vercel and redeploy:

| Profile            | Secret                | Model ID           |
| ------------------ | --------------------- | ------------------ |
| Gemini · Primary   | `GEMINI_API_KEY`      | `GEMINI_MODEL`     |
| Gemini · Alternate | same `GEMINI_API_KEY` | `GEMINI_ALT_MODEL` |
| OpenAI             | `OPENAI_API_KEY`      | `OPENAI_MODEL`     |
| Claude             | `ANTHROPIC_API_KEY`   | `ANTHROPIC_MODEL`  |

Each profile requires its corresponding key and model ID; optional profiles can be left blank. Choose text-generation models currently available to your account and region, and check their pricing and retirement dates with the provider. Model IDs are configuration, not keys. Never place keys in `VITE_` variables, source control, browser code, or chat. The server uses fixed Google Gemini, OpenAI, and Anthropic HTTPS endpoints; users cannot supply provider URLs. The ordinary Vite dev server does not run `api/assistant.js`; use a compatible Vercel Functions environment to test it. The model selector reports server configuration and database policy, **not** whether a key, model, billing account, or provider is actually working. No real provider key, provider response, or live AI billing has been verified for this project.

The user chooses one profile and consents to that provider for each request. There is **no automatic cross-provider fallback**; an unavailable Gemini configuration does not silently send content to another company. A page from the old OpenAI-only client must be refreshed before sending to the new endpoint, because it lacks the explicit provider selection required for consent. Suggestions are plain text and cannot alter the archive.

The endpoint validates the Supabase session, requires a confirmed account, and makes a database-enforced claim shared across all models. The default limits are 10 requests per account and 100 globally per UTC day; the verified administrator can lower them to 1–10 per account and 1–100 globally. Provider failures still consume a claim. These are safeguards, **not** comprehensive abuse prevention or a billing cap: direct claim calls can exhaust the allowance, account creation can be abused, and provider pricing and operational limits require independent monitoring. Usage counts contain user IDs and dates; a later request removes records more than 30 days old, so they can persist longer if there is no subsequent activity. Prompts and responses are not stored in those tables. The chosen provider’s own retention and data policies apply.

## Current features

- A responsive dashboard and a clearly marked sample universe, **The Aetherian Chronicles**.
- Nine entry categories: characters, worlds, factions, abilities, artifacts, lore, events, species, and custom entries. Entries have canon status, aliases, tags, Markdown notes, optional cover images, and flexible named details with suggested fields. Custom type names and field labels can be reused from existing entries without copying their values.
- Rename-stable entry mentions, directional connections, a focused relationship web with search, relationship-type filters, pan/zoom controls and graph-data export, plus a paginated list alternative. An optional location hierarchy organizes worlds and realms using parent connections without requiring fixed geographic levels.
- Search titles, aliases, notes, tags, structured fields and connected entry names; filter by entry type, status, tag or favorites; sort and switch between grid and list views. Save up to 100 named views per universe to revisit those settings on the same archive page.
- Curated collections and a fictional-date timeline with explicit ordering, date precision, ranges, eras, calendars, filters and reverse order. Events without an ordering number stay last rather than receiving invented dates.
- Up to 40 previous snapshots per entry, with comparison between any two versions, labeled line changes for notes, cover previews, and restoration that saves the current snapshot to history. Entries can be favorited, archived and restored. In-progress editor drafts are saved locally after a short pause and can be recovered after an interruption.
- JSON backup and validated restore; readable Markdown, a ZIP of individual Markdown files and available covers, a self-contained HTML reading copy, and CSV export of the complete filtered entry list; plus a single-file Markdown import preview. Only JSON is a complete backup of the saved archive, including archived entries and revisions; unsaved editor drafts are separate.
- Optional email/password accounts, multiple private cloud universes, owner-scoped server checks, explicit cloud deletion, and optimistic-concurrency protection. After an archive is opened or uploaded to the cloud, saved changes sync automatically after a short pause. Conflicts pause sync rather than overwriting a newer version. A previous connection can be explicitly reconnected after a reload, with version checks and confirmation before uploading a different local copy.
- Opt-in, revocable read-only links for selected entries in a fully synced cloud universe. The creator chooses the entries, whether to include covers, and an expiration; the link opens a separate reader without an account.
- An assistant workspace with local, rule-based archive checks and optional AI brainstorming, summaries, or consistency review. Gemini is the primary profile, with optional alternate Gemini, OpenAI, and Claude profiles; each request names its provider and requires fresh consent. AI suggestions are displayed as text and never automatically alter canon.
- A server-authorized super-admin console with point-in-time counts, a searchable recent-account roster, a seven-day aggregate AI claims chart, an aggregate report, audited cleanup of expired share links, and controls to pause new AI requests, pause individual providers, or lower daily quotas. It can optionally send an explicitly prepared aggregate snapshot for AI review.

Interface motion is decorative and respects reduced-motion preferences. The action menu, search, favorites, and confirmation controls remain available to keyboard, touch, and assistive-technology users without relying on animation or a hold gesture.

## Administration and monitoring

`omnigodxgamez@gmail.com` becomes super-admin only after that person registers and confirms control of the email address. No password is preset; Supabase Auth manages the credentials. The database checks the authenticated user ID against the confirmed, non-banned `auth.users` record for every privileged operation; a matching email in the browser or editable user metadata is not sufficient. The console appears after the server confirms access. Protect that email account and its recovery methods; there is currently no second administrator or break-glass workflow.

The console displays totals, the latest 20 account emails and timestamps (filtering searches only those 20), seven days of aggregate AI claims, and a short audit trail of console actions. It does not expose private archive text, universe names, bearer share tokens, or provider keys. Cleanup permanently removes only links already expired, across all users, after confirmation; active links are not affected. A pointer user can hold the cleanup button for one second and release to confirm, or drag away before release to cancel; a normal click, tap or keyboard activation opens a standard confirmation instead. Pausing AI or an individual provider blocks new database quota claims, but requests already sent to a provider may finish. Quota changes apply to new claims immediately; claims already made that day remain counted. Provider and limit changes are database-authorized and audited. Configuration indicators do not perform provider health checks. The console cannot suspend or delete accounts or manage roles.

Database snapshots refresh every minute **only while the console is open and visible**. A successful snapshot shows that the database responded at that moment; it is not continuous uptime, error, intrusion, or security monitoring. AI review is on demand, not an autonomous monitoring agent, and sees only aggregate counts after the administrator reviews and consents. Dedicated error/uptime monitoring, alerting, and production incident response are still needed.

## Data, privacy, and recovery

- A local copy and any editor drafts are kept in the browser on this device and origin, **without encryption by MYTHOS**. Anyone with access to the browser profile can access them. Clearing browser data, changing origins, storage limits, or device loss can remove them. Sign-out does not erase local copies or drafts.
- Cloud data is private to its authenticated owner under the configured database policies, except for snapshots the owner explicitly shares. The super-admin can see aggregate counts and recent account emails, but the console does not retrieve private lore. Cloud data is **not end-to-end encrypted**. This build has not had an independent security audit. Images are embedded in private archive records rather than stored in a separate media service.
- The assistant’s local checks use simple rules in the browser, with no AI or network transfer. An AI request sends only the typed question and the exact displayed context through the server to the explicitly selected provider (Google, OpenAI, or Anthropic) after a per-request consent checkbox; changing the provider resets consent and no automatic fallback occurs. An optional selected-entry excerpt includes the title, type, status, summary, and up to the first 5,000 characters of notes, which may themselves contain sensitive material; it excludes images, revisions, and other entries. The question may also contain private information. AI output is untrusted, may be wrong, and is never automatically saved or applied. Neither account sign-in nor opening the assistant sends lore to the AI provider.
- Cloud sync is deliberately opt-in and does not automatically reconnect an open cloud universe after a reload. The browser remembers the previous universe ID, owner ID and revision (not its content or an access token) and offers an explicit reconnect to the same signed-in account. Reconnecting checks the cloud revision; a differing browser copy requires confirmation, and divergent newer cloud data blocks upload. Local changes may remain only on that device if the page closes before synchronization. Export JSON before opening a cloud universe if the local copy contains work you need to preserve, or upload the local copy as a new cloud universe.
- Cloud writes replace the universe's structured records transactionally and are limited to approximately 20 MB per archive. They do not merge concurrent edits. If another device has a newer version, sync stops; export the local copy, open the newer cloud version, or save the local copy as a new universe.
- Entries are committed using the editor's **Save** button; changes to the saved archive are then persisted locally and, when connected, queued for cloud sync. The editor also keeps a separate best-effort draft locally after inactivity and on page hide, warns before discarding, and offers recovery when the same editor is reopened. Drafts are not synced or included in JSON backups. **Settings → Local draft recovery** can also download a draft or restore it as a new entry, including drafts from a previously replaced local archive. Storage errors and another tab's newer draft are reported rather than silently overwritten.
- Revision comparison runs locally and never changes the entry. It covers snapshot fields, not favorites, relationships, collection membership, or archive state. Notes are compared by line; especially large changes fall back to complete added and removed blocks. Restoring an unchanged snapshot is a no-op; otherwise it creates a new revision, dropping the oldest if the 40-snapshot limit is already reached. Imported duplicate revision IDs remain inspectable, but their restore buttons are disabled to prevent restoring the wrong version.
- Local-storage quotas vary. PNG, JPEG, WebP, and GIF cover images are limited to 1 MB each; the editor checks their file signatures, but this is not malware scanning or server-side image processing. Images and revisions can still exceed available storage. On a local save failure the app warns, pauses cloud autosave and retains the in-memory state for export. A second tab changing the archive pauses local and cloud saves instead of silently overwriting it.
- JSON import replaces the current browser archive only after confirmation. Version-1 and version-2 backups are migrated to version 3, which includes saved views; unsupported future versions are rejected. Older clients cannot open version-3 backups. For cloud archives, schema-2 writes preserve existing views and are still protected by revision checks; the combined legacy payload and retained views must fit the 20 MB limit. Older clients cannot open a cloud archive while it contains views. Backups over 10 MB require additional confirmation. Keep exports somewhere safe and periodically test restoration; an automated off-device backup or retention policy has **not** been verified.
- Saved views contain the archive page, search text, type, status, tag, favorites, sort, and grid/list settings. They are stored in the archive, including JSON backups and private cloud sync, but not in public share snapshots. They are applied manually on the page where they were created; timeline and relationship-web filters and pagination are not saved. Updating or deleting a view requires confirmation and does not change entries. If a saved tag disappears, applying the view keeps that filter visible rather than silently broadening results.
- Location hierarchy parents are directional `part of` connections between World entries, included in JSON backups and cloud sync when connected. The interface prevents new cycles and permits one parent per location; archived parents remain connected until explicitly removed. Imported or older cyclic/multiple-parent connections are flagged and left untouched. Free-text “Parent location” details do not automatically create connections.
- A share link is a **bearer link**: anyone who receives it can read, copy and redistribute its snapshot, without an account. It includes the universe name and the full selected entries, including notes and custom details; text inside a selected entry may itself mention private information. Unselected entries, connections, saved views and revision history are excluded, and covers are excluded unless selected. Links default to seven days and can be revoked; revocation cannot recall copies already made. Each link contains at most 100 entries and 10 MB; at most 25 links, including expired links until revoked, are kept per universe. Snapshots do not update automatically. The link token is in the URL fragment, but can still be exposed by sharing the link or browser history.
- Embedded Markdown images are omitted in the shared reader to prevent unsolicited external requests. ZIP, Markdown, HTML and CSV exports are for reading or analysis, not complete restore. HTML displays notes as escaped Markdown source, embeds uploaded data-image covers only, and omits bundled sample artwork, collections, archived entries, and revision history. CSV contains metadata rather than notes, images, or history; it includes all entries matching the current archive filters, not just the visible page. Common spreadsheet formula prefixes are neutralized, but treat exported data cautiously in spreadsheet software. General PDF/document attachments, galleries, private object storage, and arbitrary remote images are not implemented.

## Tests

```bash
npm run format:check
npm run build
npm test                         # archive model and isolated PostgreSQL/RLS tests
npx playwright install chromium   # once per machine
npm run test:e2e                 # browser journeys, mocked cloud, and automated accessibility checks
npm run smoke:deployment         # anonymous, read-only smoke test of the production deployment
```

The deployment smoke test uses an isolated guest browser and checks the welcome screen, mobile layout, model picker, admin denial, and unauthenticated API guards. It does not create an account, make an AI request, or verify provider credentials. Set `MYTHOS_SMOKE_ORIGIN` to another deployment origin to test it instead. In GitHub Actions it runs only on a push whose commit message includes `[live-smoke]`, avoiding a dependency on production when testing unreleased changes.

The SQL tests use an isolated PGlite PostgreSQL instance and exercise owner isolation, direct-write denial, validation, rollback, revision conflicts, older-client compatibility and combined size limits, saved views, sharing, expiration, revocation, deletion, administrator authorization, provider controls, and AI quotas. Model routing is tested against mocked provider responses. Browser cloud tests and AI tests use mock services, not the live authentication/email or AI providers. The live MYTHOS database was also smoke-tested in rolled-back transactions for owner isolation, stale-write protection, archive and saved-view round trips, older-client compatibility, selected-only sharing and revocation, administrator checks, AI pause/quota and provider controls, legacy OpenAI claim behavior, and retained views on a legacy save. The 20 MB boundary was tested in PGlite, not against a live 20 MB payload. Automated tests do not constitute an accessibility or security certification.

## Remaining blueprint work

This is a substantial foundation, **not a complete implementation of every later-stage blueprint feature**. Still outstanding include production email configuration and real-account end-to-end validation; real provider credentials and live AI validation; continuous error/uptime monitoring and alerting; real-time collaboration, workspace roles and searchable public universe pages; reusable custom-type definitions, additional advanced filters and saved timeline/graph views; galleries, maps and managed private media; richer editing and cross-device draft recovery; advanced importers, PDF export and automated backup policies; richer AI-assisted review, interactive map editing, and extensions/plugins. The current graph and timeline are focused first implementations, not full-scale visualization engines.

## Structure

- `src/lib/archive.ts` — versioned archive model, validation, search, relationships, revisions and Markdown.
- `src/lib/cloud.ts`, `src/hooks/useCloudArchive.ts` — optional authenticated cloud access and conflict-aware sync.
- `src/components/` — archive views, editor, account controls, AI/admin workbenches, dialogs and responsive navigation.
- `src/immersive.css` — the layered archive, welcome, assistant and administration visual system.
- `api/assistant.js`, `server/assistant-providers.js` — authenticated model availability and consent-bound provider routing.
- `supabase/migrations/` — isolated MYTHOS schema, RLS, validation and transactional functions.
- `tests/database/`, `tests/e2e/` — isolated database and browser tests.
