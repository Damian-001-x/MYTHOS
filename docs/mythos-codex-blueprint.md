# MYTHOS CODEX

## Product Requirements, Design System, Architecture & Development Blueprint

**Working title:** Mythos Codex\
**Tagline:** The Grand Archive of Worlds\
**Document type:** Product and technical specification\
**Status:** Initial blueprint\
**Version:** 1.0

------------------------------------------------------------------------

## 1. Product Overview

Mythos Codex is a worldbuilding and lore-management platform for
creating, organizing, connecting, and exploring fictional universes. It
combines the structure of an encyclopedia, the flexibility of a creative
writing workspace, and the visual richness of a fantasy archive.

It should support anything from a single character profile to a large
interconnected setting containing multiple worlds, civilizations,
factions, histories, magic systems, artifacts, events, and
relationships.

### 1.1 Product vision

Create a reliable, beautiful, extensible archive where creators can:

-   Record and organize every important element of a fictional universe.
-   Connect entries so that lore is discoverable rather than isolated.
-   Track chronology, geography, family lines, affiliations, and
    conflicts.
-   Search and filter large collections quickly.
-   Maintain consistency across a growing body of lore.
-   Present selected parts of a universe to readers or collaborators.

### 1.2 Product principles

1.  **Structured, not restrictive:** provide useful schemas while
    allowing custom fields.
2.  **Connected by design:** entries should link to related entries.
3.  **Creator-owned canon:** make it clear what is confirmed,
    provisional, disputed, or obsolete.
4.  **Scalable:** support a small personal project and a very large
    setting.
5.  **Readable first:** decorative effects must never interfere with
    legibility.
6.  **Safe editing:** autosave, revision history, recovery, and clear
    deletion behavior.
7.  **Progressive complexity:** simple workflows should remain simple;
    advanced tools should be available when needed.

### 1.3 Intended users

-   Individual authors and worldbuilders.
-   Tabletop role-playing game creators and game masters.
-   Writers managing complex casts and timelines.
-   Small creative teams collaborating on shared settings.
-   Readers exploring a published fictional universe, if public access
    is enabled.

### 1.4 Core use cases

-   Create a universe and define its core settings.
-   Add a character, faction, location, ability, artifact, or historical
    event.
-   Link a character to their family, allies, enemies, faction, home,
    and abilities.
-   Build a timeline and place events in chronological order.
-   Create a world map or location hierarchy.
-   Search across all lore.
-   Compare versions of an entry and restore an earlier revision.
-   Export a complete archive or selected entries.

------------------------------------------------------------------------

## 2. Scope and Product Modes

The initial product should be designed as a personal worldbuilding
platform, with the data model prepared for collaboration and public
publishing later.

### 2.1 Recommended release stages

**MVP** - Authentication and personal workspace. - Universe dashboard. -
Characters, locations, factions, abilities, artifacts, lore articles,
and events. - Relationships and cross-links. - Search, filtering, tags,
and collections. - Image uploads. - Autosave and basic revision
history. - Markdown export and JSON backup.

**Version 1** - Interactive relationship graph. - Timeline
visualization. - Location hierarchy and map attachments. - Custom entry
types and fields. - Advanced filters and saved views. - Richer revision
comparison. - Read-only share links.

**Later releases** - Real-time collaboration. - Public universe pages. -
Comments and review workflows. - Importers for common writing formats. -
AI-assisted consistency checks and summaries, always reviewable by the
creator. - Interactive map editor. - Plugin or extension system.

### 2.2 Explicit non-goals for the MVP

-   A full social network.
-   A real-time multiplayer game.
-   A general-purpose project management suite.
-   An AI that silently changes canon.
-   A complex 3D world editor.
-   A public marketplace.

Keeping these out of the first release protects the core product from
feature sprawl.

------------------------------------------------------------------------

## 3. Information Architecture

### 3.1 Primary navigation

1.  **Overview** --- workspace summary and recent activity.
2.  **Characters** --- people, creatures, entities, and character
    profiles.
3.  **Worlds & Realms** --- universes, dimensions, planets, continents,
    regions, and places.
4.  **Factions & Kingdoms** --- organizations, governments, houses,
    guilds, species, and cultures.
5.  **Abilities & Powers** --- skills, powers, magic systems,
    techniques, and power classifications.
6.  **Lore & History** --- articles, myths, rules, religions, languages,
    and historical records.
7.  **Artifacts** --- objects, weapons, relics, technologies, and
    important possessions.
8.  **Timeline** --- events, eras, dates, and chronology.
9.  **Relationships** --- graph of connections between entries.
10. **Collections** --- manually curated groups of entries.
11. **Search** --- global search and advanced filters.
12. **Settings** --- profile, workspace, appearance, backups, and
    permissions.

Navigation should be collapsible on desktop and become a drawer or
bottom navigation pattern on small screens. Do not force every item into
a cramped mobile sidebar.

### 3.2 Workspace hierarchy

Recommended hierarchy:

-   Account
    -   Workspace
        -   Universe
            -   Entries
            -   Collections
            -   Timeline
            -   Maps and attachments
            -   Settings

A user may eventually own multiple workspaces and multiple universes
within each workspace.

### 3.3 Dashboard content

The overview dashboard should contain:

-   Welcome header and current universe selector.
-   Quick-create action.
-   Total entry counts by type.
-   Recently edited entries.
-   Recently created entries.
-   Pinned or favorite entries.
-   Recent activity.
-   Upcoming or unresolved timeline items, if applicable.
-   Drafts and entries needing attention.
-   Quick links to common tools.

Avoid vanity statistics that do not help creators work.

------------------------------------------------------------------------

## 4. Core Content Modules

Every entry should share a common foundation, while each type has its
own relevant fields.

### 4.1 Shared entry fields

Every entry should support:

-   Unique ID.
-   Universe ID.
-   Entry type.
-   Title or canonical name.
-   Slug.
-   Short summary.
-   Main body or description.
-   Cover image or portrait.
-   Gallery and attachments.
-   Tags.
-   Aliases and alternate names.
-   Canon status.
-   Visibility.
-   Created by and updated by.
-   Created and updated timestamps.
-   Pinned/favorite state.
-   Related entries.
-   Revision history.
-   Optional custom fields.

### 4.2 Canon status

Use explicit statuses:

-   **Canon** --- confirmed and accepted.
-   **Draft** --- unfinished.
-   **Provisional** --- plausible but not confirmed.
-   **Disputed** --- conflicting accounts or unresolved decisions.
-   **Deprecated** --- no longer current but retained for reference.
-   **Alternate** --- belongs to an alternate continuity or version.

Do not silently merge contradictory facts. Let the creator resolve them.

### 4.3 Character dossiers

A character profile should support:

**Identity** - Full name. - Titles and honorifics. - Aliases. - Species
or race. - Gender, if relevant to the setting. - Age or apparent age. -
Date of birth and death, if applicable. - Origin and current
residence. - Occupation or role. - Character status.

**Appearance** - Portrait. - Image gallery. - Physical description. -
Distinguishing features. - Clothing and equipment. - Optional height or
other measurements when relevant to the creator's setting.

**Personality** - Personality summary. - Traits. - Values and beliefs. -
Motivations. - Fears and limitations. - Habits and mannerisms. - Voice
or speech notes.

**Story** - Biography. - Background. - Important life events. - Goals
and conflicts. - Character arc. - Secrets and revelations, with optional
spoiler labels.

**Capabilities** - Abilities and skills. - Powers and techniques. -
Equipment and artifacts. - Strengths and weaknesses. - Known
limitations. - Power classification, if the setting uses one.

**Connections** - Family. - Friends and allies. - Rivals and enemies. -
Mentors and students. - Romantic relationships, if relevant to the
story. - Faction memberships. - Important locations. - Related events.

**Presentation** - Featured quote. - Profile accent color. - Custom
section ordering. - Visibility and spoiler controls.

### 4.4 Worlds and realms

Support nested geography:

-   Universe or setting.
-   Realm or dimension.
-   Galaxy or star system, if applicable.
-   Planet or world.
-   Continent.
-   Country or kingdom.
-   Region.
-   City or settlement.
-   District, landmark, or site.

Fields may include: - Name and alternate names. - Type and parent
location. - Description and history. - Climate and environment. -
Terrain and natural resources. - Population and inhabitants. -
Government and laws. - Culture and customs. - Languages and religions. -
Notable locations. - Important events. - Maps and images. - Connected
characters and factions.

Not every setting needs planets or continents. The hierarchy should be
configurable rather than mandatory.

### 4.5 Factions, kingdoms, and organizations

Fields: - Name and symbol or emblem. - Organization type. - Motto. -
Founding date and founder. - Current leader. - Headquarters. - Ideology
and objectives. - History. - Structure and ranks. - Laws and customs. -
Allies and rivals. - Members. - Territories and holdings. - Resources
and influence. - Military or operational details, if relevant to the
fiction. - Status: active, dissolved, hidden, exiled, or other custom
value.

Support subgroups, branches, houses, divisions, and successor
organizations.

### 4.6 Abilities and powers

Fields: - Name. - Category. - Description. - Source or origin. - User or
users. - Activation requirements. - Effects. - Range and duration, if
applicable. - Costs and limitations. - Weaknesses and counters. - Known
variations. - Evolution or mastery stages. - Related techniques. -
Related artifacts or systems. - Canon status.

A power system should be documented separately from individual
abilities. It may define rules, terminology, costs, exceptions, and
known boundaries.

### 4.7 Artifacts and equipment

Fields: - Name. - Type. - Image. - Description and appearance. - Origin
and creator. - Materials or construction. - Powers or functions. -
Limitations. - Current owner. - Previous owners. - Location. - History
and notable appearances. - Related events and characters. - Current
condition or status.

### 4.8 Lore articles

Use flexible long-form entries for: - Myths and legends. - Religions and
belief systems. - Cultures and traditions. - Languages and scripts. -
Laws and customs. - Cosmology and metaphysics. - Scientific or magical
principles. - Historical accounts. - Bestiaries and species. - Unusual
phenomena.

Support headings, links, images, callouts, tables, citations or source
notes, and spoiler sections.

### 4.9 Events and timeline

Fields: - Event name. - Summary. - Detailed account. - Start and end
date. - Date precision: exact, approximate, range, unknown. - Calendar
or era. - Location. - Participants. - Related factions. - Causes and
consequences. - Preceding and following events. - Sources or conflicting
accounts. - Canon status.

Timeline requirements: - Chronological and reverse-chronological
views. - Filter by era, location, character, faction, or tag. - Support
uncertain dates. - Support multiple calendars or fictional dating
systems. - Allow events to overlap. - Do not force events with unknown
dates into false precision.

### 4.10 Species and creatures

Fields: - Name and classification. - Description and appearance. -
Origin. - Habitat and distribution. - Biology or nature. - Abilities and
traits. - Lifespan and lifecycle. - Culture and social structure. -
Language and communication. - Relations with other species. - Notable
individuals. - Variants and subspecies.

### 4.11 Custom entry types

Creators should eventually be able to define their own types, such as: -
Vehicles. - Technologies. - Schools. - Bloodlines. - Deities. - Planes
of existence. - Organizations. - Historical eras.

Custom types should have configurable fields, labels, icons, and
templates.

------------------------------------------------------------------------

## 5. Relationships and Cross-Referencing

Relationships are a defining feature of Mythos Codex.

### 5.1 Relationship model

A relationship should contain: - Source entry. - Relationship type. -
Target entry. - Optional description. - Optional start and end dates. -
Optional status. - Optional directionality. - Optional visibility or
spoiler setting.

Examples: - Character A is a member of Faction B. - Character A was born
in Location C. - Artifact D is owned by Character A. - Event E occurred
in Location C. - Ability F is derived from Power System G. - Kingdom H
is allied with Kingdom I.

### 5.2 Relationship graph

The graph should provide: - Pan and zoom. - Node labels and type
icons. - Color or shape distinctions by entry type. - Relationship
labels. - Search within the graph. - Filters by relationship type. -
Expand neighbors. - Focus on selected node. - Open an entry from a
node. - Hide or pin nodes. - Export an image or graph data.

Large graphs must be handled carefully. Start with a selected entry and
its nearby connections instead of loading an entire universe at once.

### 5.3 Relationship integrity

-   Prevent accidental duplicate relationships where duplicates are not
    meaningful.
-   Define whether a relationship is directional or symmetric.
-   Deleting an entry should not silently erase the historical context
    of all links.
-   Show broken or unresolved references.
-   Allow creators to repair links after renaming or merging entries.

------------------------------------------------------------------------

## 6. Search, Discovery, and Organization

### 6.1 Global search

Search across: - Titles and aliases. - Summaries and body text. -
Tags. - Entry types. - Related entry names. - Custom fields where
indexed.

Search should support: - Partial matches. - Case-insensitive matching. -
Filters. - Sorting by relevance, title, creation date, and update
date. - Keyboard shortcut. - Recent searches. - Empty and no-results
states.

### 6.2 Filters

Useful filters: - Entry type. - Canon status. - Tags. - Creation and
update date. - Universe. - Faction. - Location. - Related character. -
Visibility. - Favorites.

### 6.3 Tags and collections

Tags are lightweight labels that can be reused across entries.

Collections are curated groups, for example: - Main cast. - Ancient
history. - Northern kingdoms. - Important artifacts. - Book one
characters. - Unresolved lore.

Collections should support descriptions, cover images, ordering, and
optional nested collections.

### 6.4 Favorites and pinned entries

Users should be able to favorite entries and pin important content to a
dashboard or universe overview.

------------------------------------------------------------------------

## 7. Writing and Editing Experience

### 7.1 Editor

The editor should support: - Rich text or Markdown. - Headings. - Bold
and italic text. - Lists. - Links to other entries. - Images and
captions. - Tables. - Quotes and callouts. - Code blocks for technical
lore. - Spoiler sections. - Autosave state.

### 7.2 Internal linking

Creators should be able to reference another entry using an autocomplete
picker. Links should remain connected if an entry is renamed.

### 7.3 Autosave

-   Save after a short period of inactivity and on meaningful editor
    changes.
-   Show clear states: saving, saved, offline, and error.
-   Avoid overwriting a newer revision with stale content.
-   Warn users when leaving with unsaved changes.
-   Provide a manual save option where appropriate.

### 7.4 Revision history

Each revision should record: - Entry ID. - Revision number. - Author. -
Timestamp. - Content snapshot or safe diff. - Optional change note.

Users should be able to inspect, compare, and restore revisions.
Restoring should create a new revision rather than erase the history.

------------------------------------------------------------------------

## 8. Visual and Interaction Design

### 8.1 Recommended visual direction

**Primary direction:** Ancient Royal Archive.

The initial visual identity should use: - Obsidian and charcoal
backgrounds. - Antique gold as the primary accent. - Muted ivory for
readable text. - Deep violet as a restrained secondary accent. - Elegant
serif display typography. - Clean sans-serif interface typography. -
Fine-line icons. - Restrained gradients and glow effects. - Subtle
texture, used sparingly.

The interface should feel like an ancient archive interpreted through a
modern product design system, not a game HUD.

### 8.2 Design tokens

Create centralized design tokens rather than scattering raw values
through components.

Suggested starting palette: - Background: `#0D0C10` - Surface:
`#17151C` - Raised surface: `#211E27` - Border: `#39333F` - Primary
gold: `#C6A15B` - Light gold: `#E2C98D` - Main text: `#F0ECF2` -
Secondary text: `#AAA3B0` - Muted text: `#77717D` - Violet accent:
`#7763A8` - Success: `#6C9B7A` - Warning: `#C69A55` - Error: `#C66E70`

These are initial values, not immutable rules. Verify contrast before
shipping.

### 8.3 Typography

Use a pairing such as: - Display and editorial headings: Cormorant
Garamond or another readable serif. - Interface and body: Inter,
Manrope, or another modern sans-serif.

Use a consistent type scale. Do not use ornate fonts for long
paragraphs, forms, or small labels.

### 8.4 Layout

Desktop: - Collapsible left navigation. - Main content region. -
Optional contextual right panel. - Consistent maximum reading width for
long-form lore.

Tablet: - Collapsible navigation. - Flexible two-column layouts. -
Context panels become drawers when space is limited.

Mobile: - Compact navigation drawer or bottom navigation. -
Single-column content. - Touch-friendly controls. - Portraits and images
sized for the screen. - Tables and graphs must have usable mobile
alternatives.

### 8.5 Motion

Use motion to clarify state: - Navigation transitions. - Dialog and
drawer entry. - Hover and focus feedback. - Expand/collapse. - Toast
notifications. - Graph transitions.

Avoid constant particle effects, heavy parallax, and animations that
slow navigation or distract from reading. Respect reduced-motion
preferences.

### 8.6 Accessibility

-   Semantic HTML.
-   Keyboard navigation.
-   Visible focus states.
-   Accessible names for icon-only buttons.
-   Sufficient text and control contrast.
-   Form labels and useful error messages.
-   Alt text for meaningful images.
-   Reduced-motion support.
-   Do not rely on color alone to communicate status.

------------------------------------------------------------------------

## 9. Main Screens and Page Requirements

### 9.1 Landing page

Purpose: introduce the product and direct users to sign in or create an
account.

Sections: - Hero statement and product identity. - Short explanation of
the platform. - Feature overview. - Screenshots or product previews. -
Example archive or demo universe. - Call to action. - Footer with
documentation, privacy, and terms links.

### 9.2 Authentication

Screens: - Sign up. - Sign in. - Password reset. - Email verification. -
Optional provider sign-in.

Requirements: - Clear validation. - Safe session handling. - Rate
limiting. - Accessible error messages. - No disclosure of whether an
email exists during password reset.

### 9.3 Onboarding

Guide the user through: 1. Creating a workspace. 2. Naming their first
universe. 3. Choosing a template or starting blank. 4. Adding an
optional description and cover. 5. Creating the first entry. 6.
Explaining how cross-links work.

Keep onboarding skippable and resumable.

### 9.4 Universe overview

Show: - Universe title and cover. - Description. - Entry counts. -
Pinned entries. - Recent changes. - Featured collections. - Quick-create
menu. - Optional universe-specific notes.

### 9.5 Entry list pages

Every entry list should include: - Page title and description. - Create
button. - Search. - Filters. - Sort control. - Grid/list view toggle. -
Pagination or carefully implemented infinite loading. - Empty state with
a useful next action.

### 9.6 Entry detail pages

Common layout: - Breadcrumbs. - Entry title and status. - Cover image or
portrait. - Summary. - Main content. - Structured metadata. - Related
entries. - Activity or revision access. - Edit and more-actions menu.

Type-specific sections should be shown only when relevant.

### 9.7 Entry creation and editing

-   Use a clear form layout.
-   Group fields into logical sections.
-   Support draft saving.
-   Validate required fields.
-   Allow image upload and preview.
-   Support internal entry selection.
-   Warn before discarding unsaved changes.

### 9.8 Timeline page

-   Timeline with zoom or grouping by era.
-   Event list alternative.
-   Filters.
-   Uncertain-date indicators.
-   Event detail panel.
-   Clear handling of overlapping events.

### 9.9 Relationship page

-   Selected entry as the starting node.
-   Filter panel.
-   Expand connections.
-   Accessible list alternative for graph content.
-   Detail panel for selected relationship.

### 9.10 Settings

Sections: - Account profile. - Workspace settings. - Universe
settings. - Appearance. - Editor preferences. - Data export and
backup. - Sharing and permissions. - Security and sessions. - Danger
zone for deletion.

------------------------------------------------------------------------

## 10. Data Architecture

A relational database is recommended because entries have many-to-many
relationships and need reliable querying.

### 10.1 Suggested entities

**accounts** - id - email - display_name - avatar_url - created_at -
updated_at

**workspaces** - id - name - slug - owner_id - created_at - updated_at

**workspace_members** - id - workspace_id - account_id - role -
joined_at

**universes** - id - workspace_id - name - slug - description -
cover_image_url - settings_json - created_at - updated_at

**entries** - id - universe_id - entry_type - title - slug - summary -
body - cover_image_url - canon_status - visibility - created_by -
updated_by - created_at - updated_at - archived_at

**entry_fields** - id - entry_id - field_key - field_value_json -
sort_order

**tags** - id - universe_id - name - color

**entry_tags** - entry_id - tag_id

**relationships** - id - universe_id - source_entry_id -
target_entry_id - relationship_type - description - is_directed -
start_date - end_date - metadata_json - created_at - updated_at

**events** - id - entry_id - universe_id - start_date_value -
end_date_value - date_precision - calendar_name - era_name - sort_key -
location_entry_id - details_json

**collections** - id - universe_id - name - description -
cover_image_url - created_at - updated_at

**collection_entries** - collection_id - entry_id - sort_order

**media_assets** - id - universe_id - uploaded_by - storage_path -
file_name - mime_type - file_size - width - height - alt_text -
created_at

**entry_media** - entry_id - media_asset_id - role - sort_order -
caption

**entry_revisions** - id - entry_id - revision_number -
content_snapshot - change_note - created_by - created_at

**activity_logs** - id - workspace_id - actor_id - action_type -
target_type - target_id - metadata_json - created_at

### 10.2 Database design guidance

-   Use UUID primary keys.
-   Add indexes to frequently filtered fields.
-   Enforce foreign keys.
-   Use unique constraints for slugs within their intended scope.
-   Store dates with an explicit precision model for fictional
    calendars.
-   Use JSON fields for flexible custom data, not as a replacement for
    all relational structure.
-   Consider full-text search indexes for entry content.
-   Use soft deletion where recovery is valuable.
-   Define cascade behavior deliberately.
-   Add created and updated timestamps consistently.

### 10.3 Important modeling decision

Do not put every character, location, event, ability, and artifact into
a single table with dozens of mostly empty columns. Use a shared
`entries` table for common fields, type-specific structured data where
appropriate, and relationship tables for connections.

For the MVP, type-specific data can live in validated JSON fields. Move
frequently queried or complex structures into dedicated tables as
requirements mature.

------------------------------------------------------------------------

## 11. API and Application Services

Use server-side validation even when the frontend also validates.

Example service areas: - Authentication and sessions. - Workspace
management. - Universe management. - Entry CRUD. - Relationship
management. - Search. - Media upload and delivery. - Timeline queries. -
Collections. - Revisions. - Export and import.

Example REST-style routes:

``` text
GET    /api/universes
POST   /api/universes
GET    /api/universes/:universeId
PATCH  /api/universes/:universeId
DELETE /api/universes/:universeId

GET    /api/universes/:universeId/entries
POST   /api/universes/:universeId/entries
GET    /api/entries/:entryId
PATCH  /api/entries/:entryId
DELETE /api/entries/:entryId

GET    /api/entries/:entryId/relationships
POST   /api/entries/:entryId/relationships
DELETE /api/relationships/:relationshipId

GET    /api/universes/:universeId/timeline
GET    /api/universes/:universeId/search
POST   /api/entries/:entryId/revisions
GET    /api/entries/:entryId/revisions
```

The exact API style can be adapted to Next.js route handlers or Supabase
services. Keep authorization and validation centralized.

------------------------------------------------------------------------

## 12. Recommended Technology Stack

### 12.1 Frontend

-   **Next.js:** application framework and routing.
-   **React:** component architecture.
-   **TypeScript:** safer data contracts.
-   **Tailwind CSS:** utility styling and responsive layouts.
-   **shadcn/ui or a carefully selected component library:** accessible
    primitives that can be themed.
-   **Framer Motion:** restrained interface animation.
-   **Lucide:** consistent icons.
-   **React Flow:** relationship graphs.
-   **A charting library:** only where meaningful analytics are needed.

### 12.2 Backend and infrastructure

-   **Supabase:** PostgreSQL, authentication, storage, and row-level
    security.
-   **PostgreSQL:** relational data and full-text search.
-   **Supabase Storage:** portraits, maps, covers, and attachments.
-   **Server-side route handlers:** protected operations and custom
    business logic.
-   **Deployment platform:** a managed Next.js hosting service.
-   **Error monitoring:** a service such as Sentry.
-   **Analytics:** privacy-conscious product analytics, if needed.

### 12.3 Engineering standards

-   Strict TypeScript.
-   Reusable components.
-   Centralized design tokens.
-   Schema validation with a library such as Zod.
-   Consistent error handling.
-   Linting and formatting.
-   Unit, integration, and end-to-end tests.
-   Environment variables for secrets.
-   Separate development, preview, and production environments.

------------------------------------------------------------------------

## 13. Security, Privacy, and Permissions

### 13.1 Authentication and authorization

-   Secure session management.
-   Server-side permission checks.
-   Row-level security policies.
-   Workspace membership checks.
-   Least-privilege access.
-   Rate limiting on sensitive endpoints.
-   Secure password reset flow.
-   Session revocation and account security controls.

### 13.2 Roles for future collaboration

-   **Owner:** full workspace control.
-   **Admin:** manages members and workspace settings.
-   **Editor:** creates and edits content.
-   **Contributor:** can create content and edit assigned areas.
-   **Viewer:** read-only access.

For the personal MVP, the owner role is sufficient, but the schema
should not make future roles impossible.

### 13.3 Privacy requirements

-   Private by default.
-   No public exposure of private entries through predictable URLs.
-   Clear sharing controls.
-   Clear deletion and export processes.
-   Do not use private lore for model training or external services
    without explicit informed consent.
-   Avoid collecting unnecessary personal data.

------------------------------------------------------------------------

## 14. Media and File Management

Supported media: - PNG, JPEG, WebP, and AVIF images. - SVG only with
safe sanitization or controlled trusted assets. - PDF and common
document attachments where required.

Requirements: - File size limits. - MIME type validation. - Safe
filenames and storage paths. - Image previews. - Responsive image
delivery. - Alt text and captions. - Upload progress. - Replace and
remove actions. - Clear storage usage information. - Authorization
checks for private assets.

Do not trust the file extension alone. Validate file type and apply safe
processing.

------------------------------------------------------------------------

## 15. Import, Export, and Backups

### 15.1 Export

MVP export formats: - Markdown per entry. - ZIP archive of Markdown and
media. - JSON data export.

Future: - PDF dossiers. - HTML static archive. - CSV for selected
structured lists.

### 15.2 Import

Start with: - Markdown files. - JSON backup format.

Import flow: 1. Select file. 2. Validate structure. 3. Preview detected
entries. 4. Resolve duplicate slugs and IDs. 5. Map supported entry
types. 6. Confirm import. 7. Report successes and failures.

### 15.3 Backups

-   Provide user-triggered exports.
-   Establish automated database backup policies.
-   Test restoration procedures.
-   Document retention and recovery behavior.
-   Do not claim backups are reliable until restoration has been tested.

------------------------------------------------------------------------

## 16. Performance and Reliability

Targets should be measured on realistic devices and datasets.

-   Keep common navigation responsive.
-   Paginate large entry lists.
-   Lazy-load nonessential images.
-   Optimize image dimensions and formats.
-   Avoid loading the entire relationship graph.
-   Debounce search input.
-   Cache safe read-heavy queries.
-   Use database indexes based on actual query patterns.
-   Handle network failures without losing editor content.
-   Provide loading, empty, error, and retry states.
-   Monitor slow queries and client-side errors.

The editor should prioritize data integrity over optimistic UI tricks.

------------------------------------------------------------------------

## 17. Testing and Quality Assurance

### 17.1 Unit tests

Test: - Validation schemas. - Date and chronology logic. - Slug
generation. - Relationship rules. - Permission helpers. - Export
formatting. - Custom field handling.

### 17.2 Integration tests

Test: - Create, read, update, and archive entries. - Relationship
creation and removal. - Tag and collection behavior. - Media
authorization. - Revision creation and restore. - Search and filters. -
Export and import. - Row-level security.

### 17.3 End-to-end tests

Test complete user journeys: 1. Sign up and create a universe. 2. Create
a character and upload a portrait. 3. Create a faction and link the
character to it. 4. Create a location and connect it to the character.
5. Add an event to the timeline. 6. Search for the character. 7. Edit
the character and restore an earlier revision. 8. Export the universe.
9. Verify that another account cannot access private content.

### 17.4 Accessibility and responsive testing

Test keyboard-only navigation, screen-reader labels, contrast, reduced
motion, mobile layouts, and touch targets.

------------------------------------------------------------------------

## 18. Empty, Loading, Error, and Success States

Every major screen needs deliberate states.

Examples: - No characters yet: explain what a character dossier is and
offer a create action. - No search results: show active filters and an
easy way to clear them. - Upload failed: explain the problem and provide
retry. - Save in progress: show a small saving indicator. - Offline:
clearly state that changes are not confirmed as saved. - Permission
denied: explain that the current account cannot perform the action. -
Entry deleted: provide recovery if soft deletion is supported. -
Relationship target missing: show a broken-reference warning and repair
action.

Do not leave users staring at blank panels or unexplained spinners.

------------------------------------------------------------------------

## 19. MVP Acceptance Criteria

The MVP is ready when a user can:

-   Register, sign in, and sign out.
-   Create and manage a workspace.
-   Create at least one universe.
-   Create, edit, view, and archive the core entry types.
-   Add tags and collections.
-   Upload and manage images.
-   Link entries through typed relationships.
-   Search and filter entries.
-   View a basic timeline.
-   See and restore entry revisions.
-   Export their universe to a usable backup.
-   Use the application on desktop and mobile.
-   Access only the data they are authorized to access.

The MVP must also have: - Server-side validation. - Authorization and
database security policies. - Useful empty, loading, and error states. -
Automated tests for critical flows. - A tested backup restoration
process.

------------------------------------------------------------------------

## 20. Development Roadmap and Priorities

### Phase 0: Product and technical foundation

-   Confirm product scope.
-   Define data schemas.
-   Establish design tokens.
-   Set up repository and environments.
-   Configure authentication and database.
-   Create component conventions.

### Phase 1: Application shell

-   Landing page.
-   Authentication.
-   Onboarding.
-   Main navigation.
-   Universe selector.
-   Dashboard.
-   Responsive layout.

### Phase 2: Core archive

-   Shared entry model.
-   Character dossiers.
-   Locations.
-   Factions.
-   Abilities.
-   Artifacts.
-   Lore articles.
-   Create, edit, view, archive workflows.

### Phase 3: Connections and discovery

-   Relationships.
-   Tags.
-   Collections.
-   Global search.
-   Filters.
-   Related-entry panels.

### Phase 4: Chronology and history

-   Events.
-   Timeline.
-   Date precision.
-   Revision history.
-   Revision comparison and restore.

### Phase 5: Polish and release

-   Media optimization.
-   Accessibility audit.
-   Performance testing.
-   Security review.
-   Import and export.
-   Error monitoring.
-   Deployment and documentation.

### Phase 6: Advanced capabilities

-   Interactive relationship graph.
-   Collaboration.
-   Public read-only publishing.
-   Custom entry types.
-   Advanced maps.
-   AI-assisted lore tools.

------------------------------------------------------------------------

## 21. Suggested Repository Structure

``` text
mythos-codex/
├── public/
│   ├── images/
│   ├── icons/
│   └── fonts/
├── src/
│   ├── app/
│   │   ├── (marketing)/
│   │   ├── (auth)/
│   │   ├── (dashboard)/
│   │   │   ├── overview/
│   │   │   ├── universes/
│   │   │   ├── characters/
│   │   │   ├── locations/
│   │   │   ├── factions/
│   │   │   ├── abilities/
│   │   │   ├── artifacts/
│   │   │   ├── lore/
│   │   │   ├── timeline/
│   │   │   ├── relationships/
│   │   │   ├── collections/
│   │   │   └── settings/
│   │   └── api/
│   ├── components/
│   │   ├── ui/
│   │   ├── layout/
│   │   ├── entries/
│   │   ├── editor/
│   │   ├── graphs/
│   │   ├── timeline/
│   │   └── media/
│   ├── features/
│   │   ├── auth/
│   │   ├── universes/
│   │   ├── entries/
│   │   ├── relationships/
│   │   ├── search/
│   │   ├── revisions/
│   │   └── exports/
│   ├── lib/
│   │   ├── auth/
│   │   ├── db/
│   │   ├── validation/
│   │   ├── permissions/
│   │   └── utils/
│   ├── hooks/
│   ├── types/
│   └── styles/
├── supabase/
│   ├── migrations/
│   ├── seed.sql
│   └── config.toml
├── tests/
│   ├── unit/
│   ├── integration/
│   └── e2e/
├── docs/
├── .env.example
├── package.json
├── tsconfig.json
└── README.md
```

This is a suggested organization, not a requirement to create every
folder immediately. Add modules as they become real.

------------------------------------------------------------------------

## 22. Initial Design and Content Templates

Provide starter templates so a new user is not faced with an empty
archive.

Suggested templates: - Character dossier. - Kingdom profile. - Faction
profile. - City or location profile. - Magic system. - Ability or
technique. - Artifact record. - Historical event. - Species profile. -
Religion or mythology. - Era record.

Templates should be editable and should not force irrelevant fields.

### Example character template

``` markdown
# Character Name

> Short defining statement or quote.

## Identity
- Full name:
- Aliases:
- Species:
- Origin:
- Affiliation:
- Status:

## Appearance
Describe the character's appearance, attire, and distinguishing features.

## Personality
Describe temperament, beliefs, motivations, and habits.

## Background
Provide the character's history and important formative events.

## Abilities
- Ability:
- Strength:
- Limitation:

## Relationships
- Family:
- Allies:
- Rivals:
- Affiliations:

## Notable Events
- Event:
- Date or era:
- Role:

## Notes
Additional information and unresolved ideas.
```

------------------------------------------------------------------------

## 23. Product Decisions to Confirm

The following are decisions that should be explicitly confirmed before
implementation:

1.  **Visual identity:** Ancient Royal Archive, Arcane Mysticism,
    Imperial Dark Academia, or Modern Fantasy.
2.  **Initial audience:** personal use, collaborators, or public
    readers.
3.  **Theme:** dark only or dark and light.
4.  **Editor:** Markdown-first or rich-text-first.
5.  **Entry flexibility:** fixed types initially or custom types from
    the start.
6.  **Sharing:** private only initially or read-only share links.
7.  **Hosting and budget:** preferred provider and expected operating
    cost.
8.  **Data portability:** required import formats and export structure.

Recommended defaults: - Ancient Royal Archive. - Personal worldbuilding
platform. - Dark theme initially. - Markdown-capable editor with a
friendly toolbar. - Fixed core entry types plus flexible custom
fields. - Private by default. - JSON and Markdown export from the first
release.

------------------------------------------------------------------------

## 24. Final Product Definition

Mythos Codex should not become a collection of disconnected forms
dressed in fantasy styling. Its real value is the relationship between
the records.

A character should lead naturally to their history, family, abilities,
faction, locations, and events. A kingdom should connect to its rulers,
territories, culture, conflicts, and founding history. A timeline should
reveal how those records affect one another.

The product succeeds when a creator can enter one fact and discover the
wider structure of their world without losing control of the canon.

**The guiding principle: every piece of lore belongs somewhere, and
every connection should mean something.**
