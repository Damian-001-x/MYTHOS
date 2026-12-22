import { useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Sparkles } from 'lucide-react';
import { ContextualAssistant } from './ContextualAssistant';

type PublicArea = 'welcome' | 'recovery' | 'shared' | 'public';

const labels: Record<PublicArea, string> = {
  welcome: 'Welcome',
  recovery: 'Account recovery',
  shared: 'Shared archive',
  public: 'Public catalog',
};

/** A general launcher only: it never reads forms, recovery links, or shared content. */
export function PublicAssistantSurface({
  area,
  routeScope,
  session,
  children,
}: {
  area: PublicArea;
  routeScope: object;
  session: Session | null;
  children: (action: ReactNode) => ReactNode;
}) {
  const accountId = session?.user.id ?? null;
  const [openedFor, setOpenedFor] = useState<{
    area: PublicArea;
    routeScope: object;
    accountId: string | null;
  } | null>(null);
  const isOpen =
    openedFor?.area === area && openedFor.routeScope === routeScope && openedFor.accountId === accountId;

  // Hide immediately on an account or route change, then forget the old scope
  // so a later return to it cannot resurrect a question from a different view.
  useEffect(() => setOpenedFor(null), [area, routeScope, accountId]);

  return (
    <>
      {children(
        <button
          type="button"
          className="public-assistant-launcher"
          aria-label="Ask AI — open assistant"
          title="Ask AI"
          onClick={() => setOpenedFor({ area, routeScope, accountId })}
        >
          <Sparkles size={15} aria-hidden="true" /> <span>Ask AI</span>
        </button>,
      )}
      {isOpen && (
        <ContextualAssistant
          area={area}
          areaLabel={labels[area]}
          cloud={{ session }}
          signInMessage={
            area === 'shared' || area === 'public'
              ? 'Sign in to a confirmed MYTHOS account in another tab to use AI here.'
              : 'Sign in to a confirmed MYTHOS account to use AI assistance.'
          }
          noSourceMessage="This launcher does not read forms, recovery links, search, or shared archive content. No archive excerpt is selected; the request includes the page label and anything you type."
          onClose={() => setOpenedFor(null)}
        />
      )}
    </>
  );
}
