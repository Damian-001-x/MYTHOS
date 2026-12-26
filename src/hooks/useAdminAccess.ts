import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { checkAdminAccess } from '../lib/admin';

type Result = { key: string; allowed: boolean; error: boolean };

export function useAdminAccess(session: Session | null) {
  const key = session
    ? `${session.user.id}|${session.user.email || ''}|${session.user.email_confirmed_at || ''}`
    : '';
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key) return;
    let active = true;
    void checkAdminAccess().then(
      (allowed) => {
        if (active) setResult({ key, allowed, error: false });
      },
      () => {
        if (active) setResult({ key, allowed: false, error: true });
      },
    );
    return () => {
      active = false;
    };
  }, [key, attempt]);
  return {
    allowed: !!key && result?.key === key && result.allowed,
    checking: !!key && result?.key !== key,
    error: !!key && result?.key === key && result.error,
    retry: () => {
      setResult(null);
      setAttempt((value) => value + 1);
    },
  };
}
