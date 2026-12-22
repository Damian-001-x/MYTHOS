import { displayType, type Collection, type Entry, type EntrySnapshot, type Relationship } from './archive';

export type AssistantSource = {
  kind: 'entry' | 'draft' | 'graph' | 'collection';
  label: string;
  excerpt: string;
};

export type AssistantPrompt = { label: string; question: string };

/** A deliberately small, reviewable excerpt; no image, fields, aliases or relationships. */
export function assistantEntryExcerpt(
  entry: Pick<EntrySnapshot, 'title' | 'type' | 'customType' | 'status' | 'summary' | 'body'>,
): string {
  const body = entry.body.slice(0, 5000);
  return [
    `Title: ${entry.title.slice(0, 120) || '(untitled)'}`,
    `Type: ${displayType(entry).slice(0, 60)}`,
    `Status: ${entry.status}`,
    `Summary: ${entry.summary.slice(0, 500) || '(none)'}`,
    `Notes${entry.body.length > body.length ? ' (first 5,000 characters)' : ''}:\n${body || '(none)'}`,
  ].join('\n');
}

/** Only the focused entry and a bounded list of its filtered, direct links. */
export function assistantGraphExcerpt(entry: Entry, links: Relationship[], entries: Entry[]): string {
  const active = new Map(entries.filter((item) => !item.archivedAt).map((item) => [item.id, item]));
  const direct = links.flatMap((link) => {
    if (link.sourceId !== entry.id && link.targetId !== entry.id) return [];
    const other = active.get(link.sourceId === entry.id ? link.targetId : link.sourceId);
    if (!other) return [];
    const direction = link.sourceId === entry.id ? 'outgoing to' : 'incoming from';
    return [`- ${link.type.slice(0, 60)} (${direction} ${other.title.slice(0, 120)})`];
  });
  const shown: string[] = [];
  let used = 0;
  for (const line of direct) {
    if (used + line.length + 1 > 500) break;
    shown.push(line);
    used += line.length + 1;
  }
  const omitted = direct.length - shown.length;
  return [
    assistantEntryExcerpt(entry),
    'Filtered direct connections:',
    shown.length ? shown.join('\n') : '(none included)',
    ...(omitted ? [`${omitted} additional connection(s) not included.`] : []),
  ].join('\n');
}

/** Collection context contains metadata and a short ordered list, never member notes. */
export function assistantCollectionExcerpt(collection: Collection, members: Entry[]): string {
  const visible = members.filter((entry) => !entry.archivedAt);
  const shown = visible.slice(0, 10);
  return [
    `Collection: ${collection.name.slice(0, 120)}`,
    `Description: ${collection.description.slice(0, 500) || '(none)'}`,
    'Visible members (up to first 10):',
    shown.length
      ? shown.map((entry) => `- ${entry.title.slice(0, 120)} · ${displayType(entry).slice(0, 60)}`).join('\n')
      : '(none)',
    ...(visible.length > shown.length
      ? [`${visible.length - shown.length} additional member(s) not included.`]
      : []),
  ].join('\n');
}

/** Build a bounded, explicit multi-entry review. Only links between the selected
 * entries are included; notes are opt-in and can themselves mention anything. */
export function assistantConsistencyExcerpt(
  selected: Entry[],
  relationships: Relationship[],
  includeNotes: boolean,
): string {
  const entries = selected.filter((entry) => !entry.archivedAt).slice(0, 4);
  const indices = new Map(entries.map((entry, index) => [entry.id, index + 1]));
  const lines = entries.flatMap((entry, index) => [
    `Entry ${index + 1}:`,
    `Title: ${entry.title.slice(0, 120)}`,
    `Type: ${displayType(entry).slice(0, 60)}`,
    `Status: ${entry.status}`,
    `Summary${entry.summary.length > 300 ? ' (first 300 characters)' : ''}: ${entry.summary.slice(0, 300) || '(none)'}`,
    ...(includeNotes
      ? [
          `Notes${entry.body.length > 600 ? ' (first 600 characters)' : ''}:\n${entry.body.slice(0, 600) || '(none)'}`,
        ]
      : []),
  ]);
  const selectedLinks = relationships.filter(
    (link) => indices.has(link.sourceId) && indices.has(link.targetId),
  );
  const shown = selectedLinks.slice(0, 8);
  lines.push(
    'Connections between selected entries (up to 8):',
    ...(shown.length
      ? shown.map(
          (link) =>
            `- Entry ${indices.get(link.sourceId)} → ${link.type.slice(0, 60)} → Entry ${indices.get(link.targetId)}`,
        )
      : ['(none included)']),
  );
  if (selectedLinks.length > shown.length)
    lines.push(`${selectedLinks.length - shown.length} additional selected connection(s) not included.`);
  return lines.join('\n');
}

/** The page label is a static app label, not a query, credential, or document scrape. */
export function assistantContext(area: string, source?: AssistantSource): string {
  const prefix = `MYTHOS area: ${area}\n`;
  return source
    ? `${prefix}Excerpt source: ${source.label}\n${source.excerpt}`
    : `${prefix}No archive excerpt selected.`;
}

export function assistantPrompts(area: string, source?: AssistantSource): AssistantPrompt[] {
  if (source?.kind === 'collection') {
    return [
      {
        label: 'Find a theme',
        question:
          'Suggest possible themes or questions based only on this collection’s shared description and member names.',
      },
      {
        label: 'Organize ideas',
        question: 'Suggest ways to organize this collection without inventing details about its members.',
      },
    ];
  }
  if (source?.kind === 'graph') {
    return [
      {
        label: 'Explore these connections',
        question:
          'Suggest questions to explore the shared direct connections without adding established facts.',
      },
      {
        label: 'Look for patterns',
        question:
          'Identify possible patterns or open questions in the shared direct connections. Do not infer unseen links.',
      },
      { label: 'Summarize', question: 'Summarize the shared entry and connections without adding facts.' },
    ];
  }
  if (source?.kind === 'draft') {
    return [
      {
        label: 'Develop this draft',
        question: 'Suggest three ways to develop this draft without treating new ideas as canon.',
      },
      {
        label: 'Check consistency',
        question:
          'Identify questions or possible inconsistencies in this draft. Use only the shared excerpt.',
      },
      { label: 'Summarize', question: 'Summarize this draft without adding facts.' },
    ];
  }
  if (source?.kind === 'entry') {
    return [
      {
        label: 'Explore this entry',
        question: 'Suggest three ways to develop this entry without treating new ideas as canon.',
      },
      {
        label: 'Check consistency',
        question: 'Identify questions or possible inconsistencies in the shared entry excerpt.',
      },
      { label: 'Summarize', question: 'Summarize the shared entry excerpt without adding facts.' },
    ];
  }
  switch (area) {
    case 'welcome':
      return [
        { label: 'Start a world', question: 'Suggest a few starting points for a new fictional world.' },
        {
          label: 'Explore an idea',
          question: 'Suggest questions that would help me develop a worldbuilding idea.',
        },
      ];
    case 'recovery':
      return [
        {
          label: 'Recovery safety',
          question: 'What are general account recovery safety practices? Do not ask for credentials.',
        },
        {
          label: 'Password safety',
          question: 'What are good practices for choosing and managing a password?',
        },
      ];
    case 'shared':
      return [
        {
          label: 'Reading questions',
          question: 'Suggest questions a reader could ask while exploring a fictional world.',
        },
        {
          label: 'Explore themes',
          question: 'How can a reader identify possible themes in a fictional world?',
        },
      ];
    case 'characters':
      return [
        {
          label: 'Explore a character',
          question:
            'Suggest questions for developing a fictional character without assuming any established facts.',
        },
        {
          label: 'Motivation ideas',
          question: 'Offer a few contrasting motivations for a fictional character.',
        },
      ];
    case 'worlds':
      return [
        {
          label: 'Develop a place',
          question: 'Suggest questions for developing a fictional place or realm.',
        },
        {
          label: 'Culture ideas',
          question: 'Offer a few ways to think about culture and environment in a fictional place.',
        },
      ];
    case 'factions':
      return [
        {
          label: 'Develop a faction',
          question: 'Suggest questions for developing a fictional faction and its goals.',
        },
        {
          label: 'Tensions',
          question: 'Offer possible sources of tension within or between fictional factions.',
        },
      ];
    case 'abilities':
      return [
        {
          label: 'Explore an ability',
          question: 'Suggest questions for developing a fictional power and its limitations.',
        },
        {
          label: 'Costs and trade-offs',
          question: 'Offer possible costs and trade-offs for a fictional ability.',
        },
      ];
    case 'artifacts':
      return [
        {
          label: 'Explore an artifact',
          question: 'Suggest questions for developing a fictional artifact and its history.',
        },
        {
          label: 'Consequences',
          question: 'Offer possibilities for the consequences of using a fictional artifact.',
        },
      ];
    case 'lore':
      return [
        {
          label: 'Develop lore',
          question: 'Suggest questions for developing fictional lore without assuming established canon.',
        },
        {
          label: 'Conflicting accounts',
          question: 'How might conflicting fictional accounts enrich a world’s history?',
        },
      ];
    case 'species':
      return [
        {
          label: 'Develop a species',
          question: 'Suggest questions for developing a fictional species or creature.',
        },
        {
          label: 'Environment and traits',
          question: 'How might a fictional creature’s environment influence its traits?',
        },
      ];
    case 'custom':
      return [
        {
          label: 'Explore an idea',
          question: 'Suggest questions for developing a custom worldbuilding idea.',
        },
        {
          label: 'Find a structure',
          question: 'Suggest useful ways to organize notes about a fictional idea.',
        },
      ];
    case 'relationships':
      return [
        {
          label: 'Explore connections',
          question: 'Suggest questions for developing relationships in a fictional world.',
        },
        {
          label: 'Connection ideas',
          question:
            'Offer a few possible kinds of connections to explore, without inventing established canon.',
        },
      ];
    case 'timeline':
      return [
        {
          label: 'Explore a timeline',
          question: 'Suggest questions to ask when developing a fictional timeline.',
        },
        {
          label: 'Cause and effect',
          question: 'How can I explore cause and effect between fictional events without assuming dates?',
        },
      ];
    case 'collections':
      return [
        {
          label: 'Organize a collection',
          question: 'Suggest ways to organize a collection of worldbuilding entries.',
        },
        {
          label: 'Find a theme',
          question: 'What questions can help me find a theme for a collection of stories?',
        },
      ];
    case 'settings':
      return [
        {
          label: 'Backup guidance',
          question:
            'Explain practical backup habits for a local-first creative archive. Do not assume access to my data.',
        },
        {
          label: 'Privacy questions',
          question: 'What questions should I ask before sharing a private worldbuilding archive?',
        },
      ];
    case 'admin':
      return [
        {
          label: 'Operational questions',
          question:
            'Suggest general operational checks for a private creative app. Do not assume access to live metrics.',
        },
        {
          label: 'Review safeguards',
          question: 'What should an administrator consider when reviewing AI usage and quotas?',
        },
      ];
    default:
      return [
        { label: 'Brainstorm', question: 'Help me brainstorm a few possibilities for a fictional world.' },
        {
          label: 'Ask deeper questions',
          question: 'Suggest questions that would help me develop a worldbuilding idea.',
        },
        {
          label: 'Review an idea',
          question: 'Help me review an idea without treating suggestions as established canon.',
        },
      ];
  }
}
