import { createContext } from 'react';
import type { AssistantSource } from '../lib/assistant-context';

export type AssistantLauncher = {
  open: (source?: AssistantSource) => void;
  blocked: boolean;
};

// Modals can expose the same launcher without scraping their contents. A
// particular editor must explicitly provide its own small, reviewable excerpt.
export const AssistantLauncherContext = createContext<AssistantLauncher | null>(null);
