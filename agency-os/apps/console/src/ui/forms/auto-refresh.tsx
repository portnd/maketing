'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Re-renders the page from the server every few seconds while a background job runs. A tab nobody
 * looks at asks for nothing: forgotten tabs would eat into the person's request budget.
 */
export function AutoRefresh({ everyMs = 5000 }: { readonly everyMs?: number }): ReactNode {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') router.refresh();
    }, everyMs);
    return () => {
      clearInterval(timer);
    };
  }, [router, everyMs]);
  return null;
}
