import { DETAIL_FIELD_LIMIT, type EntrySnapshot, type EntryType } from './archive';

type TemplateGroup = { name: string; labels: readonly string[] };

// These are optional prompts, not a separate schema. The resulting fields stay
// ordinary text details, so existing archives and older clients can read them.
export const detailTemplateGroups: Record<EntryType, readonly TemplateGroup[]> = {
  Character: [
    {
      name: 'Identity',
      labels: [
        'Titles',
        'Species',
        'Gender',
        'Age',
        'Birth date',
        'Death date',
        'Origin',
        'Current residence',
        'Occupation',
        'Character status',
      ],
    },
    {
      name: 'Appearance',
      labels: ['Appearance', 'Distinguishing features', 'Clothing and equipment', 'Measurements'],
    },
    {
      name: 'Personality',
      labels: [
        'Personality',
        'Traits',
        'Values and beliefs',
        'Motivations',
        'Fears',
        'Habits and mannerisms',
        'Voice and speech',
      ],
    },
    {
      name: 'Story',
      labels: ['Biography', 'Background', 'Goals and conflicts', 'Character arc', 'Secrets and revelations'],
    },
    {
      name: 'Capabilities',
      labels: [
        'Skills',
        'Powers and techniques',
        'Equipment',
        'Strengths',
        'Weaknesses',
        'Power classification',
      ],
    },
    {
      name: 'Connections',
      labels: [
        'Family',
        'Allies',
        'Rivals',
        'Mentors and students',
        'Affiliations',
        'Important locations',
        'Related events',
      ],
    },
  ],
  World: [
    {
      name: 'Place',
      labels: ['Location type', 'Parent location', 'Environment', 'Terrain', 'Natural resources'],
    },
    {
      name: 'Society',
      labels: ['Population', 'Inhabitants', 'Government', 'Laws', 'Culture', 'Languages', 'Religions'],
    },
    { name: 'History', labels: ['Origin', 'History', 'Notable locations', 'Important events'] },
  ],
  Faction: [
    { name: 'Identity', labels: ['Organization type', 'Motto', 'Founding date', 'Founder', 'Status'] },
    { name: 'Structure', labels: ['Leader', 'Headquarters', 'Structure and ranks', 'Subgroups', 'Members'] },
    {
      name: 'Influence',
      labels: ['Ideology', 'Objectives', 'Laws and customs', 'Territories', 'Resources', 'Operations'],
    },
    { name: 'History and relations', labels: ['History', 'Allies', 'Rivals', 'Successors'] },
  ],
  Ability: [
    { name: 'Principles', labels: ['Category', 'Source', 'Users', 'Activation requirements'] },
    {
      name: 'Effects',
      labels: ['Effects', 'Range', 'Duration', 'Costs', 'Limitations', 'Weaknesses and counters'],
    },
    {
      name: 'Development',
      labels: ['Known variations', 'Mastery stages', 'Related techniques', 'Related systems'],
    },
  ],
  Artifact: [
    { name: 'Identity', labels: ['Object type', 'Appearance', 'Origin', 'Creator', 'Materials'] },
    { name: 'Properties', labels: ['Functions', 'Limitations', 'Condition'] },
    {
      name: 'History and ownership',
      labels: ['Current owner', 'Previous owners', 'Location', 'History', 'Notable appearances'],
    },
  ],
  Lore: [
    {
      name: 'Article context',
      labels: ['Subject', 'Category', 'Sources', 'Conflicting accounts', 'Citation notes'],
    },
  ],
  Event: [
    {
      name: 'Context',
      labels: ['Location', 'Participants', 'Related factions', 'Sources', 'Conflicting accounts'],
    },
    { name: 'Chronology', labels: ['Causes', 'Consequences', 'Preceding events', 'Following events'] },
  ],
  Species: [
    {
      name: 'Identity and habitat',
      labels: ['Classification', 'Origin', 'Habitat', 'Distribution', 'Appearance'],
    },
    { name: 'Biology and traits', labels: ['Biology', 'Traits', 'Lifespan', 'Lifecycle', 'Abilities'] },
    {
      name: 'Culture and relations',
      labels: ['Culture', 'Social structure', 'Language', 'Relations with other species', 'Variants'],
    },
  ],
  Custom: [],
};

type Fields = EntrySnapshot['fields'];
export type DetailSuggestion =
  | { status: 'added'; fields: Fields; count: number }
  | { status: 'present' }
  | { status: 'limit'; needed: number; available: number };

/** Plan an atomic, non-destructive addition; existing names and values are unchanged. */
export function suggestDetails(existing: Fields, labels: readonly string[]): DetailSuggestion {
  const key = (value: string) => value.trim().toLocaleLowerCase();
  const seen = new Set(existing.map((field) => key(field.label)));
  const additions: Fields = [];
  for (const value of labels) {
    const label = value.trim();
    const normalized = key(label);
    if (!label || seen.has(normalized)) continue;
    seen.add(normalized);
    additions.push({ label, value: '' });
  }
  if (!additions.length) return { status: 'present' };
  const available = Math.max(0, DETAIL_FIELD_LIMIT - existing.length);
  if (additions.length > available) return { status: 'limit', needed: additions.length, available };
  return { status: 'added', fields: [...existing, ...additions], count: additions.length };
}
